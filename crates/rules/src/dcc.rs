//! Deterministic functions for games declaring DCC advancement rules.
//! All content (including ancestry, weapons and class tables) comes from
//! the installed system. Callers provide draws for random choices.
pub mod attack;
pub mod check;
pub mod funnel;
pub mod inventory;
pub mod level;
pub mod spells;
pub mod treasure;
use anyhow::{Context, Result, bail, ensure};
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn truthy(v: &Value) -> bool {
    !v.is_null() && v != false && v != "" && v.as_f64() != Some(0.)
}
fn signed(v: &Value) -> Option<i64> {
    v.as_f64()
        .filter(|n| n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.)
        .map(|n| n as i64)
}
pub fn integer(v: &Value) -> Option<i64> {
    if let Some(s) = v.as_str() {
        return s
            .trim()
            .parse::<i64>()
            .ok()
            .filter(|v| v.unsigned_abs() <= 9_007_199_254_740_991);
    }
    signed(v)
}
pub fn ability(v: &Value, rules: &Value) -> Option<i64> {
    let n = v.as_f64().or_else(|| v.as_str()?.trim().parse().ok())?;
    if n < 3. || n.fract() != 0. {
        return None;
    }
    rules["modifiers"].get((n - 3.) as usize)?.as_i64()
}
pub fn modifier(sheet: &Value, key: &str, rules: &Value) -> Option<i64> {
    integer(&sheet[format!("{key}Modifier")]).or_else(|| ability(&sheet[key], rules))
}
pub fn default_ancestry(rules: &Value) -> Option<&str> {
    rules["creation"]["ancestries"]
        .as_object()?
        .iter()
        .find(|(_, s)| list(&s["prefixes"]).is_empty())
        .map(|(key, _)| key.as_str())
}
pub fn occupation<'a>(rules: &'a Value, job: &Value) -> Option<&'a str> {
    let name = text(job).trim().to_lowercase();
    for (race, traits) in rules["creation"]["ancestries"].as_object()? {
        if list(&traits["prefixes"]).iter().any(|p| {
            name == text(p)
                || name
                    .strip_prefix(text(p))
                    .is_some_and(|s| s.starts_with(' '))
        }) {
            return Some(race);
        }
    }
    if list(&rules["occupations"])
        .iter()
        .any(|p| name == text(p).to_lowercase())
    {
        return default_ancestry(rules);
    }
    None
}
pub fn training(label: &str) -> String {
    static SIMPLE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\s*\((?:[0-9]*d[0-9]+(?:[+-][0-9]+)?|[0-9]+)(?:/[0-9]*d[0-9]+(?:[+-][0-9]+)?)?\)$").unwrap()
    });
    static ALIAS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(\(as [^()]+),\s*(?:[0-9]*d[0-9]+(?:[+-][0-9]+)?|[0-9]+)(?:/[0-9]*d[0-9]+(?:[+-][0-9]+)?)?\)$").unwrap()
    });
    ALIAS
        .replace(&SIMPLE.replace(label.trim(), ""), "$1)")
        .into_owned()
}
pub fn weapon_type(line: &str) -> String {
    static MULTIPLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\s*[×x]\s*[0-9]+$").unwrap());
    static ALIAS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\(as ([^)]+)\)").unwrap());
    let name = training(&MULTIPLE.replace(line, ""));
    ALIAS
        .captures(&name)
        .and_then(|c| c.get(1))
        .map(|v| v.as_str())
        .unwrap_or_else(|| name.trim().split(" (").next().unwrap_or_default())
        .to_lowercase()
}
pub fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let (a, b, c, d) = (&args[0], &args[1], &args[2], &args[3]);
    match op {
        op if op.starts_with("dcc.spell.") => spells::evaluate(op, args),
        "dcc.advance" => level::evaluate(a, b, c, d),
        "dcc.manual" => {
            let ts: Vec<crate::tables::Table> = serde_json::from_value(b.clone())?;
            let builder = level::manual::Builder {
                rules: a,
                tables: ts.iter().collect(),
                classes: if d["classes"].is_array() {
                    Some(serde_json::from_value(d["classes"].clone())?)
                } else {
                    None
                },
                weapons: serde_json::from_value(d["weapons"].clone())?,
                markdown: text(&d["markdown"]),
                legacy: &d["legacy"],
            };
            builder.build(integer(&d["level"]).unwrap_or_default(), c)
        }
        "dcc.spellEntries" => Ok(json!(spells::entries(
            text(a),
            text(b),
            c.as_u64().map(|n| n as usize)
        ))),
        "dcc.combat" => attack::evaluate(a, b, c, d),
        "dcc.twoHanded" => Ok(json!(check::two_handed(a, b, c))),
        "dcc.check" => Ok(if let Some(mut v) = check::prepare(a, b, c) {
            v["result"] = json!(check::result(
                &v,
                integer(d).unwrap_or(1),
                c["key"] == "luck"
            ));
            v
        } else {
            Value::Null
        }),
        "dcc.funnel" => {
            let ts: Vec<crate::tables::Table> = serde_json::from_value(b.clone())?;
            let mut values = list(d).iter();
            let mut die = |sides: i64| {
                let n = values
                    .next()
                    .and_then(Value::as_i64)
                    .context("Missing draw.")?;
                ensure!(n >= 1 && n <= sides, "Draw out of range.");
                Ok(n)
            };
            let mut draws = funnel::Draws {
                die: &mut die,
                answers: args[4].as_object().map(|_| &args[4]),
                fields: vec![],
            };
            let sheet = funnel::roll(a, &ts.iter().collect::<Vec<_>>(), c.as_str(), &mut draws)?;
            Ok(json!({"sheet":sheet,"fields":draws.fields}))
        }
        "dcc.treasure" => {
            let (copper, other) = treasure::wallet(text(a), b);
            Ok(json!([treasure::copper(text(a), b), copper, other]))
        }
        "dcc.validInventory" => Ok(json!(inventory::valid(a))),
        "dcc.legacy" => {
            let mut sheet = a.clone();
            inventory::upgrade(&mut sheet, b, c)?;
            Ok(sheet)
        }
        "dcc.readGear" => Ok(inventory::read(a, b, c)),
        "dcc.gearPatch" => inventory::gear_patch(a, b, c, d),
        "dcc.initialize" => {
            let mut sheet = a.clone();
            let error = inventory::initialize(&mut sheet, b)
                .err()
                .map(|e| e.to_string());
            Ok(json!({"error":error,"sheet":sheet}))
        }
        "dcc.weapon" => Ok(json!([
            training(text(a)),
            weapon_type(text(a)),
            inventory::occupation_label(text(a), b)
        ])),
        _ => bail!("Unknown DCC operation."),
    }
}
