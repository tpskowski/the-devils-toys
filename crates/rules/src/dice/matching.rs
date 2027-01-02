use super::*;
use std::collections::BTreeMap;
const SUCCESS: [&str; 5] = ["Basic", "Critical", "Extreme", "Impossible", "Jackpot!"];

fn label(successes: &[Value]) -> String {
    if successes.is_empty() {
        return "No success".into();
    }
    successes
        .iter()
        .filter_map(|s| s["level"].as_str())
        .collect::<Vec<_>>()
        .join(" + ")
}
pub fn evaluate(rolls: &[i64]) -> Value {
    let mut counts = BTreeMap::new();
    for &die in rolls {
        *counts.entry(die).or_insert(0usize) += 1;
    }
    let eyes = counts.get(&1).copied().unwrap_or(0);
    let mut ranked: Vec<_> = counts.into_iter().filter(|(_, n)| *n >= 2).collect();
    ranked.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
    let successes = ranked
        .into_iter()
        .map(|(face, n)| json!({"face":face,"count":n,"level":SUCCESS[n.min(6)-2]}))
        .collect::<Vec<_>>();
    json!({"successes":successes,"label":label(&successes),"snakeEyes":eyes})
}
pub fn keep(pool: &[i64], result: &Value) -> Vec<i64> {
    pool.iter()
        .filter(|&&v| {
            result["successes"]
                .as_array()
                .is_some_and(|s| s.iter().any(|r| r["face"] == v))
        })
        .copied()
        .collect()
}
pub fn moves(pool: &[i64], result: &Value, movement: &Value, improved: bool) -> Value {
    if keep(pool, result).len() == pool.len() {
        return json!([]);
    }
    if movement.is_null() {
        if result["successes"]
            .as_array()
            .is_some_and(|s| !s.is_empty())
        {
            return json!(["reroll", "free-reroll"]);
        }
        return json!(["free-reroll"]);
    }
    if movement != "all-in" && improved {
        json!(["all-in"])
    } else {
        json!([])
    }
}
pub fn resolve(prior: &Value, pool: &[i64], movement: &Value, risk: &Value) -> Value {
    let mut result = evaluate(pool);
    let successes = result["successes"].as_array_mut().unwrap();
    let improved = successes.iter().any(|s| {
        !prior["successes"].as_array().is_some_and(|old| {
            old.iter()
                .any(|p| p["face"] == s["face"] && p["level"] == s["level"])
        })
    });
    if !improved && movement == "all-in" {
        successes.clear()
    }
    if !improved && movement == "reroll" {
        successes.retain(|s| &s["face"] != risk)
    }
    result["label"] = json!(label(successes));
    result["improved"] = json!(improved);
    if !improved && movement == "reroll" && !risk.is_null() {
        result["lostFace"] = risk.clone()
    }
    result
}
