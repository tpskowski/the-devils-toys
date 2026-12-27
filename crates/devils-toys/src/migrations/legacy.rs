use super::{COMBATANTS, add, available_slug, columns, schema, swap};
use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

pub(super) fn origins(db: &Connection, infer: bool) -> Result<()> {
    if infer {
        add(
            db,
            "characters",
            &["origin_room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL"],
        )?;
        db.execute_batch(
            "UPDATE characters SET origin_room_id=(
      SELECT MIN(r.id) FROM rooms r JOIN memberships m ON m.room_id=r.id
      WHERE r.system=characters.system AND m.account_id=characters.owner_account_id
        AND r.created_at<=characters.updated_at HAVING COUNT(*)=1
    ) WHERE pool_room_id IS NULL",
        )?;
    }
    if schema(db, "legacy_character_rooms")?.is_empty() {
        db.execute_batch(
            "CREATE TABLE legacy_character_rooms (
        character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        PRIMARY KEY (character_id, room_id)
      );
      INSERT INTO legacy_character_rooms (character_id, room_id)
        SELECT c.id, r.id FROM characters c
        JOIN memberships m ON m.account_id = c.owner_account_id
        JOIN rooms r ON r.id = m.room_id AND r.system = c.system
        WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND r.created_at <= c.updated_at",
        )?;
    }
    Ok(())
}
pub(super) fn unplaced(db: &Connection) -> Result<()> {
    if db
        .prepare(
            "SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='characters_require_room'",
        )?
        .exists([])?
    {
        return Ok(());
    }
    db.execute_batch(
        "INSERT OR IGNORE INTO legacy_character_rooms (character_id, room_id)
   SELECT c.id,m.room_id FROM characters c JOIN memberships m ON m.active_character_id=c.id
   WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL",
    )?;
    let unplaced = "pool_room_id IS NULL AND origin_room_id IS NULL AND NOT EXISTS(SELECT 1 FROM legacy_character_rooms link WHERE link.character_id=characters.id)";
    let systems = db
        .prepare(&format!(
            "SELECT DISTINCT system FROM characters WHERE {unplaced}"
        ))?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let admin = db
        .query_row(
            "SELECT id,is_admin FROM accounts ORDER BY is_admin DESC,id LIMIT 1",
            [],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, bool>(1)?)),
        )
        .optional()?;
    if let Some((id, is_admin)) = admin {
        for system in systems {
            let name = format!("Unassigned characters ({system})");
            db.execute("INSERT INTO rooms(name,slug,system,theme,archived,created_by) VALUES(?,?,?,'used',1,?)",params![name,available_slug(db,&name)?,system,id])?;
            let room = db.last_insert_rowid();
            if is_admin {
                db.execute(
                    "INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'gm')",
                    params![room, id],
                )?;
            }
            db.execute("INSERT INTO room_state(room_id) VALUES(?)", [room])?;
            db.execute(
                &format!("UPDATE characters SET origin_room_id=? WHERE system=? AND {unplaced}"),
                params![room, system],
            )?;
        }
    }
    db.execute_batch(
        "CREATE TRIGGER characters_require_room BEFORE INSERT ON characters
        WHEN NEW.origin_room_id IS NULL AND NEW.pool_room_id IS NULL
        BEGIN SELECT RAISE(ABORT, 'Choose a room for this character.'); END",
    )?;
    Ok(())
}
fn field(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => v.to_string(),
    }
}
fn roster(db: &Connection, room: i64, mut state: Value) -> Result<()> {
    if !state.is_object() {
        return Ok(());
    }
    if !state["starships"].is_array()
        && state["starship"].as_object().is_some_and(|s| !s.is_empty())
    {
        let mut ship = state["starship"].take();
        ship["id"] = json!("legacy-starship");
        state["starships"] = json!([ship]);
    }
    if !state["obligations"].is_array()
        && let Some(debt) = state["groupDebt"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    {
        state["obligations"] = json!([{"id":"legacy-debt","name":"Group debt","details":debt}]);
    }
    let Some(map) = state.as_object_mut() else {
        return Ok(());
    };
    if !["hirelings", "starship", "groupDebt"]
        .iter()
        .any(|k| map.contains_key(*k))
        && !["starships", "obligations"].iter().any(|k| {
            map.get(*k)
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty())
        })
    {
        return Ok(());
    }
    map.shift_remove("groupDebt");
    map.shift_remove("starship");
    for (key, prefix) in [
        ("hirelings", "hireling"),
        ("starships", "starship"),
        ("obligations", "obligation"),
    ] {
        let Some(Value::Array(items)) = map.shift_remove(key) else {
            continue;
        };
        for (index, mut item) in items.into_iter().enumerate() {
            if !item.is_object() {
                continue;
            }
            let name = field(&item["name"]);
            let id = if item["id"].is_null()
                || item["id"] == false
                || item["id"] == 0
                || item["id"] == ""
            {
                format!("{prefix}-{}", index + 1)
            } else {
                field(&item["id"])
            };
            if key == "obligations" {
                db.execute("INSERT INTO group_obligations(room_id,name,owed_to,amount,details,sort_order,legacy_id) VALUES(?,?,?,?,?,?,?)",params![room,name,field(&item["owedTo"]),field(&item["amount"]),field(&item["details"]),index as i64,id])?;
            } else {
                let Some(obj) = item.as_object_mut() else {
                    continue;
                };
                obj.shift_remove("name");
                obj.shift_remove("id");
                let sql = if key == "hirelings" {
                    "INSERT INTO group_hirelings(room_id,name,sort_order,sheet_json,legacy_id) VALUES(?,?,?,?,?)"
                } else {
                    "INSERT INTO group_assets(room_id,kind,name,sort_order,sheet_json,legacy_id) VALUES(?,'starship',?,?,?,?)"
                };
                db.execute(sql, params![room, name, index as i64, item.to_string(), id])?;
            }
        }
    }
    db.execute(
        "UPDATE room_state SET group_json=? WHERE room_id=?",
        params![state.to_string(), room],
    )?;
    Ok(())
}
pub(super) fn groups(db: &Connection) -> Result<()> {
    let mut query=db.prepare(r#"SELECT room_id,group_json FROM room_state
       WHERE group_json LIKE '%"hirelings"%' OR group_json LIKE '%"starships"%' OR group_json LIKE '%"starship"%'
       OR group_json LIKE '%"obligations"%' OR group_json LIKE '%"groupDebt"%'"#)?;
    for row in query.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (id, text) = row?;
        roster(db, id, serde_json::from_str(&text)?)?;
    }
    drop(query);
    for (table, target, key) in [
        ("hireling_images", "group_hirelings", "hireling_id"),
        ("starship_images", "group_assets", "starship_id"),
    ] {
        if schema(db, table)?.is_empty() {
            continue;
        }
        let condition = format!(
            "FROM {table} i WHERE i.room_id={target}.room_id AND i.{key}={target}.legacy_id"
        );
        let assignments = ["filename", "stored_name", "mime_type", "size"]
            .map(|name| format!("portrait_{name}=(SELECT {name} {condition})"));
        db.execute_batch(&format!(
            "UPDATE {target} SET {} WHERE EXISTS(SELECT 1 {condition}); DROP TABLE {table};",
            assignments.join(",")
        ))?;
    }
    for table in ["group_hirelings", "group_assets", "group_obligations"] {
        add(db, table, &["revision INTEGER NOT NULL DEFAULT 0"])?;
    }
    Ok(())
}
pub(super) fn encounters(db: &Connection) -> Result<()> {
    if !schema(db, "encounter_cards")?.is_empty() {
        let waited = if columns(db, "encounter_cards")?
            .iter()
            .any(|c| c == "waited")
        {
            "waited"
        } else {
            "0"
        };
        db.execute_batch(&format!("INSERT INTO initiative_slots(encounter_id,rank,used,waited)
      SELECT encounter_id,rank,used,{waited} FROM encounter_cards;
      INSERT INTO initiative_slot_members(slot_id,combatant_id)
      SELECT s.id,c.combatant_id FROM encounter_cards c JOIN initiative_slots s USING(encounter_id,rank);
      DROP TABLE encounter_cards"))?;
    }
    if !schema(db, "encounter_combatants")?.contains("REFERENCES group_hirelings") {
        db.execute_batch(&format!(
            "CREATE TABLE encounter_combatants_rebuilt ({COMBATANTS}\n    )"
        ))?;
        let old = columns(db, "encounter_combatants")?;
        let names = columns(db, "encounter_combatants_rebuilt")?
            .into_iter()
            .filter(|c| c != "hireling_id" && old.contains(c))
            .collect::<Vec<_>>();
        let keep = names.join(",");
        let select = names
            .iter()
            .map(|c| format!("c.{c}"))
            .collect::<Vec<_>>()
            .join(",");
        let source = "FROM group_hirelings h JOIN encounters e ON e.id=c.encounter_id WHERE h.room_id=e.room_id AND h.legacy_id=c.hireling_id";
        db.execute_batch(&format!("INSERT INTO encounter_combatants_rebuilt ({keep},hireling_id) SELECT {select},CASE WHEN c.kind='hireling' THEN (SELECT h.id {source}) END
      FROM encounter_combatants c WHERE c.kind<>'hireling' OR EXISTS (SELECT 1 {source})"))?;
        swap(db, "encounter_combatants")?;
        db.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS encounter_combatants_character ON encounter_combatants (encounter_id,character_id) WHERE character_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS encounter_combatants_hireling ON encounter_combatants (encounter_id,hireling_id) WHERE hireling_id IS NOT NULL;")?;
    }
    Ok(())
}
