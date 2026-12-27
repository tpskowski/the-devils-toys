use super::*;
use crate::uploads::Batch;
use books::group::{assets as kinds, page};

fn admitted(g: &Game, characters: &[Value]) -> Result<HashSet<i64>> {
    let ids = characters.iter().map(|row| &row["id"]).collect::<Vec<_>>();
    Ok(serde_json::from_value(g.invoke(
        "admittedIds",
        &json!({"room":g.room(),"ids":ids}),
    )?)?)
}
pub(super) fn snapshot(g: &Game) -> Result<Vec<Value>> {
    let mut characters=api::rows(g.db,"SELECT id,owner_account_id IS NULL AND pool_room_id=?1 AS pool,portrait_stored_name FROM characters
        WHERE (owner_account_id IS NULL AND pool_room_id=?1)
        OR id IN (SELECT active_character_id FROM memberships WHERE room_id=?1)
        OR id IN (SELECT character_id FROM encounter_combatants JOIN encounters ON encounters.id=encounter_id WHERE room_id=?1)",[g.room()])?;
    let visible = admitted(g, &characters)?;
    characters.retain(|c| c["id"].as_i64().is_some_and(|id| visible.contains(&id)));
    Ok(characters)
}
fn pin(files: &mut Batch, row: &Value) -> Result<()> {
    if let Some(name) = row["portrait_stored_name"].as_str() {
        files.remove(name)?
    }
    Ok(())
}
fn opponents(g: &Game, d: &Value, before: &Value, after: &Value) -> Result<()> {
    let room = g.room();
    let previous = library::npcs(g, d, before)?;
    let current = library::npcs(g, d, after)?
        .iter()
        .map(library::npc_key)
        .collect::<HashSet<_>>();
    let removed = previous
        .iter()
        .map(library::npc_key)
        .filter(|key| !current.contains(key))
        .collect::<HashSet<_>>();
    if removed.is_empty() {
        return Ok(());
    }
    for key in &removed {
        g.db.execute(
            "DELETE FROM custom_npcs WHERE room_id=? AND (catalog_key=? OR source_catalog_key=?)",
            params![room, key, key],
        )?;
    }
    // Names can change on spawn. Only a unique original description
    // identifies a pre-catalogue NPC safely.
    for row in api::rows(
        g.db,
        "SELECT id,notes FROM custom_npcs WHERE room_id=? AND spawned=1 AND catalog_key IS NULL AND source_catalog_key IS NULL",
        [room],
    )? {
        if !row["notes"].as_str().is_some_and(|s| !s.trim().is_empty()) {
            continue;
        }
        let mut sources = previous.iter().filter(|v| v["markdown"] == row["notes"]);
        if let Some(source) = sources.next()
            && sources.next().is_none()
            && removed.contains(&library::npc_key(source))
        {
            g.db.execute(
                "DELETE FROM custom_npcs WHERE id=? AND room_id=?",
                params![row["id"].as_i64(), room],
            )?;
        }
    }
    Ok(())
}
fn group_rows(g: &Game, files: &mut Batch, old: &Value, new: &Value) -> Result<()> {
    let room = g.room();
    let new_kinds = kinds(new);
    for asset in kinds(old) {
        let next = new_kinds.iter().find(|v| v["kind"] == asset["kind"]);
        for row in api::rows(
            g.db,
            "SELECT id,sheet_json,portrait_stored_name FROM group_assets WHERE room_id=? AND kind=?",
            params![room, asset["kind"].as_str()],
        )? {
            let raw: Value =
                serde_json::from_str(row["sheet_json"].as_str().context("Missing asset")?)?;
            let profile = raw
                .get("$profile")
                .filter(|v| !v.is_null())
                .unwrap_or(&asset["defaultProfile"]);
            let has = |a: &Value| {
                a["profiles"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|v| v["id"] == *profile)
            };
            if next.is_some_and(|n| !has(&asset) || has(n)) {
                continue;
            }
            pin(files, &row)?;
            g.db.execute(
                "DELETE FROM group_assets WHERE room_id=? AND id=?",
                params![room, row["id"].as_i64()],
            )?;
        }
    }
    for (key, table) in [
        ("hirelings", "group_hirelings"),
        ("obligations", "group_obligations"),
    ] {
        if old[key].is_null() || old[key] == false || (!new[key].is_null() && new[key] != false) {
            continue;
        }
        if key == "hirelings" {
            for row in api::rows(
                g.db,
                "SELECT portrait_stored_name FROM group_hirelings WHERE room_id=?",
                [room],
            )? {
                pin(files, &row)?
            }
        }
        g.db.execute(&format!("DELETE FROM {table} WHERE room_id=?"), [room])?;
    }
    let fields = books::sheets::fields(new)
        .filter_map(|f| f["key"].as_str())
        .collect::<HashSet<_>>();
    if let Some(stored) =
        g.db.query_row(
            "SELECT group_json FROM room_state WHERE room_id=?",
            [room],
            |r| r.get::<_, String>(0),
        )
        .optional()?
    {
        let mut data: Value = serde_json::from_str(&stored)?;
        for key in books::sheets::fields(old).filter_map(|f| f["key"].as_str()) {
            if !fields.contains(key) {
                data.as_object_mut()
                    .context("Invalid group data")?
                    .shift_remove(key);
            }
        }
        g.db.execute(
            "UPDATE room_state SET group_json=?,group_revision=group_revision+1 WHERE room_id=?",
            params![data.to_string(), room],
        )?;
    }
    Ok(())
}
pub(super) fn assets(
    g: &Game,
    files: &mut Batch,
    d: &Value,
    before: &Value,
    after: &Value,
    lost: &[String],
    characters: &[Value],
) -> Result<()> {
    let room = g.room();
    opponents(g, d, before, after)?;
    group_rows(
        g,
        files,
        &page(d, before).map_err(invalid)?,
        &page(d, after).map_err(invalid)?,
    )?;
    let items = library::catalogue(g, d, "items.json")?;
    for item in items["lists"]
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
        .filter_map(Value::as_array)
        .flatten()
    {
        if api::strings(&item["requires"])
            .iter()
            .any(|key| lost.contains(key))
        {
            g.db.execute(
                "DELETE FROM room_retired_items WHERE room_id=? AND item_id=?",
                params![room, item["id"].as_str()],
            )?;
        }
    }
    g.db.execute("DELETE FROM room_items WHERE room_id=? AND EXISTS(SELECT 1 FROM json_each(item_json,'$.requires') WHERE value IN(SELECT value FROM json_each(?)))",params![room,json!(lost).to_string()])?;
    let keep = admitted(g, characters)?;
    for c in characters {
        let id = c["id"].as_i64().context("Missing character")?;
        if keep.contains(&id) {
            continue;
        }
        g.db.execute("UPDATE memberships SET active_character_id=NULL WHERE room_id=? AND active_character_id=?",[room,id])?;
        g.db.execute("DELETE FROM encounter_combatants WHERE character_id=? AND encounter_id IN (SELECT id FROM encounters WHERE room_id=?)",[id,room])?;
        g.db.execute(
            "DELETE FROM room_tags WHERE character_id=? AND room_id=?",
            [id, room],
        )?;
        if c["pool"] == 1 {
            pin(files, c)?;
            g.invoke("detachCharacters", &json!([id]))?;
            g.db.execute(
                "DELETE FROM characters WHERE id=? AND pool_room_id=? AND owner_account_id IS NULL",
                [id, room],
            )?;
        }
    }
    let lists = sheet(d, after)?;
    for list in sheet(d, before)?["lists"].as_array().into_iter().flatten() {
        if !lists["lists"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|v| v["key"] == list["key"])
        {
            g.db.execute(
                "DELETE FROM room_items WHERE room_id=? AND list_key=?",
                params![room, list["key"].as_str()],
            )?;
        }
    }
    Ok(())
}
