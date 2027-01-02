//! Evaluate a system's advisory rules without interpreting a book as code.
use serde_json::Value;
use std::collections::HashMap;
fn text(v: &Value) -> String {
    match v {
        Value::String(v) => v.to_owned(),
        Value::Array(items) => items.iter().map(text).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}
pub fn number(v: &Value) -> Option<f64> {
    if v.is_boolean() || v.is_null() || v == "" {
        return None;
    }
    if let Some(n) = v.as_f64() {
        return Some(n);
    }
    let source = text(v);
    let s = source.trim();
    if s.is_empty() {
        return Some(0.0);
    }
    for (prefix, base) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if s.get(..2)
            .is_some_and(|value| value.eq_ignore_ascii_case(prefix))
        {
            return u64::from_str_radix(&s[2..], base).ok().map(|x| x as f64);
        }
    }
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}
fn evaluate_one<'a>(r: &'a Value, sheet: &Value) -> Option<&'a str> {
    let field = |key: &str| &sheet[r[key].as_str().unwrap_or_default()];
    let entries = || {
        field("listKey")
            .as_array()
            .into_iter()
            .flatten()
            .map(|item| text(item).trim().to_lowercase())
            .filter(|s| !s.is_empty())
    };
    let message = r["message"].as_str();
    let fired = match r["kind"].as_str()? {
        "range" => {
            let score = number(field("key"))?;
            r["min"].as_f64().is_some_and(|n| score < n)
                || r["max"].as_f64().is_some_and(|n| score > n)
        }
        "flag" => field("key") == &r["equals"],
        "list-occupancy" => {
            let count = entries().count() as i64;
            // JavaScript's stable descending sort chooses the first matching
            // tier among equal thresholds.
            return r["tiers"]
                .as_array()?
                .iter()
                .rev()
                .filter(|entry| entry["atLeast"].as_i64().is_some_and(|v| v <= count))
                .max_by_key(|entry| entry["atLeast"].as_i64())
                .and_then(|entry| entry["message"].as_str());
        }
        "compare" => {
            let score = number(field("key"))?;
            let limit = (number(field("against"))? * r["scale"].as_f64().unwrap_or(1.)).floor()
                + r["offset"].as_f64().unwrap_or(0.);
            let up = r["operator"] == ">";
            let beyond = |threshold| {
                if up {
                    score > threshold
                } else {
                    score < threshold
                }
            };
            if !beyond(limit) {
                return None;
            }
            if let Some(extra) = r["beyond"]["offset"].as_f64()
                && beyond(if up { limit + extra } else { limit - extra })
            {
                return r["beyond"]["message"].as_str();
            }
            true
        }
        "inventory-load" => {
            let mut capacity =
                (number(field("capacityField"))? / r["capacityDivisor"].as_f64()?).ceil();
            let weights = r["itemWeights"]
                .as_object()?
                .iter()
                .filter_map(|(k, v)| Some((k.to_lowercase(), v.as_f64()?)))
                .collect::<HashMap<_, _>>();
            let mut item = r["capacityItem"]["name"].as_str().map(str::to_lowercase);
            let mut load = 0.;
            for name in entries() {
                if item.as_ref() == Some(&name) {
                    item = None;
                    capacity += r["capacityItem"]["bonus"].as_f64()?;
                } else {
                    load += weights.get(&name).copied().unwrap_or(1.);
                }
            }
            for group in r["groups"].as_array()? {
                let quantity = group["fields"]
                    .as_array()?
                    .iter()
                    .filter_map(|k| number(&sheet[k.as_str()?]))
                    .map(|n| n.max(0.))
                    .sum::<f64>();
                let units = quantity / group["perItem"].as_f64()?;
                load += if group["rounding"] == "up" {
                    units.ceil()
                } else {
                    units.floor()
                };
            }
            load > capacity
        }
        _ => false,
    };
    if fired { message } else { None }
}
pub fn evaluate<'a>(rules: &'a Value, sheet: &Value) -> Vec<&'a str> {
    for_system(rules, sheet, None)
}
pub fn for_system<'a>(rules: &'a Value, sheet: &Value, system: Option<&str>) -> Vec<&'a str> {
    rules
        .as_array()
        .into_iter()
        .flatten()
        .filter(|rule| {
            !(system == Some("boy-problems")
                && rule["kind"] == "flag"
                && rule["key"] == "autoHackSpent"
                && sheet["role"] != "The Hacker")
        })
        .filter_map(|rule| evaluate_one(rule, sheet))
        .filter(|s| !s.is_empty())
        .collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn first_matching_tier_and_worn_pack() {
        let rules = json!([{"kind":"list-occupancy","tiers":[{"atLeast":1,"message":"some"},{"atLeast":2,"message":"first"},{"atLeast":2,"message":"second"}],"listKey":"gear"},
            {"kind":"inventory-load","capacityField":"score","capacityDivisor":2,"capacityItem":{"name":"bag","bonus":1},"groups":[{"fields":["coins"],"rounding":"up","perItem":10}],"listKey":"gear","itemWeights":{"Stone":2},"message":"full"}]);
        assert_eq!(
            evaluate(&rules, &json!({"gear":["bag","stone"],"score":"2"})),
            ["first"]
        );
        assert_eq!(
            evaluate(
                &rules,
                &json!({"gear":["Bag","STONE",""],"score":"2","coins":"1"})
            ),
            ["first", "full"]
        );
    }
}
