//! Resolve packet names against the headings of each source separately.
//! Only tables from listed documents participate in character creation.
use super::*;
use devils_rules::creation::book::{Heading, folded, headings, owner, packet_sections};

fn columns(steps: &[Step], tables: &[&Table]) -> Result<()> {
    let by_name = tables
        .iter()
        .map(|t| (folded(&t.name), t))
        .collect::<HashMap<_, _>>();
    for step in steps {
        if kind(step.raw) != "roll-table" {
            continue;
        }
        let id = step.name;
        for entry in list(&step.raw["tables"]) {
            for name in entry["table"]
                .as_str()
                .into_iter()
                .chain(strings(&entry["firstOf"]))
            {
                let target=by_name.get(&folded(name)).ok_or_else(||anyhow::anyhow!(
                    "Creation step \"{id}\" rolls on \"{name}\", which is not a table the bundle has."))?;
                for column in entry["column"]
                    .as_str()
                    .into_iter()
                    .chain(strings(&entry["columnFirstOf"]))
                {
                    ensure!(
                        target.columns.iter().any(|c| folded(c) == folded(column)),
                        "Creation step \"{id}\" reads the \"{column}\" column of \"{name}\", which that table has not got."
                    );
                }
            }
        }
    }
    Ok(())
}
fn parents(packet: &Value) -> impl Iterator<Item = &str> {
    std::iter::once(text(&packet["under"])).chain(strings(&packet["additionalSections"]))
}
fn packet_tables(steps: &[Step], documents: &[Vec<Heading>], tables: &[&Table]) -> Result<()> {
    for (i, step) in steps.iter().enumerate() {
        if kind(step.raw) != "roll-table" {
            continue;
        }
        let name = step.name;
        for entry in list(&step.raw["tables"]) {
            let Some(from) = entry["fromPacket"].as_str() else {
                continue;
            };
            let packet=steps[..i].iter().find(|s|s.name==from && kind(s.raw)=="packet").ok_or_else(||
                anyhow::anyhow!("Creation step \"{name}\" reads a table from \"{from}\", which is not a packet before it."))?;
            let pos = entry["position"].as_u64().unwrap_or_default();
            for doc in documents {
                for under in parents(packet.raw) {
                    for (section, _) in packet_sections(doc, under) {
                        let target = folded(section.title);
                        let matching = tables
                            .iter()
                            .filter(|t| owner(t, under).is_some_and(|v| folded(v) == target))
                            .collect::<Vec<_>>();
                        let table=pos.checked_sub(1).and_then(|v|usize::try_from(v).ok()).and_then(|p|matching.get(p)).ok_or_else(||
                            anyhow::anyhow!("Creation step \"{name}\" reads table {pos} from \"{}\", which has only {}.",section.title,matching.len()))?;
                        if let Some(col) = entry["column"].as_str().filter(|s| !s.is_empty()) {
                            ensure!(
                                table.columns.iter().any(|c| folded(c) == folded(col)),
                                "Creation step \"{name}\" reads the \"{col}\" column of packet table \"{}\", which that table has not got.",
                                table.name
                            );
                        }
                    }
                }
            }
        }
    }
    Ok(())
}
fn draw_tables(packet: &Value, documents: &[Vec<Heading>], tables: &[&Table]) -> Result<()> {
    let choices = documents
        .iter()
        .flat_map(|doc| parents(packet).flat_map(move |under| packet_sections(doc, under)))
        .map(|(section, _)| folded(section.title))
        .collect::<HashSet<_>>();
    let id = id(packet);
    for name in strings(&packet["drawTables"]) {
        let mut found = tables.iter().filter(|t| folded(&t.name) == folded(name));
        let (table,sides)=found.next().filter(|t|found.next().is_none() && t.classification.as_deref()==Some("player"))
            .and_then(|t|Some((t,t.dice.strip_prefix(['d','D'])?.parse::<i64>().ok()?)))
            .ok_or_else(||anyhow::anyhow!("Creation packet \"{id}\" needs one player-visible single-die table named \"{name}\"."))?;
        for face in 1..=sides {
            let mut rows = table.rows.iter().filter(|r| r.min <= face && face <= r.max);
            let choice = rows.next().and_then(|r| r.cells.first());
            ensure!(
                rows.next().is_none() && choice.is_some_and(|s| choices.contains(&folded(s))),
                "Creation packet \"{id}\" cannot resolve face {face} of \"{name}\"."
            );
        }
    }
    Ok(())
}

pub(super) fn check(steps: &[Step], sources: &Value, rules: &Files, books: &Books) -> Result<()> {
    let mut tables = Vec::new();
    for source in list(sources) {
        if let Some(k) = source["tablesFile"].as_str() {
            tables.extend(books.get(k).ok_or_else(|| {
                anyhow::anyhow!("The bundle names tables/{k} but does not contain it.")
            })?);
        }
    }
    columns(steps, &tables)?;
    if !steps.iter().any(|s| kind(s.raw) == "packet") {
        return packet_tables(steps, &[], &tables);
    }
    let documents = rules.values().map(|md| headings(md)).collect::<Vec<_>>();
    packet_tables(steps, &documents, &tables)?;
    // Root existence uses JS multiline anchors. Packet extraction in the
    // reference instead matches individual lines split on LF, even for CRLF.
    let mut titles = HashSet::new();
    for (markdown, document) in rules.values().zip(&documents) {
        if markdown.contains(['\r', '\u{2028}', '\u{2029}']) {
            let normalized = markdown.replace(['\r', '\u{2028}', '\u{2029}'], "\n");
            titles.extend(headings(&normalized).iter().map(|h| folded(h.title)));
        } else {
            titles.extend(document.iter().map(|h| folded(h.title)));
        }
    }
    for step in steps.iter().filter(|s| kind(s.raw) == "packet") {
        let id = step.name;
        let s = step.raw;
        let under = text(&s["under"]);
        for section in strings(&s["additionalSections"]) {
            ensure!(
                titles.contains(&folded(section)),
                "Unknown creation packet section: {section}."
            );
        }
        if s.get("drawTables").is_some() {
            draw_tables(s, &documents, &tables)?;
        }
        ensure!(
            titles.contains(&folded(under)),
            "Creation step \"{id}\" names the heading \"{under}\", which the bundle's rules do not have."
        );
        let nested = documents
            .iter()
            .flat_map(|doc| packet_sections(doc, under))
            .flat_map(|(_, children)| children)
            .map(|h| folded(h.title))
            .collect::<HashSet<_>>();
        for title in [s["prose"].as_str(), s["grantFrom"].as_str()]
            .into_iter()
            .flatten()
        {
            ensure!(
                nested.contains(&folded(title)),
                "Creation step \"{id}\" reads \"{title}\" out of the sections under \"{under}\", and none of them has a heading of that name."
            );
        }
    }
    Ok(())
}
