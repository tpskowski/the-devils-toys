//! Declarative NPC statistics. The first non-heading, non-list line
//! carries the inline scores. Labelled blocks stop at the first gear line.
use regex::Regex;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn fields(d: &Value) -> impl Iterator<Item = &Value> {
    d["fields"].as_array().into_iter().flatten()
}
fn paragraph(line: &str) -> bool {
    !line.is_empty() && !line.starts_with(['#', '-'])
}
fn number(s: &str) -> Value {
    let n = s.parse::<f64>().unwrap_or(0.);
    if (0.0..9_007_199_254_740_992.0).contains(&n) {
        json!(n as u64)
    } else {
        json!(n)
    }
}
fn inline(def: &Value, md: &str) -> Value {
    static SCORE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([0-9]+)\s+([A-Za-z][A-Za-z0-9-]*)$").unwrap());
    let mut stats = json!({"armor":0});
    let Some(line) = md.lines().map(str::trim).find(|s| paragraph(s)) else {
        return stats;
    };
    let line = line.strip_prefix('*').unwrap_or(line);
    let line = line.strip_suffix('*').unwrap_or(line);
    if line.is_empty() {
        return stats;
    }
    let mut keys = HashMap::new();
    let mut labels = HashMap::new();
    for field in fields(def) {
        let key = text(&field["key"]);
        if field["kind"] == "number" {
            keys.insert(key.to_lowercase(), key);
        }
        if field["kind"] == "text" {
            labels.insert(key.to_lowercase(), key);
            labels.insert(text(&field["label"]).to_lowercase(), key);
        }
    }
    let mut attacks = vec![];
    for part in line.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        if let Some(c) = SCORE.captures(part)
            && let Some(key) = keys.get(&c[2].to_lowercase())
        {
            stats[*key] = number(&c[1])
        } else {
            attacks.push(part)
        }
    }
    if !attacks.is_empty() {
        stats["attacks"] = json!(attacks.join(", "));
    }
    for raw in md.lines() {
        if let Some((label, value)) = raw.trim().split_once(':')
            && !value.is_empty()
            && let Some(key) = labels.get(&label.trim().to_lowercase())
        {
            stats[*key] = json!(value.trim())
        }
    }
    stats
}
fn labelled(md: &str) -> Value {
    static GAP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s{2,}").unwrap());
    static HIT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)^([0-9]+)\s*\(([0-9]+)\s+hp(?:\+([0-9]+))?\)").unwrap());
    let mut stats = json!({"damageSoak":0});
    let mut tail = vec![];
    for line in md.lines().map(str::trim).filter(|s| paragraph(s)) {
        if tail.is_empty() {
            let normalized = line.replace('\u{a0}', " ");
            let mut parts = GAP.split(&normalized);
            let mut found = false;
            while let (Some(label), Some(value)) = (parts.next(), parts.next()) {
                let key = label
                    .strip_suffix(':')
                    .unwrap_or(label)
                    .trim()
                    .to_lowercase();
                let value = value.trim();
                match key.as_str() {
                    "hd" => {
                        if let Some(c) = HIT.captures(value) {
                            stats["hd"] = number(&c[1]);
                            stats["hp"] = number(&c[2]);
                            stats["damageSoak"] = c
                                .get(3)
                                .map(|m| number(m.as_str()))
                                .unwrap_or_else(|| json!(0));
                        } else {
                            stats["hd"] = json!(value)
                        }
                    }
                    "ac" => {
                        let mut split = value.split('/').map(str::trim);
                        stats["acRanged"] = json!(split.next().unwrap_or(value));
                        stats["acMelee"] = json!(split.next().unwrap_or(value));
                    }
                    "tt" | "skill" | "save" | "atk" | "dmg" | "shock" | "move" | "ml" => {
                        stats[&key] = json!(value)
                    }
                    _ => continue,
                }
                found = true
            }
            if found {
                continue;
            }
        }
        tail.push(line)
    }
    if !tail.is_empty() {
        stats["gear"] = json!(tail.join("\n"));
    }
    stats
}
pub fn parse(def: &Value, md: &str) -> Value {
    let mut stats = if def["parser"] == "labelled" {
        labelled(md)
    } else {
        inline(def, md)
    };
    let declared = fields(def).map(|f| text(&f["key"])).collect::<HashSet<_>>();
    if let Some(values) = stats.as_object_mut() {
        values.retain(|k, _| declared.contains(k.as_str()))
    }
    stats
}
pub fn issues(def: &Value, block: &Value) -> Value {
    static JPEG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$").unwrap());
    let defs = fields(def)
        .map(|v| (text(&v["key"]), v))
        .collect::<HashMap<_, _>>();
    let mut issues = json!({});
    for (key, value) in block.as_object().into_iter().flatten() {
        if let Some(field) = defs.get(key.as_str()) {
            let label = text(&field["label"]);
            if key == "portrait"
                && !value
                    .as_str()
                    .is_some_and(|s| s.len() <= 200_000 && JPEG.is_match(s))
            {
                issues[key] = json!("Choose a valid NPC portrait.")
            } else if field["kind"] == "number" && !value.is_number() {
                issues[key] = json!(format!("{label} must be a number."))
            } else if field["kind"] == "text" && !value.is_string() {
                issues[key] = json!(format!("{label} must be text."))
            }
        } else {
            issues[key] = json!("Unknown NPC statblock field.")
        }
    }
    issues
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inline_limits() {
        let d = json!({"fields":[{"key":"hp","kind":"number"},{"key":"hand","kind":"text","label":"Hand"},{"key":"attacks","kind":"text"}]});
        assert_eq!(
            parse(&d, "# Hi\n*3 HP, 8 STR, axe*\nHand: red"),
            json!({"hp":3,"attacks":"8 STR, axe","hand":"red"})
        );
    }
    #[test]
    fn labelled_gear_tail() {
        assert_eq!(
            labelled("HD:  2 (12 HP+4)  AC:  14/8\nHelmet\nAtk:  12"),
            json!({"hd":2,"hp":12,"damageSoak":4,"acRanged":"14","acMelee":"8","gear":"Helmet\nAtk:  12"})
        )
    }
}
