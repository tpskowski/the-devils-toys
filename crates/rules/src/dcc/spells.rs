//! Read spell entries from installed rulebooks, including page breaks and
//! headings that predate the explicit spell book declarations.
use super::*;
use std::collections::{BTreeMap, HashSet};
pub fn key(name: &str) -> String {
    name.trim().to_lowercase().replace(['’', '‘'], "'")
}
static CHAPTER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?im)^####[ \t]+LEVEL ([0-9]+) ([^\r\n]+?) SPELLS[ \t\r]*$").unwrap()
});
fn flat(markdown: &str) -> String {
    static TITLE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?im)^([^#|*\s][^\r\n]*)(\r?\n(?:[ \t]*\r?\n)*Level:\s*[0-9]+\s+Range:)")
            .unwrap()
    });
    TITLE.replace_all(markdown, "#### $1$2").into_owned()
}
pub fn books(rules: &Value, markdown: &str) -> Value {
    if let Some(books) = rules["play"]["spells"].get("books") {
        return books.clone();
    }
    let mut names = vec![];
    for m in CHAPTER.captures_iter(markdown) {
        let name = m[2].to_lowercase();
        if !names.contains(&name) {
            names.push(name)
        }
    }
    if names.len() != 2 {
        return json!({"divine":"divine","arcane":"arcane"});
    }
    let known = list(&rules["arcaneSpells"])
        .iter()
        .flat_map(list)
        .map(|v| key(text(v)))
        .collect::<HashSet<_>>();
    let count = |i: usize| {
        entries(markdown, &names[i], None)
            .iter()
            .filter(|v| known.contains(&key(text(&v["name"]))))
            .count()
    };
    let index = usize::from(count(0) <= count(1));
    json!({"divine":names[1-index],"arcane":names[index]})
}
pub fn entries(markdown: &str, tradition: &str, rank: Option<usize>) -> Vec<Value> {
    static STOP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^#{1,3} ").unwrap());
    static SPLIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^#### ").unwrap());
    static TABLE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?im)^\|[ \t]*Level:[^\r\n|]+\|[ \t]*Range:[^\r\n]+\r?\n\|[ |:-]+\r?\n\|[^\r\n]+",
        )
        .unwrap()
    });
    static PAGE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?im)^### Magic · page [0-9]+\s*$|^.+ \(continued\)\s*$").unwrap()
    });
    static MANIFEST: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?m)^\*\*Manifestation\*\*").unwrap());
    let md = flat(markdown);
    let mut headings = CHAPTER.captures_iter(&md).peekable();
    let mut section = String::new();
    while let Some(h) = headings.next() {
        if h[2].to_lowercase() != tradition.to_lowercase()
            || rank.is_some_and(|n| h[1].parse::<usize>().ok() != Some(n))
        {
            continue;
        }
        let body = &md[h.get(0).unwrap().end()
            ..headings
                .peek()
                .map(|c| c.get(0).unwrap().start())
                .unwrap_or(md.len())];
        let end = STOP
            .find_iter(body)
            .find(|m| !body[m.end()..].starts_with("Magic · page "))
            .map_or(body.len(), |m| m.start());
        section.push_str(&body[..end]);
    }
    let mut positions = BTreeMap::new();
    let mut out = vec![];
    for block in SPLIT.split(&section).skip(1) {
        let Some(i) = block.find('\n') else { continue };
        let name = block[..i].trim();
        let body = TABLE.replace(&block[i..], |c: &regex::Captures<'_>| {
            c[0].lines()
                .step_by(2)
                .flat_map(|r| r.split('|'))
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .collect::<Vec<_>>()
                .join(" ")
        });
        let clean = PAGE.replace_all(&body, "");
        let line = clean.trim();
        let end = MANIFEST.find(line).map_or(line.len(), |m| m.start());
        let entry = json!({"name":name,"overview":line[..end].trim(),"effects":line[end..]});
        let id = *positions.entry(key(name)).or_insert(out.len());
        if id == out.len() {
            out.push(entry)
        } else {
            out[id] = entry
        }
    }
    out
}
