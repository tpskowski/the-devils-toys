//! Kit grants occupy fixed slots. An edited slot belongs to the player,
//! including its use counter and any weapon details.
use super::*;
use crate::{core::equipment, gear};

fn granted(record: &Value) -> &[Value] {
    if record["skipped"] == true {
        return &[];
    }
    list(&record["applied"]["stow"])
        .iter()
        .find(|row| row["key"] == "gear")
        .map(|row| list(&row["items"]))
        .unwrap_or_default()
}

// Work on a copy so a full pack cannot partially replace a grant.
pub fn place(
    original: &Value,
    previous: &Value,
    kit: &Value,
    capacity: usize,
) -> Option<(Value, Vec<usize>)> {
    let mut sheet = original.clone();
    let mut gear = list(&sheet["gear"]).to_vec();
    let old = granted(previous);
    let items = granted(kit);
    let mut slots = vec![None; items.len()];
    // Legacy drafts appended one block. Prefer that over an earlier
    // identical item bought separately.
    let start = if !previous["gearSlots"].is_array() && !old.is_empty() {
        gear.windows(old.len())
            .rposition(|block| block == old)
            .unwrap_or(0)
    } else {
        0
    };
    for (i, item) in old.iter().enumerate() {
        let index = previous["gearSlots"][i]
            .as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .unwrap_or(start + i);
        if gear.get(index) != Some(item) {
            continue;
        }
        if items.get(i) == Some(item) && index < capacity {
            slots[i] = Some(index);
        } else {
            gear[index] = json!("");
            equipment::set(&mut sheet, "gear", index, &Value::Null);
            sheet
                .as_object_mut()?
                .shift_remove(&format!("crewGearUses{index}"));
        }
    }
    let mut next = 0;
    for (item, slot) in items.iter().zip(&mut slots) {
        if slot.is_some() {
            continue;
        }
        while next < capacity && gear.get(next).is_some_and(|v| !render(v).trim().is_empty()) {
            next += 1;
        }
        if next == capacity {
            return None;
        }
        if gear.len() <= next {
            gear.resize(next + 1, Value::Null);
        }
        gear[next] = item.clone();
        *slot = Some(next);
        sheet
            .as_object_mut()?
            .shift_remove(&format!("crewGearUses{next}"));
        if gear::detail(&original["gearWeapons"][next]).is_object() {
            equipment::set(&mut sheet, "gear", next, &Value::Null);
        }
    }
    let slots = slots.into_iter().collect::<Option<Vec<_>>>()?;
    if original["role"] == "The Grifter"
        && kit["candidates"][0]["itemId"] == "boy-problems/pocketknife"
        && !text(&kit["chosen"]).is_empty()
        && let Some(i) = items.iter().rposition(|item| *item == kit["chosen"])
    {
        let slot = slots[i];
        let mut detail = gear::detail(&sheet["gearWeapons"][slot]);
        detail["weapon"] = json!(true);
        equipment::set(&mut sheet, "gear", slot, &detail);
    }
    while gear
        .last()
        .is_some_and(|v| v.is_null() || v == "" || v == false || v.as_f64() == Some(0.))
    {
        gear.pop();
    }
    sheet["gear"] = Value::Array(gear);
    Some((sheet, slots))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn grant(items: Value) -> Value {
        json!({"chosen":"Laser pocketknife","candidates":[{"itemId":"boy-problems/pocketknife"}],"applied":{"stow":[{"key":"gear","items":items}]}})
    }
    #[test]
    fn retain_player_duplicate_and_uses_across_retries() {
        let old = grant(json!(["Light"]));
        let mut next = grant(json!(["Light", "Laser pocketknife"]));
        let original = json!({"gear":["Light","Laser pocketknife",null,"Key"],"role":"The Grifter",
            "gearWeapons":[null,{"weapon":true,"damage":"1d6"}],"crewGearUses3":{"limit":2}});
        let (sheet, slots) = place(&original, &old, &next, 4).unwrap();
        assert_eq!(slots, [0, 2]);
        assert_eq!(
            sheet["gear"],
            json!(["Light", "Laser pocketknife", "Laser pocketknife", "Key"])
        );
        assert_eq!(sheet["gearWeapons"][1], original["gearWeapons"][1]);
        assert_eq!(sheet["gearWeapons"][2], json!({"weapon":true}));
        assert_eq!(sheet["crewGearUses3"], original["crewGearUses3"]);
        next["gearSlots"] = json!(slots);
        assert_eq!(place(&sheet, &next, &next, 4), Some((sheet, slots)));
    }
    #[test]
    fn legacy_grants_use_the_last_block_and_clear_only_replaced_slots() {
        let original = json!({"gear":["A","B","A","B"],"gearWeapons":[null,null,null,{"weapon":true}],"crewGearUses1":{"limit":1},"crewGearUses3":{"limit":2}});
        let (result, slots) = place(
            &original,
            &grant(json!(["A", "B"])),
            &grant(json!(["A", "C"])),
            4,
        )
        .unwrap();
        assert_eq!(slots, [2, 3]);
        assert_eq!(result["gear"], json!(["A", "B", "A", "C"]));
        assert_eq!(result["crewGearUses1"], original["crewGearUses1"]);
        assert!(!result.as_object().unwrap().contains_key("crewGearUses3"));
        assert_eq!(result["gearWeapons"], json!([]));
    }
    #[test]
    fn edited_slots_survive_role_changes_and_full_packs_refuse_an_extra_item() {
        let original = json!({"gear":["A","Manual","B"]});
        let mut old = grant(json!(["A", "B"]));
        old["gearSlots"] = json!([0, 1]);
        let kit = grant(json!(["A", "C"]));
        assert!(place(&original, &old, &kit, 3).is_none());
        let (result, slots) = place(&original, &old, &kit, 4).unwrap();
        assert_eq!(slots, [0, 3]);
        assert_eq!(result["gear"], json!(["A", "Manual", "B", "C"]));
    }
}
