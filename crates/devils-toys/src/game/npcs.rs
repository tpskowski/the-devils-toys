//! Room bestiary. The revealed list is an independent, narrow SQL projection.
//! Catalogue overrides have stable keys, and a spawned copy is never revealed.
use super::*;
use devils_rules::npcs as rules;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::collections::HashSet;

pub(super) fn supports(path: &str) -> bool {
    path == "/api/rooms/:roomId/npcs" || path.starts_with("/api/rooms/:roomId/npcs/")
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
pub(super) fn fields(raw: &Value) -> Value {
    raw.as_str()
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}
fn portraits(def: &Value) -> bool {
    def["id"] == "outgunned"
        && def["npcStatblock"]["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|f| f["key"] == "portrait")
}
fn catalog(g: &Game, def: &Value, room: i64) -> Result<Vec<Value>> {
    let state = composition::current(g.db, def, room)?;
    library::npcs(g, def, &state)
}
fn declared(def: &Value, mut entry: Value) -> Value {
    entry["catalogKey"] = json!(library::npc_key(&entry));
    if entry["statblock"].is_null() {
        entry["statblock"] = rules::parse(&def["npcStatblock"], text(&entry["markdown"]));
    }
    entry
}
pub(super) fn select(
    g: &Game,
    def: &Value,
    id: Option<&str>,
    name: Option<&str>,
) -> Result<Option<Value>> {
    let mut matches = catalog(g, def, g.room())?.into_iter().filter(|entry| {
        if let Some(id) = id {
            entry["id"] == id
        } else {
            name.is_some_and(|v| entry["name"] == v)
        }
    });
    let Some(entry) = matches.next() else {
        return Ok(None);
    };
    if id.is_none() && matches.next().is_some() {
        return Ok(None);
    }
    let key = library::npc_key(&entry);
    if let Some(v) = api::rows(
        g.db,
        "SELECT name,notes,statblock_json FROM custom_npcs WHERE room_id=? AND catalog_key=?",
        params![g.room(), key],
    )?
    .pop()
    {
        return Ok(Some(
            json!({"name":v["name"],"markdown":v["notes"],"statblock":fields(&v["statblock_json"]),"catalogKey":key}),
        ));
    }
    Ok(Some(declared(def, entry)))
}
fn read(g: &Game, def: &Value) -> Result<Output> {
    let custom = api::rows(
        g.db,
        "SELECT id,name,notes,statblock_json,revealed,updated_at,catalog_key FROM custom_npcs WHERE room_id=? AND spawned=0 ORDER BY name",
        [g.room()],
    )?;
    let entries = catalog(g, def, g.room())?;
    let available = entries.iter().map(library::npc_key).collect::<HashSet<_>>();
    let customized = custom
        .iter()
        .filter_map(|v| v["catalog_key"].as_str())
        .collect::<HashSet<_>>();
    let catalog = entries
        .into_iter()
        .filter(|e| !customized.contains(library::npc_key(e).as_str()))
        .map(|v| declared(def, v))
        .collect::<Vec<_>>();
    let custom=custom.into_iter().filter(|v|v["catalog_key"].as_str().is_none_or(|k|k.is_empty()||available.contains(k))).map(|v|json!({
        "id":v["id"],"name":v["name"],"notes":v["notes"],"statblock":fields(&v["statblock_json"]),
        "revealed":v["revealed"]==1,"catalogKey":v["catalog_key"],"updatedAt":v["updated_at"]
    })).collect::<Vec<_>>();
    Ok(Output::ok(
        json!({"catalog":catalog,"custom":custom,"definition":def["npcStatblock"],"portraits":portraits(def)}),
    ))
}
fn spawned(g: &Game) -> Result<Output> {
    let mut rows=api::rows(g.db,"SELECT c.id AS combatantId,c.name,c.hp_current AS hpCurrent,c.hp_max AS hpMax,
    c.statblock_json AS statblock,c.included,e.id AS encounterId,e.name AS encounterName,e.active AS encounterActive
    FROM encounter_combatants c JOIN encounters e ON e.id=c.encounter_id
    WHERE e.room_id=? AND c.kind='npc' ORDER BY e.active DESC,e.name,c.sort_order,c.id",[g.room()])?;
    for row in &mut rows {
        api::booleans(row, &["included", "encounterActive"]);
        row["statblock"] = fields(&row["statblock"])
    }
    Ok(Output::ok(json!({"spawned":rows})))
}
fn unknown() -> anyhow::Error {
    missing("Custom NPC not found.")
}
pub(super) fn spawn(g: &Game, name: &str, notes: &str, block: &str, key: &str) -> Result<i64> {
    if let Some(id)=g.db.query_row("SELECT id FROM custom_npcs WHERE room_id=? AND name=? AND spawned=1 AND source_catalog_key=?",params![g.room(),name,key],|r|r.get(0)).optional()?{return Ok(id)}
    g.db.execute("INSERT INTO custom_npcs(room_id,created_by,name,notes,statblock_json,spawned,source_catalog_key)
        VALUES(?,?,?,?,?,1,?)",params![g.room(),g.user.id,name,notes,block,key])?;
    Ok(g.db.last_insert_rowid())
}
fn delete(g: &Game, id: i64) -> Result<Output> {
    for row in api::rows(
        g.db,
        "SELECT DISTINCT c.name,n.notes,n.statblock_json,n.catalog_key
        FROM custom_npcs n JOIN encounter_combatants c ON c.npc_id=n.id
        WHERE n.room_id=? AND n.id=? AND n.catalog_key IS NOT NULL",
        params![g.room(), id],
    )? {
        let name = text(&row["name"]);
        let spawned = spawn(
            g,
            name,
            text(&row["notes"]),
            text(&row["statblock_json"]),
            text(&row["catalog_key"]),
        )?;
        g.db.execute(
            "UPDATE encounter_combatants SET npc_id=? WHERE npc_id=? AND name=?",
            params![spawned, id, name],
        )?;
    }
    if g.db.execute(
        "DELETE FROM custom_npcs WHERE id=? AND room_id=?",
        [id, g.room()],
    )? == 0
    {
        return Err(unknown());
    }
    Ok(Output::empty(204))
}

fn insert(
    g: &Game,
    room: i64,
    name: &str,
    notes: &str,
    block: &str,
    key: Option<&str>,
) -> Result<Value> {
    g.db.execute(
        "INSERT INTO custom_npcs(room_id,created_by,name,notes,statblock_json,source_catalog_key)
        VALUES(?,?,?,?,?,?)",
        params![room, g.user.id, name, notes, block, key],
    )?;
    let stats = serde_json::from_str::<Value>(block)
        .ok()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    Ok(
        json!({"id":g.db.last_insert_rowid(),"name":name,"notes":notes,"statblock":stats,"revealed":false}),
    )
}
fn duplicate(g: &Game, def: &Value, id: i64, copy: bool) -> Result<(i64, Output)> {
    let target = if copy {
        let room = g.body()["roomId"]
            .as_i64()
            .filter(|id| *id > 0)
            .ok_or_else(|| bad("Choose a room to copy into."))?;
        if room == g.room() {
            return Err(bad("That is the room it is already in."));
        }
        if !g.can_configure(room)? {
            return Err(missing("Room not found."));
        }
        room
    } else {
        g.room()
    };
    let row = api::rows(
        g.db,
        "SELECT name,notes,statblock_json,COALESCE(catalog_key,source_catalog_key) AS source
        FROM custom_npcs WHERE id=? AND room_id=? AND (spawned=0 OR ?=0)",
        params![id, g.room(), copy],
    )?
    .pop()
    .ok_or_else(unknown)?;
    let key = row["source"].as_str();
    let name = if copy {
        let system: String =
            g.db.query_row("SELECT system FROM rooms WHERE id=?", [target], |r| {
                r.get(0)
            })?;
        if system != def["id"] {
            return Err(reject(409, "Both rooms must run the same system."));
        }
        if let Some(key) = key.filter(|k| !k.is_empty())
            && !catalog(g, def, target)?
                .iter()
                .any(|e| library::npc_key(e) == key)
        {
            return Err(reject(
                409,
                "Enable the NPC’s source module in the destination room first.",
            ));
        }
        text(&row["name"]).to_owned()
    } else {
        api::clip(&format!("{} (copy)", text(&row["name"])), 100)
    };
    let mut npc = insert(
        g,
        target,
        &name,
        text(&row["notes"]),
        text(&row["statblock_json"]),
        key,
    )?;
    if copy {
        npc["roomId"] = json!(target)
    }
    Ok((target, Output::json(201, json!({"npc":npc}))))
}
fn from_catalog(g: &Game, def: &Value) -> Result<Output> {
    let invalid = || bad("Choose a built-in bestiary entry.");
    let read = |key: &str, max: usize| {
        g.body()
            .get(key)
            .map(|v| {
                v.as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && s.encode_utf16().count() <= max)
                    .ok_or_else(invalid)
            })
            .transpose()
    };
    let (id, name) = (read("id", 240)?, read("name", 200)?);
    if id.is_none() && name.is_none() {
        return Err(invalid());
    }
    let entry =
        select(g, def, id, name)?.ok_or_else(|| missing("Built-in bestiary entry not found."))?;
    let mut npc = insert(
        g,
        g.room(),
        text(&entry["name"]),
        text(&entry["markdown"]),
        &entry["statblock"].to_string(),
        entry["catalogKey"].as_str(),
    )?;
    let key = text(&def["npcStatblock"]["hitPointsKey"]);
    npc["parseWarning"] = if entry["statblock"][key].is_number() {
        Value::Null
    } else {
        json!("stats could not be read — fill them in")
    };
    Ok(Output::json(201, json!({"npc":npc})))
}
fn save(g: &Game, def: &Value, id: i64) -> Result<Output> {
    let room = g.room();
    let key = g.param("key");
    let patch = g.method() == "PATCH";
    let put = g.method() == "PUT";
    if put
        && catalog(g, def, room)?
            .iter()
            .filter(|v| library::npc_key(v) == key)
            .count()
            != 1
    {
        return Err(missing("NPC template not found."));
    }
    let invalid = || bad("Give the NPC a name and valid notes.");
    let body = g.body();
    let name = body["name"]
        .as_str()
        .map(str::trim)
        .filter(|v| !v.is_empty() && v.encode_utf16().count() <= 100)
        .ok_or_else(invalid)?;
    let notes = if g.method() == "POST" && body.get("notes").is_none() {
        ""
    } else {
        body["notes"]
            .as_str()
            .filter(|v| v.encode_utf16().count() <= 10_000)
            .ok_or_else(invalid)?
    };
    let stats = body.get("statblock");
    let portrait = if patch { body.get("portrait") } else { None };
    if put && stats.is_none()
        || stats.is_some_and(|v| {
            v.as_object()
                .is_none_or(|m| m.values().any(|v| !v.is_number() && !v.is_string()))
        })
        || portrait.is_some_and(|v| stats.is_some() || (!v.is_string() && !v.is_null()))
    {
        return Err(invalid());
    }
    if portrait.is_some() && !portraits(def) {
        return Err(bad("This system does not support NPC portraits."));
    }
    let change = json!({"portrait":portrait});
    let block = stats.or_else(|| portrait.filter(|p| p.is_string()).map(|_| &change));
    if let Some(v) = block
        && let Some(error) = rules::issues(&def["npcStatblock"], v)
            .as_object()
            .and_then(|m| m.values().next())
            .and_then(Value::as_str)
    {
        return Err(bad(error));
    }
    if patch {
        if g.db.execute("UPDATE custom_npcs SET name=?,notes=?,statblock_json=COALESCE(?,CASE WHEN ?
        THEN json_patch(statblock_json,?) ELSE statblock_json END),updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=?",
        params![name,notes,stats.map(Value::to_string),portrait.is_some(),change.to_string(),id,room])?==0{return Err(unknown())}
        return Ok(Output::empty(204));
    }
    let block = stats.map(Value::to_string).unwrap_or_else(|| "{}".into());
    if put {
        let saved:i64=g.db.query_row("INSERT INTO custom_npcs(room_id,created_by,name,notes,statblock_json,catalog_key)
        VALUES(?,?,?,?,?,?) ON CONFLICT(room_id,catalog_key) DO UPDATE SET name=excluded.name,notes=excluded.notes,
        statblock_json=excluded.statblock_json,updated_at=CURRENT_TIMESTAMP RETURNING id",
        params![room,g.user.id,name,notes,block,key],|r|r.get(0))?;
        return Ok(Output::ok(json!({"npc":{"id":saved}})));
    }
    Ok(Output::json(
        201,
        json!({"npc":insert(g,room,name,notes,&block,None)?}),
    ))
}
fn reveal(g: &Game, id: i64) -> Result<Output> {
    let show = g.body()["revealed"]
        .as_bool()
        .ok_or_else(|| bad("Say whether this NPC is revealed."))?;
    if g.db.execute("UPDATE custom_npcs SET revealed=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=? AND spawned=0",params![show,id,g.room()])?==0{return Err(unknown())}
    Ok(Output::empty(204))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let room = g.room();
    if g.resource().ends_with("/revealed") {
        g.access_room()?;
        let npcs = api::rows(
            g.db,
            "SELECT id,name FROM custom_npcs WHERE room_id=? AND revealed=1 AND spawned=0 ORDER BY name,id",
            [room],
        )?;
        return Ok(Output::ok(json!({"npcs":npcs})));
    }
    if g.access(room)?.as_deref() != Some("gm") {
        return Err(reject(403, "The NPC catalog is reserved for the room GM."));
    }
    if g.resource().ends_with("/spawned") {
        return spawned(g);
    }
    let def = g.room_definition()?;
    if g.method() == "GET" {
        return read(g, &def);
    }
    let id = g.id("npcId");
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let (target, result) = match g.resource().rsplit('/').next().unwrap_or_default() {
        "clone" | "copy-to" => duplicate(g, &def, id, g.resource().ends_with("copy-to"))?,
        "from-catalog" => (room, from_catalog(g, &def)?),
        "reveal" => (room, reveal(g, id)?),
        _ if g.method() == "DELETE" => (room, delete(g, id)?),
        _ => (room, save(g, &def, id)?),
    };
    tx.commit()?;
    g.send("room", target, json!(ServerEvent::NpcsUpdated));
    if g.method() == "DELETE" {
        g.send("room", room, json!(ServerEvent::EncountersUpdated))
    }
    Ok(result)
}
