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

mod effects;
mod read;
mod stats;
pub use effects::Effect;
pub use read::{disapproval, fumble, mercurial, result, rules};
pub use stats::{known, stats};
fn n(v: &Value) -> i64 {
    integer(v).unwrap_or_default()
}
pub fn settings<'a>(d: &'a Value, legacy: &'a Value) -> &'a Value {
    d["play"].get("spells").unwrap_or(legacy)
}
pub fn dice(d: &Value) -> Vec<i64> {
    if let Some(values) = d["combat"]["dice"].as_array() {
        values.iter().filter_map(integer).collect()
    } else {
        vec![3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 30]
    }
}
pub fn step(index: i64, option: i64, target: &str) -> String {
    let t = target.trim().to_lowercase();
    if t.is_empty() {
        format!("{index}:{option}")
    } else {
        format!("{index}:{option}:{t}")
    }
}
pub(super) fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let (a, b, c, d) = (&args[0], &args[1], &args[2], &args[3]);
    Ok(match op {
        "dcc.spell.stats" => stats(a, b, text(c), text(d), &args[4]),
        "dcc.spell.rules" => rules(a, b, text(c), text(d), text(&args[4]), args[5] == true),
        "dcc.spell.result" => result(text(a), n(b)).unwrap_or_default(),
        "dcc.spell.effect" => json!(mercurial(text(a), n(b))),
        "dcc.spell.fumble" => json!(fumble(text(a), n(b))),
        "dcc.spell.resolve" => {
            let effect = Effect {
                score: n(&a["score"]),
                option: n(&a["option"]) as usize,
                text: text(&a["text"]),
                rank: n(&a["rank"]),
                sheet: &a["sheet"],
                state: &a["state"],
                target: n(&a["target"]),
                expression: text(&a["expression"]),
            };
            let mut expressions = vec![];
            let result = effect.run(b, *c == true, |expr| {
                let v = n(&d[expressions.len()]);
                expressions.push(expr.to_string());
                Ok(v)
            })?;
            json!({"result":result,"expressions":expressions})
        }
        _ => bail!("Unknown spell operation"),
    })
}
