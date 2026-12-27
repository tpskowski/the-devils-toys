use super::*;
use regex::Regex;
use std::sync::LazyLock;
fn condition(key: &str) -> Option<(&'static str, &'static str)> {
    Some(match key {
        "brawn" => ("hurt", "Hurt"),
        "nerves" => ("nervous", "Nervous"),
        "smooth" => ("like-a-fool", "Like a Fool"),
        "focus" => ("distracted", "Distracted"),
        "crime" => ("scared", "Scared"),
        _ => return None,
    })
}
fn option(f: &Value, sheet: &Value) -> Option<Value> {
    if f["kind"] != "number" {
        return None;
    }
    let raw = sheet
        .get(text(&f["key"]))
        .filter(|v| !v.is_null())
        .unwrap_or(&f["defaultValue"]);
    if !(raw.is_number() || raw.as_str().is_some_and(|s| !s.trim().is_empty())) {
        return None;
    }
    let score = crate::warnings::number(raw)
        .filter(|v| v.fract() == 0. && (0.0..=9007199254740991.).contains(v))?;
    Some(json!({"key":f["key"],"label":f["label"],"score":score as i64}))
}
pub fn options(def: &Value, sheet: &Value) -> Value {
    let mut attributes = vec![];
    let mut skills = vec![];
    if def["layout"]["kind"] == "folio" {
        for k in list(&def["layout"]["stats"]) {
            let Some((key, label)) = condition(text(k)) else {
                continue;
            };
            for s in list(&def["sections"]).iter().filter(|s| s["id"] == *k) {
                let fields = list(&s["fields"]);
                if let Some(mut a) = fields
                    .iter()
                    .find(|f| f["key"] == *k)
                    .and_then(|f| option(f, sheet))
                {
                    if sheet[key] == true {
                        a["condition"] = json!(label)
                    }
                    attributes.push(a)
                }
                skills.extend(
                    fields
                        .iter()
                        .filter(|f| f["key"] != *k)
                        .filter_map(|f| option(f, sheet)),
                );
            }
        }
    }
    json!({"attributes":attributes,"skills":skills,"broken":sheet["broken"]==true})
}
pub fn pool(
    hero: &Value,
    attr: &str,
    skill: &str,
    modifier: i64,
    reckless: bool,
    adrenaline: i64,
    ignore: (bool, bool),
) -> Option<Value> {
    let a = list(&hero["attributes"])
        .iter()
        .find(|v| v["key"] == attr)?;
    let s = list(&hero["skills"]).iter().find(|v| v["key"] == skill)?;
    let mut penalties = vec![];
    if let Some(c) = a["condition"].as_str().filter(|s| !s.is_empty())
        && !(ignore.0 && attr == "focus" && c == "Distracted"
            || ignore.1 && attr == "nerves" && c == "Nervous")
    {
        penalties.push(c)
    }
    if hero["broken"] == true {
        penalties.push("Broken")
    }
    let raw = n(&a["score"])
        .saturating_add(n(&s["score"]))
        .saturating_sub(penalties.len() as i64)
        .saturating_add(modifier)
        .saturating_add(i64::from(reckless))
        .saturating_add(adrenaline);
    Some(json!({"count":raw.clamp(2,9),"raw":raw,"attribute":a,"skill":s,"penalties":penalties}))
}
pub fn difficulty(v: &Value) -> Option<&'static str> {
    let folded = text(v)
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    [
        "basic",
        "double-basic",
        "critical",
        "double-critical",
        "extreme",
        "double-extreme",
        "impossible",
    ]
    .into_iter()
    .find(|s| difficulty::label(s).to_lowercase() == folded)
}
pub fn target(fields: &Value) -> Option<Value> {
    static FEATURES: LazyLock<[Regex; 6]> = LazyLock::new(|| {
        [
            "Hard to Kill",
            "Relentless",
            "Piercing Bullets",
            "Armored",
            "Bulletproof Vests?",
            "Fighters",
        ]
        .map(|f| {
            Regex::new(&format!(
                r"(?i)(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?{f}(?-u:\b)"
            ))
            .unwrap()
        })
    });
    let defense = difficulty(&fields["defense"])?;
    let active = text(&fields["activeFeats"]);
    let has = |i: usize| FEATURES[i].is_match(active);
    let armor = i64::from(has(3));
    let hot = fields["hotBoxes"]
        .as_str()
        .into_iter()
        .flat_map(|v| v.split(','))
        .filter_map(|s| crate::warnings::number(&json!(s.trim())))
        .filter(|n| n.is_finite())
        .collect::<Vec<_>>();
    let mut v = json!({"defense":defense,"hotBoxes":hot,"hardToKill":has(0),"relentless":has(1),"piercing":has(2),"attackDice":{"ranged":-armor-i64::from(has(4)),"melee":-armor-i64::from(has(5))}});
    if let Some(a) = difficulty(&fields["attack"]) {
        v["attack"] = json!(a)
    }
    Some(v)
}
pub fn counter(a: &Value) -> i64 {
    if a["jackpot"] != true && a["met"] == a["required"] {
        n(&a["remainingValue"])
    } else {
        0
    }
}
pub fn attack(roll: &Value, target: &Value, limit: i64, budget: i64, combo: i64) -> Value {
    let jackpot = difficulty::jackpot(roll);
    let hits = if jackpot {
        0
    } else {
        limit.min(budget / difficulty::cost(text(&target["defense"])))
    };
    let max = n(&target["hpMax"]);
    let before = max - n(&target["hpCurrent"]);
    let after = max.min(before + hits + if hits > 0 { combo } else { 0 });
    let mut crossed = list(&target["hotBoxes"])
        .iter()
        .filter_map(Value::as_f64)
        .filter(|&v| v > before as f64 && v <= after as f64)
        .collect::<Vec<_>>();
    crossed.sort_by(f64::total_cmp);
    crossed.dedup();
    let hard = target["hardToKill"] == true;
    let remaining = if hard && !crossed.is_empty() {
        let v = max as f64 - crossed[0];
        if v.fract() == 0. {
            json!(v as i64)
        } else {
            json!(v)
        }
    } else {
        json!(max - after)
    };
    json!({"hits":hits,"jackpot":jackpot,"after":remaining,"adrenaline":if hard{crossed.len().min(1)}else{crossed.len()}})
}
pub fn cover_label(level: &str) -> &'static str {
    match level {
        "total" => "Total Cover",
        "partial" => "Partial Cover",
        _ => "No cover",
    }
}
pub fn cover_cost(level: &str, count: usize) -> i64 {
    if count == 2 {
        9
    } else if level == "total" {
        3
    } else {
        1
    }
}
pub fn cover_modifier(level: &str, reaction: bool) -> i64 {
    match (level, reaction) {
        ("total", false) => -3,
        ("partial", false) => -1,
        ("partial", true) => 1,
        _ => 0,
    }
}
