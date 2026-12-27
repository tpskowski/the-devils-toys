//! Typed weapons, armor and other possessions. Keep old handwritten notes
//! if a line cannot be interpreted without guessing. Effective sheets are
//! projections: a read never updates another player's persisted inventory.
use super::*;
use std::collections::HashSet;
mod legacy;
use crate::composition::concurrent::same;
pub use legacy::{catalog, occupation_label, read, upgrade};
pub(super) static DIE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"(?i)^(?:[1-9]|1[0-9]|20)?d(?:{})(?:[+-][0-9]{{1,2}})?$",
        crate::tables::sides_pattern()
    ))
    .unwrap()
});
pub fn valid_damage(v: &str) -> bool {
    DIE.is_match(v) || (1..=3).contains(&v.len()) && v.bytes().all(|c| c.is_ascii_digit())
}
fn bounded(v: &Value) -> bool {
    signed(v).is_some_and(|n| n.unsigned_abs() <= 100)
}
pub fn valid(value: &Value) -> bool {
    let Some(items) = value.as_array() else {
        return false;
    };
    let mut seen = HashSet::new();
    let mut worn = [false; 2];
    items.iter().all(|row| {
        let id = text(&row["id"]);
        let name = text(&row["name"]);
        if id.is_empty()
            || id.encode_utf16().count() > 100
            || !seen.insert(id)
            || name.trim().is_empty()
            || name.encode_utf16().count() > 300
            || name.contains(['\r', '\n'])
            || !row["notes"].is_string()
            || signed(&row["quantity"]).unwrap_or_default() < 1
            || row.get("source").is_some_and(|v| !v.is_string())
        {
            return false;
        }
        match text(&row["kind"]) {
            "item" | "legacy" => true,
            "weapon" => {
                valid_damage(text(&row["damage"]))
                    && bounded(&row["attack"])
                    && bounded(&row["extraDamage"])
                    && matches!(text(&row["training"]), "auto" | "trained" | "untrained")
                    && matches!(text(&row["mode"]), "melee" | "missile")
                    && row.get("lightweight").is_none_or(Value::is_boolean)
                    && row["twoHanded"].is_boolean()
                    && row["closeStrength"].is_boolean()
                    && row["backstab"]
                        .as_str()
                        .is_some_and(|s| s.is_empty() || valid_damage(s))
            }
            "armor" => {
                if row["equipped"] == true
                    && std::mem::replace(&mut worn[(row["shield"] == true) as usize], true)
                {
                    return false;
                }
                bounded(&row["ac"])
                    && bounded(&row["speed"])
                    && bounded(&row["penalty"])
                    && DIE.is_match(text(&row["fumble"]))
                    && row["shield"].is_boolean()
                    && row["equipped"].is_boolean()
                    && row.get("totalsIncluded").is_none_or(Value::is_boolean)
            }
            _ => false,
        }
    })
}
fn normalize(rows: &Value) -> Value {
    let mut result = rows.clone();
    for row in result
        .as_array_mut()
        .into_iter()
        .flatten()
        .filter(|v| v["kind"] == "legacy")
    {
        let name = text(&row["name"]).trim().to_lowercase();
        if matches!(name.as_str(), "armor" | "weapons" | "equipment") {
            row["name"] = json!(name)
        } else {
            row["notes"] = json!(
                [text(&row["name"]), text(&row["notes"])]
                    .into_iter()
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n")
            );
            row["name"] = json!("equipment");
        }
    }
    result
}
pub fn label(item: &Value) -> String {
    let mut result = text(&item["name"]).to_owned();
    if item["kind"] == "weapon" {
        result.push_str(" (");
        result.push_str(text(&item["damage"]));
        if truthy(&item["backstab"]) {
            result.push('/');
            result.push_str(text(&item["backstab"]))
        }
        result.push(')');
    }
    if let Some(n) = signed(&item["quantity"]).filter(|n| *n > 1) {
        result.push_str(&format!(" × {n}"))
    }
    result
}
#[derive(Default)]
struct Worn<'a> {
    ac: i64,
    speed: i64,
    penalty: i64,
    fumble: Option<&'a str>,
}
fn worn<'a>(items: &'a Value, extra: &[&'a Value]) -> Worn<'a> {
    let mut result = Worn::default();
    let mut main = false;
    for armor in list(items)
        .iter()
        .filter(|v| v["kind"] == "armor" && v["equipped"] == true)
        .chain(extra.iter().copied())
    {
        result.ac += signed(&armor["ac"]).unwrap_or(0);
        result.speed += signed(&armor["speed"]).unwrap_or(0);
        result.penalty += signed(&armor["penalty"]).unwrap_or(0);
        if result.fumble.is_none() || !main && armor["shield"] == false {
            result.fumble = armor["fumble"].as_str();
            main = armor["shield"] == false;
        }
    }
    result
}
pub(super) fn totals(sheet: &Value, rules: &Value) -> Result<(i64, i64)> {
    let creation = &rules["creation"];
    let sign = text(&sheet["luckyRoll"])
        .split(':')
        .next()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    let augur = |key: &str| {
        list(&creation["augurNames"][key])
            .iter()
            .any(|v| v == &sign)
    };
    let birth = integer(&sheet["birthAugurModifier"])
        .or_else(|| ability(&sheet["startingLuck"], rules))
        .unwrap_or(0);
    let base = creation["baseArmorClass"]
        .as_i64()
        .context("Missing base armor")?
        + modifier(sheet, "agility", rules).unwrap_or(0)
        + if augur("armorClass") { birth } else { 0 };
    let default = default_ancestry(rules).context("Missing ancestry")?;
    let race = sheet["ancestry"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| occupation(rules, &sheet["occupation"]))
        .or_else(|| sheet["class"].as_str())
        .unwrap_or(default);
    let speeds = &creation["ancestries"];
    let speed = speeds[race]["speed"]
        .as_i64()
        .or_else(|| speeds[default]["speed"].as_i64())
        .context("Missing speed")?;
    let luck = if augur("speed") {
        birth.saturating_mul(creation["speedLuckMultiplier"].as_i64().unwrap_or(0))
    } else {
        0
    };
    Ok((base, speed.saturating_add(luck)))
}
fn speed_number(v: &Value) -> Option<i64> {
    static N: LazyLock<Regex> = LazyLock::new(|| Regex::new("-?[0-9]+").unwrap());
    signed(v).or_else(|| N.find(text(v))?.as_str().parse().ok())
}
fn armor_patch(sheet: &Value, before: &Value, rows: &Value, rules: &Value) -> Result<Value> {
    let converted = list(rows)
        .iter()
        .filter(|row| {
            row["kind"] == "armor"
                && row["totalsIncluded"] == true
                && list(before).iter().any(|old| {
                    old["id"] == row["id"] && old["kind"] == "legacy" && old["name"] == "armor"
                })
        })
        .collect::<Vec<_>>();
    let old = worn(before, &converted);
    let new = worn(rows, &[]);
    let mut patch = json!({"dccArmorPenalty":new.penalty});
    let handwritten = !truthy(&sheet["dccInventory"]);
    if !converted.is_empty()
        || old.ac != new.ac
        || old.speed != new.speed
        || old.fumble != new.fumble
        || handwritten && old.fumble.is_some()
    {
        let legacy = converted.is_empty() && handwritten;
        let (base, normal) = totals(sheet, rules)?;
        let adjust = |value: Option<i64>, default: i64, was: i64, now: i64| {
            value
                .filter(|&v| !legacy || v != default)
                .map(|v| v.saturating_sub(was))
                .unwrap_or(default)
                .saturating_add(now)
        };
        patch["armorClass"] = json!(adjust(integer(&sheet["armorClass"]), base, old.ac, new.ac));
        patch["speed"] = json!(format!(
            "{} ft",
            adjust(speed_number(&sheet["speed"]), normal, old.speed, new.speed)
        ));
        patch["fumbleDie"] = new
            .fumble
            .map(Value::from)
            .unwrap_or_else(|| rules["inventory"]["unarmoredFumble"].clone())
    }
    Ok(patch)
}
fn overlay(base: &mut Value, patch: Value) -> Result<()> {
    if let Value::Object(fields) = patch {
        base.as_object_mut()
            .context("Invalid character data.")?
            .extend(fields)
    }
    Ok(())
}
pub fn gear_patch(sheet: &Value, before: &Value, rows: &Value, rules: &Value) -> Result<Value> {
    let mut patch = json!({"dccInventory":normalize(rows)});
    if !truthy(&sheet["dccInventory"]) && !truthy(&sheet["dccLegacyPossessions"]) {
        let mut old = json!({});
        for key in ["weapons", "armor", "equipment"] {
            if let Some(v) = sheet.get(key) {
                old[key] = v.clone()
            }
        }
        patch["dccLegacyPossessions"] = old;
    }
    let (mut weapons, mut armor, mut equipment) = (vec![], vec![], vec![]);
    for item in list(rows) {
        match text(&item["kind"]) {
            "weapon" => weapons.push(label(item)),
            "armor" if item["equipped"] == true => armor.push(label(item)),
            "item" | "armor" => equipment.push(label(item)),
            _ => {}
        }
    }
    patch["weapons"] = json!(weapons.join("\n"));
    patch["armor"] = json!(armor.join("\n"));
    patch["equipment"] = json!(equipment.join("\n"));
    overlay(&mut patch, armor_patch(sheet, before, rows, rules)?)?;
    Ok(patch)
}
pub fn initialize(sheet: &mut Value, rules: &Value) -> Result<()> {
    if !rules["inventory"].is_object() || sheet.get("dccInventory").is_none() {
        return Ok(());
    }
    let rows = &sheet["dccInventory"];
    ensure!(
        valid(rows),
        "Invalid dccInventory. Check item IDs, quantities, weapon and armor fields, and equipped armor."
    );
    let mut source = sheet.clone();
    source
        .as_object_mut()
        .context("Invalid character data.")?
        .remove("dccInventory");
    let mut patch = gear_patch(&source, rows, rows, rules)?;
    let has_speed = sheet["speed"].is_number() || !text(&sheet["speed"]).trim().is_empty();
    let has_ac = integer(&sheet["armorClass"]).is_some();
    if !list(rows)
        .iter()
        .any(|row| row["kind"] == "armor" && row["equipped"] == true)
    {
        let (ac, speed) = totals(sheet, rules)?;
        if !has_ac {
            patch["armorClass"] = json!(ac)
        }
        if !has_speed {
            patch["speed"] = json!(format!("{speed} ft"))
        }
        if text(&sheet["fumbleDie"]).trim().is_empty() {
            patch["fumbleDie"] = rules["inventory"]["unarmoredFumble"].clone()
        }
    }
    if sheet.get("dccArmorPenalty") == patch.get("dccArmorPenalty")
        && sheet.get("fumbleDie") == patch.get("fumbleDie")
    {
        let obj = patch.as_object_mut().context("Invalid patch")?;
        if has_ac {
            obj.remove("armorClass");
        }
        if has_speed {
            obj.remove("speed");
        }
    }
    overlay(sheet, patch)
}
/// Validate the client generation before computing any deltas. Return true
/// when the caller must issue a new random revision.
pub fn edit(
    sheet: &mut Value,
    old: &Value,
    changes: &Value,
    stock: &Value,
    rules: &Value,
) -> Result<bool> {
    if !rules["inventory"].is_object() {
        return Ok(false);
    }
    let full = changes.get("sheet").is_some();
    if full && old.get("dccGearRevision") != sheet.get("dccGearRevision") {
        bail!("Inventory or treasure changed in another view. Reload the character before saving.")
    }
    if old.get("dccInventory").is_some() && sheet.get("dccInventory").is_none() {
        bail!("Reload this character before replacing its inventory.")
    }
    let changed = !same(&old["dccInventory"], &sheet["dccInventory"])
        || old.get("dccInventory").is_some() != sheet.get("dccInventory").is_some();
    if changed && let Some(rows) = sheet.get("dccInventory") {
        ensure!(
            valid(rows),
            "Check your inventory values and equipped armor."
        );
        let before = read(old, stock, rules);
        let mut patch = gear_patch(old, &before, rows, rules)?;
        for key in ["armorClass", "speed"] {
            if let Some(value) = changes["sheet"].get(key)
                && (changes["dccArmorTotalsApplied"] == true || old[key] != *value)
            {
                patch.as_object_mut().context("Invalid patch")?.remove(key);
            }
        }
        overlay(sheet, patch)?
    }
    Ok(changed || old.get("treasure") != sheet.get("treasure"))
}
