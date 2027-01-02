//! Carried weapon records are indexed by the same slots as the labels.
//! Resolve a held item at read time, including hand-written overrides.
use crate::book::{self, Reading};
use anyhow::Result;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn render(v: &Value) -> String {
    match v {
        Value::String(s) => s.to_string(),
        Value::Object(_) => "[object Object]".into(),
        Value::Null => String::new(),
        Value::Array(a) => a.iter().map(render).collect::<Vec<_>>().join(","),
        _ => v.to_string(),
    }
}
pub fn bulky(s: &str) -> bool {
    static BULKY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i-u:\bbulky\b)").unwrap());
    BULKY.is_match(s)
}
pub fn detail(v: &Value) -> Value {
    if v.is_boolean() {
        return json!({"weapon":v});
    }
    let mut result = json!({});
    if v["weapon"].is_boolean() {
        result["weapon"] = v["weapon"].clone()
    }
    for key in ["damage", "range", "notes"] {
        if let Some(value) = v[key].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            result[key] = json!(value)
        }
    }
    if let Some(a) = v["traits"].as_array() {
        let traits = a
            .iter()
            .map(|v| {
                if v.is_null() {
                    "null".to_owned()
                } else {
                    render(v).trim().to_owned()
                }
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>();
        if !traits.is_empty() {
            result["traits"] = json!(traits)
        } else if v["traitsCleared"] == true {
            result["traits"] = json!([]);
            result["traitsCleared"] = json!(true)
        }
    }
    let ammo = &v["coreAmmo"];
    if ammo["shots"]
        .as_u64()
        .is_some_and(|n| n <= 9_007_199_254_740_991)
    {
        result["coreAmmo"] = json!({"shots":ammo["shots"]})
    } else if ammo["loaded"].is_boolean() && ammo["reserve"].as_u64().is_some_and(|n| n <= 3) {
        result["coreAmmo"] = json!({"loaded":ammo["loaded"],"reserve":ammo["reserve"]})
    }
    if result.as_object().is_some_and(|m| m.is_empty()) {
        Value::Null
    } else {
        result
    }
}
pub fn merge(mut raw: Value, v: &Value) -> Value {
    for k in ["damage", "range", "weapon", "notes"] {
        if let Some(value) = v.get(k) {
            raw[k] = value.clone()
        }
    }
    if let Some(value) = v.get("traits") {
        if list(value).is_empty() {
            if let Some(m) = raw.as_object_mut() {
                m.remove("traits");
            }
        } else {
            raw["traits"] = value.clone()
        }
    }
    raw
}
fn index(sheet: &Value, key: &str) -> Option<u64> {
    let v = sheet.get(key)?;
    if v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()) {
        return Some(0);
    }
    if let Some(v) = v.as_bool() {
        return Some(v.into());
    }
    let n = v.as_f64().or_else(|| text(v).trim().parse().ok())?;
    (n >= 0. && n.fract() == 0.).then_some(n as u64)
}
pub fn held(sheet: &Value, slots: &Value) -> Result<Value> {
    let key = text(&slots["key"]);
    let overrides = &sheet[format!("{key}Weapons")];
    let count = slots["groupStarts"][0].as_u64().unwrap_or(4) as usize;
    let mut ready = vec![];
    let reader = Reading::new(slots)?;
    for (i, v) in list(&sheet[key]).iter().take(count).enumerate() {
        let label = render(v);
        let label = label.trim();
        if label.is_empty() {
            continue;
        }
        let (name, spec, detail_text) = book::split_label(label);
        let item = merge(
            reader.classify(name, "", spec, detail_text)?,
            &detail(&overrides[i]),
        );
        if item["weapon"] != true {
            continue;
        }
        let bulky = list(&item["traits"]).iter().any(|t| bulky(text(t)));
        ready.push(json!({"index":i,"label":label,"name":if name.is_empty(){label}else{name},"bulky":bulky,"held":item}));
    }
    let at = |key| index(sheet, key).and_then(|i| ready.iter().find(|w| w["index"] == i));
    let main = at("weaponSlot").or_else(|| ready.first());
    let pair = main.is_some_and(|m| {
        m["bulky"] != true
            && ready
                .iter()
                .any(|w| w["bulky"] != true && w["index"] != m["index"])
    });
    let dual = pair && sheet["dualWield"] == true;
    let mut out = json!({"readied":ready,"canPair":pair,"dual":dual});
    if let Some(m) = main {
        out["main"] = m.clone();
        if dual
            && let Some(o) =
                at("weaponOffhandSlot").filter(|o| o["bulky"] != true && o["index"] != m["index"])
        {
            out["offhand"] = o.clone()
        }
    }
    Ok(out)
}

pub fn fields(def: &Value) -> impl Iterator<Item = &Value> {
    list(&def["sections"])
        .iter()
        .flat_map(|v| list(&v["fields"]))
}
pub fn resources(def: &Value, sheet: &Value) -> Value {
    Value::Array(
        fields(def)
            .filter(|f| {
                let m = &f["meter"];
                f["inEncounter"] == true
                    && f["kind"] == "number"
                    && m["clickable"] == true
                    && m["presentation"] != "cylinder"
                    && (m["check"].is_null() || m["check"] == false)
            })
            .map(|f| {
                let mut v = json!({"field":f});
                if let Some(value) = sheet.get(text(&f["key"])) {
                    v["value"] = value.clone()
                }
                if let Some(key) = f["meter"]["capacityKey"].as_str().filter(|s| !s.is_empty())
                    && let Some(input) =
                        fields(def).find(|f| f["key"] == key && f["kind"] == "number")
                    && let Some(limit) = sheet.get(key).or_else(|| input.get("defaultValue"))
                {
                    v["capacityValue"] = limit.clone()
                }
                v
            })
            .collect(),
    )
}
