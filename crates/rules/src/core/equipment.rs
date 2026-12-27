//! Core gear preserves independent label, price and weapon override arrays.
use super::*;
use crate::{book, gear};
use regex::Regex;
use std::sync::LazyLock;

pub const PRICES: &str = "core.purchase-prices";
const RANGES: [&str; 5] = ["melee", "close", "medium", "long", "out-of-range"];
pub fn prices(sheet: &Value) -> Value {
    let mut prices = json!({});
    for key in ["inventory", "storage"] {
        if sheet[PRICES][key].is_object() {
            prices[key] = sheet[PRICES][key].clone()
        }
    }
    prices
}
pub fn layout<'a>(def: &'a Value, key: &str) -> Option<&'a Value> {
    list(&def["lists"]).iter().find(|l| l["key"] == key)
}
pub fn slots(def: &Value, key: &str) -> usize {
    layout(def, key).map_or(0, |l| list(&l["slots"]).len())
}
pub fn carried(def: &Value, sheet: &Value) -> Vec<Value> {
    list(&sheet["inventory"])
        .iter()
        .take(slots(def, "inventory"))
        .enumerate()
        .filter(|(_, v)| !text(v).trim().is_empty())
        .map(|(i, v)| json!({"index":i,"label":v}))
        .collect()
}
pub fn shooting(label: &str, weapon: &Value, item: &Value) -> Value {
    static GUN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i-u:\b(?:melee|close|medium|long))\s+(?:[+−-]?[0-9]|(?i-u:x\b))").unwrap()
    });
    static BULKY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?-u:\b(?:bulky|two[- ]handed)\b)").unwrap());
    static GRENADE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i-u:\bgrenade\b)").unwrap());
    static PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
        RANGES[..4]
            .iter()
            .map(|r| {
                Regex::new(&format!(
                    r"(?i-u:\b{r})\s+([+−-]?[0-9]+\s*[Gg]?|[Xx])(?-u:\b)"
                ))
                .unwrap()
            })
            .collect()
    });
    if weapon["weapon"] != true {
        return Value::Null;
    }
    let traits = list(&weapon["traits"])
        .iter()
        .map(|t| text(t).trim().to_lowercase())
        .collect::<Vec<_>>();
    let has = |key: &str| traits.iter().any(|t| t == key);
    let jam = has("jam");
    let range = text(&weapon["range"]);
    let spec = text(&item["spec"]);
    let single = has("single shot");
    let short = has("short range");
    if !(jam
        || item["category"] == "Guns"
        || single
        || short
        || has("slow reload")
        || has("rapid fire")
        || GUN.is_match(&format!("{spec} {label} {range}")))
    {
        return Value::Null;
    }
    let mut ranges = json!({});
    ranges["out-of-range"] = if has("precision shot") {
        json!({"modifier":0,"gamble":false})
    } else {
        json!(false)
    };
    for (name, pat) in RANGES.iter().zip(PATTERNS.iter()) {
        if let Some(m) = [range, spec, label]
            .into_iter()
            .find_map(|s| pat.captures(s))
        {
            let v = m[1].trim().replace('−', "-").to_lowercase();
            ranges[*name] = if v == "x" {
                json!(false)
            } else {
                let numeric = v.trim_end_matches('g').trim();
                let modifier = numeric
                    .parse::<i64>()
                    .map(Value::from)
                    .unwrap_or_else(|_| json!(numeric.parse::<f64>().unwrap_or_default()));
                json!({"modifier":modifier,"gamble":v.ends_with('g')})
            }
        }
    }
    let starts = item.is_null() || jam || GRENADE.is_match(text(&item["name"]));
    let shots = if item["name"]
        .as_str()
        .unwrap_or(label)
        .to_lowercase()
        .contains("throwing knives")
    {
        3
    } else {
        i64::from(starts)
    };
    let full_auto = RANGES
        .into_iter()
        .filter(|&r| !single && (!short || matches!(r, "melee" | "close")) && ranges[r] != false)
        .collect::<Vec<_>>();
    json!({"singleShot":single,"shortRange":short,"startingShots":shots,"jam":jam,"ranges":ranges,"fullAutoRanges":full_auto,"accurate":has("accurate"),"explosive":has("explosive"),"rapidFire":has("rapid fire"),"bulky":traits.iter().any(|t|BULKY.is_match(t))})
}
pub fn ammo(detail: &Value, single: bool, shots: i64) -> Value {
    let a = &detail["coreAmmo"];
    if single {
        if a["shots"].is_number() {
            a.clone()
        } else {
            json!({"shots":shots})
        }
    } else if a["loaded"].is_boolean() {
        a.clone()
    } else {
        json!({"loaded":true,"reserve":0})
    }
}
pub fn weapons(def: &Value, sheet: &Value, catalogue: &Value) -> Result<Vec<Value>> {
    let mut out = vec![];
    let items = list(catalogue);
    let mut reading = None;
    for slot in carried(def, sheet) {
        let i = n(&slot["index"]) as usize;
        let label = text(&slot["label"]);
        let detail = gear::detail(&sheet["inventoryWeapons"][i]);
        let item = items
            .iter()
            .find(|v| v["label"] == label)
            .or_else(|| {
                let folded = label.trim().to_lowercase();
                items
                    .iter()
                    .find(|v| text(&v["name"]).to_lowercase() == folded)
            })
            .unwrap_or(&Value::Null);
        let base = if item.is_object() {
            item.clone()
        } else {
            if reading.is_none() {
                reading = Some(book::Reading::new(
                    layout(def, "inventory").unwrap_or(&Value::Null),
                )?)
            }
            let (name, spec, notes) = book::split_label(label);
            reading.as_ref().unwrap().classify(name, "", spec, notes)?
        };
        let weapon = gear::merge(base, &detail);
        let mut current = shooting(label, &weapon, item);
        if let Some(v) = current.as_object_mut() {
            let shots = v
                .remove("startingShots")
                .and_then(|x| x.as_i64())
                .unwrap_or(1);
            current["index"] = json!(i);
            current["label"] = json!(label);
            if item["bulky"] == true {
                current["bulky"] = json!(true)
            }
            current["ammo"] = ammo(&detail, current["singleShot"] == true, shots);
            out.push(current)
        }
    }
    Ok(out)
}
pub fn set(sheet: &mut Value, key: &str, i: usize, detail: &Value) {
    let field = format!("{key}Weapons");
    let mut records = list(&sheet[&field]).to_vec();
    if records.len() <= i {
        records.resize(i + 1, Value::Null)
    }
    records[i] = gear::detail(detail);
    while records.last().is_some_and(Value::is_null) {
        records.pop();
    }
    sheet[field] = Value::Array(records)
}
pub fn stow(def: &Value, sheet: &mut Value, key: &str, items: &[Value]) -> Result<()> {
    if items.is_empty() {
        return Ok(());
    }
    let l = layout(def, key)
        .ok_or_else(|| anyhow::anyhow!("The selected gear list is unavailable."))?;
    let mut slots = list(&sheet[key]).to_vec();
    let free = (0..list(&l["slots"]).len())
        .filter(|&i| {
            slots
                .get(i)
                .is_none_or(|v| v.is_null() || v.as_str().is_some_and(|v| v.trim().is_empty()))
        })
        .collect::<Vec<_>>();
    ensure!(
        free.len() >= items.len(),
        "There is insufficient room in {}.",
        text(&l["label"])
    );
    let mut prices = prices(sheet);
    let mut paid = prices[key].as_object().cloned().unwrap_or_default();
    let weapons = format!("{key}Weapons");
    for (item, index) in items.iter().zip(free) {
        if slots.len() <= index {
            slots.resize(index + 1, json!(""))
        }
        slots[index] = item["label"].clone();
        let pos = index.to_string();
        if let Some(price) = item.get("valueThirds") {
            paid.insert(pos, json!({"label":item["label"],"valueThirds":price}));
        } else {
            paid.remove(&pos);
        }
        if item["weapon"].is_object() || sheet.get(&weapons).is_some() {
            set(sheet, key, index, &item["weapon"])
        }
    }
    sheet[key] = Value::Array(slots);
    if !paid.is_empty() || sheet.get(PRICES).is_some() {
        prices[key] = Value::Object(paid);
        sheet[PRICES] = prices;
    }
    Ok(())
}
pub fn remove(sheet: &mut Value, key: &str, index: usize) {
    let mut slots = list(&sheet[key]).to_vec();
    if slots.len() <= index {
        slots.resize(index + 1, Value::Null)
    }
    slots[index] = json!("");
    sheet[key] = Value::Array(slots);
    if sheet.get(format!("{key}Weapons")).is_some() {
        set(sheet, key, index, &Value::Null)
    }
    if key == "inventory" {
        for field in ["weaponSlot", "weaponOffhandSlot"] {
            if !sheet[field].is_null()
                && crate::warnings::number(&sheet[field]) == Some(index as f64)
            {
                sheet.as_object_mut().unwrap().remove(field);
                if sheet["dualWield"] == true {
                    sheet["dualWield"] = json!(false)
                }
            }
        }
    }
    let mut prices = prices(sheet);
    if let Some(paid) = prices[key].as_object_mut()
        && paid.remove(&index.to_string()).is_some()
    {
        sheet[PRICES] = prices
    }
}
pub fn spend(sheet: &mut Value, weapon: &Value) {
    static GRENADE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?i:grenade)(?:\s*\(|$)").unwrap());
    let i = n(&weapon["index"]) as usize;
    let mut a = weapon["ammo"].clone();
    if let Some(shots) = a["shots"].as_i64() {
        if shots == 1 && GRENADE.is_match(text(&weapon["label"])) {
            remove(sheet, "inventory", i);
            return;
        }
        a["shots"] = json!(shots - 1)
    } else {
        a["loaded"] = json!(false)
    }
    let mut detail = gear::detail(&sheet["inventoryWeapons"][i]);
    detail["coreAmmo"] = a;
    set(sheet, "inventory", i, &detail)
}

pub fn full_auto(weapon: &Value, range: &Value, carefree: bool) -> bool {
    if carefree {
        weapon["singleShot"] != true && weapon["shortRange"] != true
    } else {
        list(&weapon["fullAutoRanges"]).contains(range)
    }
}
pub fn adjustment(weapon: &Value, range: &Value, carefree: &Value) -> Option<(i64, bool)> {
    if carefree.is_string() {
        return Some((i64::from(carefree == "two-handed"), false));
    }
    let delta = &weapon["ranges"][text(range)];
    if delta == false {
        return None;
    }
    Some((
        n(&delta["modifier"]),
        delta["gamble"] == true
            || weapon["explosive"] == true && matches!(text(range), "melee" | "close"),
    ))
}
