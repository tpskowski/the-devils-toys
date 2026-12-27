//! One transactional character writer for autosaves and resource spends.
//! Data from an inactive browser tab must not undo an encounter, a check,
//! a shared edit, or a completed advancement.
use super::*;
use devils_rules::{
    composition::{concurrent, sheets},
    dcc::inventory,
};
use rusqlite::{Transaction, TransactionBehavior::Immediate};

pub(super) fn patch(g: &mut Game) -> Result<Output> {
    let parsed = input::parse("edit", g.body())?;
    let role = g
        .role(g.room())?
        .ok_or_else(|| missing("Character not found."))?;
    let world = World::new(g)?;
    Ok(Output::ok(update(
        g,
        &world,
        &role,
        g.id("characterId"),
        parsed,
        |_| Ok(()),
    )?))
}
fn conflict(e: anyhow::Error) -> anyhow::Error {
    reject(409, e.to_string())
}
fn size(sheet: &Value) -> Result<()> {
    if !sheet.is_object() || sheet.to_string().encode_utf16().count() > 250_000 {
        return Err(bad("Invalid character data."));
    }
    Ok(())
}
fn truthy(v: &Value) -> bool {
    v != false && !v.is_null() && v != "" && v.as_f64() != Some(0.)
}
fn stale(saved: &Value, sheet: &Value) -> bool {
    [
        "dccLastAdvancement",
        "dccPendingAlignment",
        "dccLastLuckBurn",
        "dccBuildLevel",
    ]
    .into_iter()
    .any(|key| {
        saved.get(key).is_some() != sheet.get(key).is_some()
            || !concurrent::same(&saved[key], &sheet[key])
    })
}
pub(in crate::game) fn clear_incompatible(
    db: &Connection,
    world: &World,
    row: &Value,
) -> Result<()> {
    let id = row["id"].as_i64().context("Missing character ID")?;
    let link = links::read(db, id)?.unwrap_or_default();
    if world.def["composition"].is_null() && link.is_null() {
        return Ok(());
    }
    for active in api::rows(
        db,
        "SELECT DISTINCT room_id FROM memberships WHERE active_character_id=?",
        [id],
    )? {
        let room = active["room_id"].as_i64().context("Missing room")?;
        let target = World {
            def: world.def.clone(),
            state: composition::current(db, &world.def, room)?,
        };
        if target.admission(row, &link).is_some() {
            db.execute("UPDATE memberships SET active_character_id=NULL WHERE room_id=? AND active_character_id=?",[room,id])?;
        }
    }
    Ok(())
}
fn gear(g: &Game, world: &World, changes: &Value, saved: &Value, sheet: &mut Value) -> Result<()> {
    let rules = &world.def["dccAdvancement"];
    let equipment = if rules["inventory"].is_object()
        && sheet.get("dccInventory").is_some()
        && !inventory::valid(&saved["dccInventory"])
    {
        items::overlay(g, &world.def, &world.state)?["equipment"].take()
    } else {
        Value::Null
    };
    let issue_revision =
        inventory::edit(sheet, saved, changes, &equipment, rules).map_err(|e| {
            if e.to_string().starts_with("Check ") {
                invalid(e)
            } else {
                conflict(e)
            }
        })?;
    if issue_revision {
        sheet["dccGearRevision"] = json!(uuid::Uuid::new_v4().to_string())
    }
    Ok(())
}
pub(in crate::game) fn update(
    g: &mut Game,
    world: &World,
    role: &str,
    id: i64,
    mut changes: Value,
    before_commit: impl FnOnce(&Connection) -> Result<()>,
) -> Result<Value> {
    let db = g.r.db;
    let tx = Transaction::new_unchecked(db, Immediate)?;
    if !visible(g, g.room(), id, role, true)? {
        return Err(missing("Character not found."));
    }
    let original = row(g, id)?;
    let link = links::read(db, id)?.unwrap_or_default();
    let saved = world.sheet(g, &original, &link)?;
    let raw = group::sheet(&original);
    let dcc = world.def["dccAdvancement"].is_object();
    if let Some(alignment) = changes.get("startingAlignment") {
        if !dcc || !truthy(&saved["dccPendingAlignment"]) {
            return Err(reject(
                409,
                "This character has no pending starting alignment.",
            ));
        }
        changes["sheetPatch"] = json!({"alignment":alignment});
        changes["expectedSheetJson"] = original["sheet_json"].clone();
    }
    let name = changes["name"].as_str().map(str::trim);
    if name.is_some_and(|n| n.is_empty() || n.encode_utf16().count() > 80) {
        return Err(bad("Character names must be between 1 and 80 characters."));
    }
    let mut sheet = if let Some(patch) = changes.get("sheetPatch") {
        size(patch)?;
        let mut result = saved.clone();
        assign(&mut result, patch)?;
        if changes["finishBuild"] == true {
            result
                .as_object_mut()
                .context("Invalid sheet")?
                .remove("dccBuildLevel");
        }
        Some(result)
    } else {
        changes.get("sheet").cloned()
    };
    if let Some(v) = &mut sheet {
        gear(g, world, &changes, &saved, v)?
    }
    let current = world.rules(&original, &raw, &link, None).map_err(invalid)?;
    let requested = changes.get("ruleContext");
    let expected = changes.get("expectedRuleContext");
    if (requested.is_some() || expected.is_some())
        && !expected.is_some_and(|v| concurrent::same_context(&current["context"], v))
    {
        return Err(reject(
            409,
            "Character rules changed. Reload before saving this character.",
        ));
    }
    if let Some(requested) = requested
        && current["lockedResolutions"]
            .as_object()
            .into_iter()
            .flatten()
            .any(|(key, v)| requested["resolutions"].get(key).is_some_and(|s| s != v))
    {
        return Err(reject(
            409,
            "This avatar’s linked play mode fixes some of its rules.",
        ));
    }
    if let Some(sheet) = &mut sheet {
        if let Some(values) = changes.get("expectedEncounterValues") {
            let core = original["system"] == "outgunned"
                && (current["context"].is_null() || current["context"]["profile"] == "core");
            concurrent::merge_encounter(sheet, &saved, values, &current["sheetDefinition"], core)
                .map_err(conflict)?;
        }
        size(sheet)?;
    }
    // Resolve dependencies after merging any fields changed by a second editor.
    let rules = world
        .rules(
            &original,
            sheet.as_ref().unwrap_or(&saved),
            &link,
            requested.or_else(|| current.get("context")),
        )
        .map_err(invalid)?;
    if !list(&rules["missingModules"]).is_empty() {
        return Err(reject(
            409,
            "Enable this character’s required rules before saving it.",
        ));
    }
    if let Some(sheet) = &mut sheet {
        if let Some(values) = changes.get("expectedMeterCounts") {
            concurrent::merge_checks(sheet, &saved, values, &rules["sheetDefinition"]).map_err(
                |e| {
                    if e.to_string().starts_with("Reload ") {
                        invalid(e)
                    } else {
                        conflict(e)
                    }
                },
            )?;
        }
        sheets::choices(&rules["sheetDefinition"], sheet).map_err(invalid)?;
    }
    if (sheet.is_some() || requested.is_some())
        && let Some(keys) = link["shared_fields_json"].as_str()
    {
        ownership::check_shared(
            &serde_json::from_str(keys)?,
            &world.def["characterSheet"],
            &rules["sheetDefinition"],
            false,
        )?;
    }
    if name.is_none() && sheet.is_none() && requested.is_none() {
        return Err(bad("Give the character a name or sheet data."));
    }
    let expected = changes.get("expectedSheetJson");
    if expected.is_some_and(|v| v != &original["sheet_json"]) {
        return Err(reject(
            409,
            "The sheet changed. Reload before applying this action.",
        ));
    }
    if let Some(receipt) = changes.get("spendReceipt") {
        db.execute("INSERT INTO character_resource_spends(character_id,request_id,request_json) VALUES (?,?,?)",params![id,receipt["requestId"].as_str(),receipt["requestJson"].as_str()])?;
    }
    if dcc && let Some(sheet) = &mut sheet {
        if expected.is_none() && stale(&raw, sheet) {
            return Err(reject(
                409,
                "The character advanced or changed in another view. Reload before saving.",
            ));
        }
        if truthy(&raw["dccPendingAlignment"]) && truthy(&sheet["alignment"]) {
            funnel::align(g, world, role, sheet, &raw["dccPendingAlignment"])?
        }
    }
    let linked = sheet
        .map(|s| links::prepare(db, id, s, changes.get("expectedSharedFields")))
        .transpose()?;
    db.execute("UPDATE characters SET name=COALESCE(?,name),sheet_json=COALESCE(?,sheet_json),rule_context_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![name,linked.as_ref().map(|s|s.sheet.to_string()),rules.get("context").map(Value::to_string),id])?;
    if let Some(linked) = linked {
        linked.apply(db)?
    }
    let updated = row(g, id)?;
    clear_incompatible(db, world, &updated)?;
    before_commit(db)?;
    let result = read::describe(g, world, &updated)?;
    tx.commit()?;
    changed(g, &updated)?;
    Ok(json!({"character":result}))
}
