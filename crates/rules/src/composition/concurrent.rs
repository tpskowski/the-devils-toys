//! Three-way merge for browser sheet autosaves. If a browser echoes its
//! original value, keep the latest stored field (including its absence).
//! Refuse only a conflicting edit to the very same field.
use super::*;
use std::borrow::Cow;
use std::collections::HashSet;

pub fn concurrent(def: &Value, core: bool) -> Vec<(String, String)> {
    let mut resources = HashSet::<&str>::new();
    if core {
        resources.extend([
            "spotlight",
            "adrenaline",
            "cash",
            "left-for-dead",
            "advancements",
            "role",
            "trope",
            "feats",
        ]);
        for section in array(&def["sections"]) {
            let stat = def["layout"]["kind"] == "folio"
                && array(&def["layout"]["stats"]).contains(&section["id"]);
            for f in array(&section["fields"]) {
                if stat && f["key"] != section["id"]
                    || section["id"] == "conditions" && f["kind"] == "checkbox"
                {
                    resources.insert(text(&f["key"]));
                }
            }
        }
    }
    for recovery in array(&def["sections"])
        .iter()
        .map(|s| &s["recovery"])
        .filter(|v| v["partial"].is_object())
    {
        resources.extend(strings(&recovery["clear"]));
        resources.insert(text(&recovery["partial"]["reportField"]));
        for pool in array(&recovery["pools"]) {
            resources.extend([text(&pool["current"]), text(&pool["maximum"])]);
        }
        for option in array(&recovery["partial"]["options"]) {
            resources.insert(text(&option["usedField"]));
        }
    }
    let mut result = sheets::fields(def)
        .filter(|v| {
            v["entryMarking"].is_object()
                || v["spendOptions"].is_array()
                || v["inEncounter"] == true && v["meter"]["check"].is_null()
                || resources.contains(text(&v["key"]))
        })
        .map(|v| (text(&v["key"]).to_owned(), text(&v["label"]).to_owned()))
        .collect::<Vec<_>>();
    for field in array(&def["protectedFields"]) {
        let key = text(&field["key"]);
        if !result.iter().any(|(k, _)| k == key) {
            result.push((key.to_owned(), text(&field["label"]).to_owned()));
        }
    }
    if core {
        for item in array(&def["lists"]) {
            let key = text(&item["key"]);
            if matches!(key, "inventory" | "storage") {
                let label = text(&item["label"]);
                result.push((key.to_owned(), label.to_owned()));
                result.push((format!("{key}Weapons"), label.to_owned()));
            }
        }
        result.extend(
            [
                ("core.purchase-prices", "Gear purchase prices"),
                ("weaponSlot", "Readied weapon"),
                ("weaponOffhandSlot", "Off-hand weapon"),
                ("dualWield", "Dual wielding"),
            ]
            .map(|(k, v)| (k.to_owned(), v.to_owned())),
        )
    }
    result
}
/// Null and a missing field have the same baseline. Preserve object insertion
/// order for clients comparing the serialized JSON of entries and gear.
pub fn same(a: &Value, b: &Value) -> bool {
    if a.is_object() || a.is_array() {
        serde_json::to_vec(a).ok() == serde_json::to_vec(b).ok()
    } else {
        a == b
    }
}
fn reconcile(
    sheet: &mut Value,
    saved: &Value,
    expected: &Value,
    key: &str,
    conflict: impl FnOnce() -> Cow<'static, str>,
) -> Result<()> {
    let current = &saved[key];
    let proposed = &sheet[key];
    if same(proposed, expected) {
        if let Some(value) = saved.get(key) {
            sheet[key] = value.clone()
        } else if let Some(obj) = sheet.as_object_mut() {
            obj.remove(key);
        }
    } else if !same(current, expected) && !same(current, proposed) {
        bail!("{}", conflict())
    }
    Ok(())
}
pub fn merge_encounter(
    sheet: &mut Value,
    saved: &Value,
    expected: &Value,
    def: &Value,
    core: bool,
) -> Result<()> {
    for (key, label) in concurrent(def, core) {
        if let Some(baseline) = expected.get(&key) {
            reconcile(sheet, saved, baseline, &key, || {
                format!("{label} changed in another view. Reload before editing it.").into()
            })?;
        } else if !same(&saved[&key], &sheet[&key])
            && (array(&def["protectedFields"])
                .iter()
                .any(|v| v["key"] == key)
                || sheets::fields(def).any(|v| v["key"] == key && v["entryMarking"].is_object()))
        {
            bail!("Reload the character before editing {label}.");
        }
    }
    Ok(())
}
pub fn merge_checks(sheet: &mut Value, saved: &Value, expected: &Value, def: &Value) -> Result<()> {
    for field in sheets::fields(def).filter(|v| !v["meter"]["check"].is_null()) {
        let key = text(&field["key"]);
        let baseline = expected
            .get(key)
            .context("Reload the character before saving its check counters.")?;
        reconcile(sheet, saved, baseline, key, || {
            "The bullet count changed. Reload the character before correcting it.".into()
        })?;
    }
    Ok(())
}
pub fn same_context(a: &Value, b: &Value) -> bool {
    if a.is_null()
        || b.is_null()
        || a["profile"] != b["profile"]
        || a["resolutions"] != b["resolutions"]
    {
        return false;
    }
    let mut x = strings(&a["modules"]).collect::<Vec<_>>();
    let mut y = strings(&b["modules"]).collect::<Vec<_>>();
    x.sort_unstable();
    y.sort_unstable();
    x == y
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn full_sheet_autosave() -> Result<()> {
        let d = json!({"sections":[{"fields":[{"key":"hp","label":"HP","inEncounter":true},{"key":"cash","label":"Cash","spendOptions":[]},{"key":"bullets","meter":{"check":{}}}]}]});
        let old = json!({"hp":4,"cash":2,"bullets":3});
        let saved = json!({"hp":3,"bullets":0});
        let mut sheet = old.clone();
        merge_encounter(&mut sheet, &saved, &old, &d, false)?;
        merge_checks(&mut sheet, &saved, &old, &d)?;
        assert_eq!(sheet, saved);
        sheet["hp"] = json!(2);
        assert!(merge_encounter(&mut sheet, &saved, &old, &d, false).is_err());
        sheet["bullets"] = json!(1);
        assert!(merge_checks(&mut sheet, &saved, &old, &d).is_err());
        assert!(merge_checks(&mut sheet, &saved, &json!({}), &d).is_err());
        Ok(())
    }
}
