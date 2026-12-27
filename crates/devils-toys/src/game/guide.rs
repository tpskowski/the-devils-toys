//! Index the actual bundled Markdown once. Follow the numbered contents,
//! keeping additional pages discoverable if a README has not caught up.
use super::*;
use crate::files::{ASSETS, asset};
use regex::Regex;
use std::{fmt::Write, sync::LazyLock};
fn document(name: &str) -> Result<&'static str> {
    Ok(std::str::from_utf8(
        asset(name).context("Guide not included in the build")?,
    )?)
}
fn contents(index: &str) -> Vec<String> {
    let mut order = Vec::new();
    for pattern in [
        r"(?m)^[ \t]*[0-9]+\..*?\[[^\]]*\]\(([^)\s]+)\.md(?:#[^)]*)?\)",
        r"\[[^\]]*\]\(([^)\s]+)\.md(?:#[^)]*)?\)",
    ] {
        let pattern = Regex::new(pattern).unwrap();
        for item in pattern.captures_iter(index) {
            let slug = &item[1];
            if slug != "README" && !slug.contains('/') && !order.iter().any(|s| s == slug) {
                order.push(slug.to_owned());
            }
        }
        if !order.is_empty() {
            break;
        }
    }
    order
}
fn guide(dir: &str) -> Result<Vec<Value>> {
    let index = document(&format!("{dir}README.md"))?;
    let order = contents(index);
    let mut files = ASSETS
        .iter()
        .filter_map(|(path, _)| path.strip_prefix(dir)?.strip_suffix(".md"))
        .filter(|name| !name.contains('/') && *name != "README")
        .collect::<Vec<_>>();
    files.sort_by_key(|slug| {
        order
            .iter()
            .position(|name| name == slug)
            .unwrap_or(usize::MAX)
    });
    let mut pages = vec![json!({"slug":"overview","title":"Overview","markdown":index})];
    let title = Regex::new(r"(?m)^#\s+(.+?)\s*$")?;
    for slug in files {
        let page = document(&format!("{dir}{slug}.md"))?;
        let heading = title
            .captures(page)
            .and_then(|m| m.get(1))
            .map(|s| s.as_str())
            .unwrap_or(slug);
        pages.push(json!({"slug":slug,"title":heading.strip_prefix("The Devil's Toys — ").unwrap_or(heading),"markdown":page}));
    }
    Ok(pages)
}
fn sections(text: &str) -> Vec<Value> {
    let mut inside = false;
    let mut pages = vec![];
    let mut start = 0;
    let mut title = "Overview";
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        if line.trim_start().starts_with("\x60\x60\x60") {
            inside = !inside;
        } else if !inside
            && let Some(next) = line
                .strip_prefix("##")
                .filter(|s| s.starts_with(char::is_whitespace))
        {
            pages.push(json!({"slug":devils_rules::section_slug(title),"title":title,"markdown":text[start..offset].trim()}));
            title = next.trim();
            start = offset;
        }
        offset += line.len();
    }
    pages.push(json!({"slug":devils_rules::section_slug(title),"title":title,"markdown":text[start..].trim()}));
    pages
}
fn guides() -> Result<String> {
    Ok(json!([
        {"id":"player","label":"Player's Guide","pages":guide("docs/guide/")?},
        {"id":"gm","label":"GM's Guide","pages":guide("docs/guide/gm/")?},
        {"id":"admin","label":"Admin's Guide","pages":guide("docs/guide/admin/")?},
        {"id":"tables","label":"The Devil's Tables","pages":sections(document("devils-tables.md")?)}
    ])
    .to_string())
}
fn plain(text: &str) -> String {
    let mut output = String::new();
    for ch in text.chars() {
        if "\\\x60*_{}[]()<>#|!".contains(ch) {
            output.push('\\');
        }
        output.push(if matches!(ch, '\n' | '\r') { ' ' } else { ch });
    }
    output
}
fn uri(text: &str) -> String {
    let mut result = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b";,/?:@&=+$-_.!~*'()#".contains(&byte) {
            result.push(byte as char);
        } else {
            write!(result, "%{byte:02X}").unwrap();
        }
    }
    result
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    match g.resource() {
        "/api/help" => {
            static GUIDES: LazyLock<Result<String>> = LazyLock::new(guides);
            let data = GUIDES.as_ref().map_err(|e| anyhow::anyhow!("{e}"))?;
            let mut result =
                Output::empty(200).header("content-type", "application/json; charset=utf-8");
            result.body = Some(format!(
                "{{\"viewerRole\":{},\"guides\":{data}}}",
                json!(g.user.role)
            ));
            Ok(result)
        }
        "/api/help/images/:name" => {
            let name = g.param("name");
            let ext = name
                .rsplit_once('.')
                .map(|(_, s)| s.to_ascii_lowercase())
                .unwrap_or_default();
            if name.contains(['/', '\\'])
                || !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "svg")
            {
                return Err(missing("Image not found."));
            }
            let data = asset(&format!("docs/guide/images/{name}"))
                .ok_or_else(|| missing("Image not found."))?;
            let mime = mime_guess::from_path(name).first_or_octet_stream();
            Ok(Output::bytes(mime.as_ref(), data.to_vec())
                .header("cache-control", "private, max-age=3600"))
        }
        _ => {
            let file = match g.param("document") {
                "credits" => "credits.md",
                "changelog" => "changelog.md",
                "notice" => "NOTICE.md",
                "devils-tables" => "devils-tables.md",
                _ => return Err(missing("Document not found.")),
            };
            let mut md = document(file)?.to_owned();
            if file == "credits.md" {
                for sys in g.systems()? {
                    for sound in sys.definition["sounds"].as_array().into_iter().flatten() {
                        let field = |key: &str| sound[key].as_str().unwrap_or_default();
                        writeln!(
                            md,
                            "\n\n### {} — {}\n\n{}. [Source](<{}>) · [{}](<{}>).",
                            plain(sys.definition["name"].as_str().unwrap_or_default()),
                            plain(field("title")),
                            plain(field("attribution")),
                            uri(field("sourceUrl")),
                            plain(field("license")),
                            uri(field("licenseUrl"))
                        )?;
                    }
                }
            }
            Ok(Output::bytes(
                "text/markdown; charset=utf-8",
                md.into_bytes(),
            ))
        }
    }
}
