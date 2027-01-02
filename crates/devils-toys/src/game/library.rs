//! Book text and NPC catalogue access. Table offsets refer to the original
//! Markdown, before book and player filtering. Author files outside the
//! registered runtime catalogue are never read.
use super::*;
use devils_rules::{book, tables::Table};
use percent_encoding::utf8_percent_encode;
use std::collections::HashMap;
use std::fs;

fn read(g: &Request, def: &Value, dir: &str, name: &str) -> Result<Vec<u8>> {
    let id = def["id"].as_str().context("Missing system")?;
    anyhow::ensure!(
        !name.is_empty() && !name.contains(['/', '\\']),
        "Invalid system file"
    );
    let file = format!("systems/{id}/{dir}/{name}");
    Ok(fs::read(g.config.paths.data(&file)?)?)
}
pub(super) fn catalogue(g: &Request, d: &Value, name: &str) -> Result<Value> {
    Ok(serde_json::from_slice(&read(g, d, "", name)?)?)
}
fn substitute(markdown: String, system: &str, tables: &[Table]) -> Result<String> {
    let encode = |s: &str| utf8_percent_encode(s, media::serve::ENCODE).to_string();
    let set = encode(&format!("system:{system}"));
    let links = tables
        .iter()
        .filter_map(|t| {
            t.source.as_ref().map(|s| {
                (
                    t,
                    s,
                    format!(
                        "[{}](devils-table:{set}/{})",
                        tables::label(t),
                        encode(&t.id)
                    ),
                )
            })
        })
        .collect::<Vec<_>>();
    if links.iter().all(|(_, _, link)| markdown.contains(link)) {
        return Ok(markdown);
    }
    anyhow::ensure!(
        !markdown.contains("devils-table:"),
        "Rules document is partially substituted."
    );
    let parsed = devils_rules::tables::parse(&markdown, &[])
        .into_iter()
        .map(|t| (t.id, t.source))
        .collect::<HashMap<_, _>>();
    let mut lines = markdown.split('\n').map(str::to_owned).collect::<Vec<_>>();
    let mut edits = vec![];
    for (t, s, link) in links {
        anyhow::ensure!(
            parsed
                .get(&t.id)
                .and_then(Option::as_ref)
                .is_some_and(|r| r.table_start == s.table_start && r.table_end == s.table_end),
            "Rules table source drifted for \"{}\".",
            t.name
        );
        edits.push((s.table_start, s.table_end, Some(link)));
        if let Some(tags) = s.tags_line {
            edits.push((tags, tags, None))
        }
    }
    edits.sort_by_key(|e| std::cmp::Reverse(e.0));
    for (start, end, link) in edits {
        anyhow::ensure!(start <= end && end < lines.len(), "Missing source lines");
        lines.splice(start..=end, link);
    }
    Ok(lines.join("\n"))
}
pub(super) fn markdown(
    g: &Request,
    d: &Value,
    enabled: &Value,
    gm: bool,
    links: bool,
) -> Result<String> {
    let mut documents = vec![];
    for source in d["sourceDocuments"].as_array().into_iter().flatten() {
        let owners = d["contentModules"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|o| {
                o["sourceDocumentId"] == source["id"]
                    && (gm || o["classification"] == "player")
                    && enabled
                        .as_array()
                        .is_none_or(|list| list.contains(&o["id"]))
            })
            .collect::<Vec<_>>();
        if enabled.is_array() && owners.is_empty() {
            continue;
        }
        let mut md = String::from_utf8(read(
            g,
            d,
            "rules",
            source["markdownFile"].as_str().context("Missing source")?,
        )?)?;
        if links && let Some(file) = source["tablesFile"].as_str() {
            let tables = crate::registry::stored_tables(&read(g, d, "tables", file)?)?;
            md = substitute(md, d["id"].as_str().context("Missing system id")?, &tables)?;
        }
        if enabled.is_array() {
            let headings = owners
                .iter()
                .flat_map(|v| api::strings(&v["rootHeadings"]))
                .collect::<Vec<_>>();
            md = book::sections(&md, &headings, true);
        }
        if !gm {
            md = book::sections(&md, &api::strings(&d["gmOnlyHeadings"]), false)
        }
        documents.push(md);
    }
    Ok(documents.join("\n\n"))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let gm = g.member()? == "gm";
    let d = g.room_definition()?;
    let state = composition::current(g.db, &d, g.room())?;
    let md = markdown(g, &d, &state["contentModuleIds"], gm, true)?;
    Ok(Output::bytes(
        "text/markdown; charset=utf-8",
        md.into_bytes(),
    ))
}
pub(crate) fn npc_key(npc: &Value) -> String {
    if let Some(id) = npc["id"].as_str().filter(|s| !s.is_empty()) {
        format!("id:{id}")
    } else {
        format!("name:{}", npc["name"].as_str().unwrap_or_default())
    }
}
pub(crate) fn npcs(g: &Request, d: &Value, state: &Value) -> Result<Vec<Value>> {
    let meta = &d["npcCatalog"];
    if let Some(entries) = meta["entries"].as_array() {
        let modules = api::strings(&state["moduleIds"]);
        return Ok(entries
            .iter()
            .filter(|entry| {
                api::strings(&entry["requires"])
                    .iter()
                    .all(|id| modules.contains(id))
            })
            .cloned()
            .map(|mut entry| {
                entry.as_object_mut().unwrap().shift_remove("requires");
                entry
            })
            .collect());
    }
    let md = markdown(g, d, &state["contentModuleIds"], true, false)?;
    let lines = md.split('\n').collect::<Vec<_>>();
    let content = book::section(&lines, meta["heading"].as_str().unwrap_or_default());
    let level = meta["entryLevel"].as_u64().unwrap_or_default() as usize;
    let exclude = api::strings(&meta["exclude"]);
    let mut entries = vec![];
    let mut index = 0;
    while index < content.len() {
        let start = index;
        index += 1;
        let Some((depth, name)) = book::heading(content[start]) else {
            continue;
        };
        if depth != level || exclude.iter().any(|s| s == name) {
            continue;
        }
        while index < content.len() && book::heading(content[index]).is_none_or(|(d, _)| d > level)
        {
            index += 1
        }
        entries.push(json!({"name":name,"markdown":content[start..index].join("\n").trim()}))
    }
    Ok(entries)
}
