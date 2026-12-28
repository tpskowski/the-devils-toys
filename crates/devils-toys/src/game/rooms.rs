use super::*;
use crate::registry::character_wizard;
mod sections;
use devils_contracts::SystemOptionalRule;
use devils_rules::calendar::Calendar;
use rusqlite::{Transaction, TransactionBehavior::Immediate};

const FIELDS:&str="r.id,r.name,r.system,r.theme,r.archived,r.calendar_enabled AS calendarEnabled,
r.map_notation_enabled AS mapNotationEnabled,r.music_enabled AS musicEnabled,r.wiki_enabled AS wikiEnabled,r.character_wizard_on_entry AS wizard";
const EXTENDED: &str = "r.slug,r.show_other_room_characters AS showOtherRoomCharacters,r.dice_3d_enabled AS dice3dEnabled,r.dice_3d_theme AS dice3dTheme";
const FLAGS: &[&str] = &[
    "archived",
    "calendarEnabled",
    "mapNotationEnabled",
    "musicEnabled",
    "wikiEnabled",
    "dice3dEnabled",
    "showOtherRoomCharacters",
];
const SETTINGS: &[(&str, &str)] = &[
    ("archived", "archived"),
    ("calendarEnabled", "calendar_enabled"),
    ("mapNotationEnabled", "map_notation_enabled"),
    ("musicEnabled", "music_enabled"),
    ("wikiEnabled", "wiki_enabled"),
    ("dice3dEnabled", "dice_3d_enabled"),
    ("showOtherRoomCharacters", "show_other_room_characters"),
];
pub(super) fn supports(_method: &str, path: &str) -> bool {
    matches!(
        path,
        "/api/rooms"
            | "/api/rooms/:roomId"
            | "/api/room-config/rooms"
            | "/api/room-config/:roomId"
            | "/api/rooms/:roomId/admin-access"
            | "/api/rooms/:roomId/member-options"
            | "/api/rooms/:roomId/members"
            | "/api/rooms/:roomId/members/:accountId"
            | "/api/rooms/:roomId/active-character"
            | "/api/rooms/:roomId/calendar"
            | "/api/rooms/:roomId/calendar/events"
            | "/api/rooms/:roomId/calendar/set-time"
            | "/api/rooms/:roomId/calendar/advance"
    )
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    match (g.resource(), g.method()) {
        ("/api/rooms", "GET") => list(g, false),
        ("/api/rooms", "POST") => create(g),
        ("/api/rooms/:roomId", "GET") => read(g, false),
        ("/api/rooms/:roomId", "PATCH") => patch(g),
        ("/api/rooms/:roomId", "DELETE") => delete(g),
        ("/api/room-config/rooms", _) => list(g, true),
        ("/api/room-config/:roomId", _) => read(g, true),
        (path, _) if path.contains("/calendar") => calendar::handle(g),
        _ => roster::change(g),
    }
}
fn missing_room() -> anyhow::Error {
    missing("Room not found.")
}
pub(super) fn may_configure(g: &Game) -> Result<()> {
    if g.user.role == devils_contracts::AccountRole::Player {
        return Err(reject(
            403,
            "Room configuration is reserved for GMs and admins.",
        ));
    }
    Ok(())
}
pub(super) fn effective(db: &Connection, id: i64, rules: &[SystemOptionalRule]) -> Result<Value> {
    let mut result = json!({});
    if rules.is_empty() {
        return Ok(result);
    }
    let mut stmt =
        db.prepare_cached("SELECT rule_id,enabled FROM room_system_rules WHERE room_id=?")?;
    let settings = stmt
        .query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))?
        .collect::<rusqlite::Result<std::collections::HashMap<_, _>>>()?;
    for rule in rules {
        result[&rule.id] = json!(rule.enabled(settings.get(&rule.id).copied()));
    }
    Ok(result)
}
fn read_wizard(room: &mut Value, definition: Option<&Value>) {
    let raw = room.as_object_mut().unwrap().shift_remove("wizard");
    let preference = raw.and_then(|v| v.as_i64()).map(|v| v != 0);
    if let Some(value) = definition.and_then(|def| character_wizard(def, preference)) {
        room["characterWizardOnEntry"] = json!(value);
    }
}
fn list(g: &mut Game, configuration: bool) -> Result<Output> {
    let admin = g.user.is_admin;
    if configuration {
        may_configure(g)?;
    }
    let sql = if configuration {
        format!("SELECT {FIELDS},m.role FROM rooms r LEFT JOIN memberships m ON m.room_id=r.id AND m.account_id=?
            WHERE {} ORDER BY r.archived,r.name",if admin{"1"}else{"m.role='gm'"})
    } else {
        format!(
            "SELECT {FIELDS},{EXTENDED},s.name AS systemName,m.role FROM rooms r
            JOIN memberships m ON m.room_id=r.id JOIN systems s ON s.id=r.system
            WHERE m.account_id=? ORDER BY r.archived,
              (SELECT MAX(id) FROM messages WHERE room_id=r.id) DESC, r.created_at DESC,r.id DESC"
        )
    };
    let db = g.r.db;
    let mut rooms = api::rows(db, &sql, [g.user.id])?;
    let systems = g.registry.systems(&g.r)?;
    for record in &mut rooms {
        let id = record["id"].as_i64().context("No room id")?;
        if record["role"] == "player"
            && auth::role(db, g.user.id, id, g.r.session())?.as_deref() == Some("gm")
        {
            record["role"] = json!("gm");
            if !configuration {
                record["assumedAdmin"] = json!(true);
            }
        }
        if configuration {
            if record["role"] == "player" {
                continue;
            }
            if admin {
                record["requiresPrivacyScreen"] = json!(record["role"].is_null());
            }
            record["access"] = json!(if admin { "admin" } else { "gm" });
            record.as_object_mut().unwrap().remove("role");
        }
        api::booleans(record, FLAGS);
        let registered = systems.iter().find(|s| s.id == record["system"]);
        read_wizard(record, registered.map(|s| s.definition.as_ref()));
        let rules = registered.map(|s| s.rules.as_slice()).unwrap_or_default();
        record["rules"] = effective(db, id, rules)?;
    }
    if configuration {
        rooms.retain(|r| r["role"] != "player");
        let rooms: Vec<devils_contracts::RoomConfigRoom> =
            serde_json::from_value(Value::Array(rooms))?;
        return Ok(Output::ok(json!({"rooms":rooms,"viewerIsAdmin":admin})));
    }
    let rooms: Vec<devils_contracts::RoomSummary> = serde_json::from_value(Value::Array(rooms))?;
    Ok(Output::ok(json!({"rooms":rooms})))
}
fn read(g: &mut Game, configuration: bool) -> Result<Output> {
    let id = g.room();
    let role = if configuration {
        may_configure(g)?;
        if !g.can_configure(id)? {
            return Err(missing_room());
        }
        "gm".to_owned()
    } else {
        g.member()?
    };
    let gm = role == "gm";
    let extra = if configuration {
        String::new()
    } else {
        format!(",{EXTENDED}")
    };
    let mut room = api::rows(
        g.db,
        &format!("SELECT {FIELDS}{extra},r.calendar_json AS saved FROM rooms r WHERE r.id=?"),
        [id],
    )?
    .pop()
    .ok_or_else(missing_room)?;
    api::booleans(&mut room, FLAGS);
    let saved = room.as_object_mut().unwrap().remove("saved");
    let calendar = Calendar::read(saved.as_ref().and_then(Value::as_str));
    let system = room["system"].as_str().context("No system")?.to_owned();
    let db = g.r.db;
    let admin = g.user.is_admin;
    let registered = g.systems()?.iter().find(|s| s.id == system);
    let definition = registered.map(|s| s.definition.as_ref());
    read_wizard(&mut room, definition);
    let rules = registered.map(|s| s.rules.as_slice()).unwrap_or_default();
    room["rules"] = effective(db, id, rules)?;
    let rules = json!(rules);
    if configuration {
        let def = definition.ok_or_else(|| missing("System not found."))?;
        let mut fields = api::select(
            def,
            &[
                "id",
                "name",
                "shortName",
                "glyph",
                "partyLabel",
                "npcStatblock",
            ],
        );
        fields["optionalRules"] = rules;
        room["access"] = json!(if admin { "admin" } else { "gm" });
        let sections = sections::read(db, id, def, &room)?;
        let payload = devils_contracts::RoomConfigPayload {
            room: serde_json::from_value(room)?,
            system: serde_json::from_value(fields)?,
            sections: serde_json::from_value(Value::Array(sections))?,
            calendar,
        };
        return Ok(Output::ok(json!(payload)));
    }
    let mut extras = json!({"hasSupplements":false});
    if let Some(def) = definition {
        if let Some(presentation) = def["dice3d"].get("presentation") {
            room["dice3dPresentation"] = presentation.clone();
        }
        if def["composition"].is_object() {
            extras = composition::extras(db, def, id, gm)?;
        } else if let Some(free) = def["dice"].get("freeRoll") {
            extras["freeRoll"] = free.clone();
        } else {
            extras["freeRoll"] = json!({});
        }
    }
    room["role"] = json!(role);
    room["calendar"] = calendar.view(gm);
    if gm {
        room["affectedCharacterCount"] = json!(roster::impact(db, id)?);
    }
    let mut members = roster::members(g.engine, g.registry, id, false)?;
    if g.preview.is_some() {
        let online = g.engine.online.borrow();
        let users = online.get(&id);
        let mut present = Vec::new();
        for m in members
            .as_array_mut()
            .unwrap()
            .iter()
            .filter(|v| v["role"] == "player")
        {
            let mut item = m.clone();
            item.as_object_mut().unwrap().remove("isAdmin");
            item["online"] =
                json!(users.is_some_and(|u| u.iter().any(|user| item["accountId"] == *user)));
            present.push(item);
        }
        extras["presence"] = Value::Array(present);
    }
    extras["room"] = room;
    extras["members"] = members;
    extras["optionalRules"] = rules;
    Ok(Output::ok(extras))
}
pub(super) fn check_theme(db: &Connection, theme: &Value, dice: bool) -> Result<()> {
    let table = if dice { "dice_themes" } else { "themes" };
    if let Some(name) = theme.as_str()
        && db.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id=?)"),
            [name],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Ok(());
    }
    Err(bad(if dice {
        "Unknown dice theme."
    } else {
        "Unknown room theme."
    }))
}
fn create(g: &mut Game) -> Result<Output> {
    Ok(Output::json(
        201,
        json!({"room":create_for(g,g.user.id,true)?}),
    ))
}
pub(super) fn create_for(g: &mut Game, gm: i64, allow_configuration: bool) -> Result<Value> {
    if g.user.role == devils_contracts::AccountRole::Player {
        return Err(reject(403, "A GM or admin account is required."));
    }
    let data = g.r.body();
    let name = api::bounded(&data["name"], 2, 80)?;
    let system = data["system"].as_str().ok_or_else(|| bad("Required"))?;
    let def = g
        .registry
        .systems(&g.r)?
        .iter()
        .find(|s| s.id == system)
        .ok_or_else(|| bad(format!("No such system: {system}.")))?;
    let title = def.definition["name"].as_str().context("No system title")?;
    let theme = data.get("theme").unwrap_or(&def.definition["defaultTheme"]);
    if data.get("theme").is_some() {
        check_theme(g.r.db, theme, false)?;
    }
    if def.retired {
        return Err(reject(
            409,
            format!("{title} is retired and cannot take new rooms."),
        ));
    }
    let preference = data
        .get("characterWizardOnEntry")
        .map(|v| v.as_bool().ok_or_else(|| bad("Expected a boolean.")))
        .transpose()?;
    let wizard = character_wizard(&def.definition, preference);
    if preference.is_some() && wizard.is_none() {
        return Err(bad("This system has no character wizard."));
    }
    let input = if allow_configuration {
        data.get("configuration")
    } else {
        None
    };
    let config = composition::initial(&def.definition, input)?;
    let (room, slug) = insert(
        g.r.db,
        name,
        system,
        theme.as_str().context("Missing theme")?,
        gm,
        &config,
        preference,
    )?;
    let mut result = json!({
        "id":room,"name":name,"slug":slug,"system":system,"systemName":title,"theme":theme,"role":"gm","archived":false,
        "calendarEnabled":false,"mapNotationEnabled":false,"musicEnabled":false,"showOtherRoomCharacters":false,"wikiEnabled":true,
        "dice3dEnabled":true,"dice3dTheme":"room","rules":effective(g.r.db,room,&def.rules)?
    });
    if let Some(value) = wizard {
        result["characterWizardOnEntry"] = json!(value);
    }
    Ok(result)
}
pub(super) fn insert(
    db: &Connection,
    name: &str,
    system: &str,
    theme: &str,
    gm: i64,
    config: &Value,
    wizard: Option<bool>,
) -> Result<(i64, String)> {
    let tx = Transaction::new_unchecked(db, Immediate)?;
    let inserted = insert_in_transaction(&tx, name, system, theme, gm, config, wizard)?;
    tx.commit()?;
    Ok(inserted)
}
pub(super) fn insert_in_transaction(
    tx: &Connection,
    name: &str,
    system: &str,
    theme: &str,
    gm: i64,
    config: &Value,
    wizard: Option<bool>,
) -> Result<(i64, String)> {
    let slug = crate::migrations::available_slug(tx, name)?;
    tx.execute(
        "INSERT INTO rooms(name,slug,system,theme,created_by,dice_3d_enabled,character_wizard_on_entry) VALUES(?,?,?,?,?,1,?)",
        params![name, slug, system, theme, gm,wizard],
    )?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'gm')",
        [id, gm],
    )?;
    tx.execute("INSERT INTO room_state(room_id) VALUES(?)", [id])?;
    if !config.is_null() {
        tx.execute(
            "INSERT INTO room_system_configuration(room_id,configuration_json) VALUES(?,?)",
            params![id, config.to_string()],
        )?;
    }
    Ok((id, slug))
}

fn patch(g: &mut Game) -> Result<Output> {
    let id = g.room();
    if !g.can_configure(id)? && g.role(id)?.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can change room settings."));
    }
    let data = g.r.body();
    if !FLAGS
        .iter()
        .chain(["theme", "dice3dTheme", "rules", "characterWizardOnEntry"].iter())
        .any(|k| data.get(*k).is_some())
    {
        return Err(bad("Invalid input"));
    }
    for &field in FLAGS {
        if data.get(field).is_some_and(|v| !v.is_boolean()) {
            return Err(bad("Expected a boolean."));
        }
    }
    if let Some(theme) = data.get("theme") {
        check_theme(g.r.db, theme, false)?;
    }
    if let Some(theme) = data.get("dice3dTheme") {
        check_theme(g.r.db, theme, true)?;
    }
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let (system,calendar,map,music):(String,bool,bool,bool)=tx.query_row(
        "SELECT system,calendar_enabled,map_notation_enabled,music_enabled FROM rooms WHERE id=?",[id],
        |r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional()?.ok_or_else(missing_room)?;
    if let Some(value) = data.get("expectedCharacterCount") {
        let expected = api::integer(value, 0, i64::MAX)?;
        if data["archived"] == true && expected != roster::impact(&tx, id)? {
            return Err(reject(
                409,
                "The character count changed. Reopen Room settings to review it.",
            ));
        }
    }
    if let Some(value) = data.get("characterWizardOnEntry") {
        if !value.is_null() {
            if !value.is_boolean() {
                return Err(bad("Expected a boolean."));
            }
            if g.registry
                .systems(&g.r)?
                .iter()
                .find(|s| s.id == system)
                .and_then(|s| character_wizard(&s.definition, None))
                .is_none()
            {
                return Err(bad("This system has no character wizard."));
            }
        }
        tx.execute(
            "UPDATE rooms SET character_wizard_on_entry=? WHERE id=?",
            params![value.as_bool(), id],
        )?;
    }
    if let Some(changes) = data.get("rules") {
        let def = g
            .registry
            .systems(&g.r)?
            .iter()
            .find(|s| s.id == system)
            .ok_or_else(|| missing("System not found."))?;
        set_rules(&tx, id, def, changes)?;
    }
    for (key, col) in SETTINGS {
        if let Some(value) = data[key].as_bool() {
            tx.execute(
                &format!("UPDATE rooms SET {col}=? WHERE id=?"),
                params![value, id],
            )?;
        }
    }
    for (key, col) in [("theme", "theme"), ("dice3dTheme", "dice_3d_theme")] {
        if let Some(value) = data[key].as_str() {
            tx.execute(
                &format!("UPDATE rooms SET {col}=? WHERE id=?"),
                params![value, id],
            )?;
        }
    }
    let mut messages = Vec::new();
    let claims = [
        data["calendarEnabled"] == true && !calendar,
        data["mapNotationEnabled"] == true && !map,
    ];
    if claims.iter().any(|v| *v) {
        let eggs: [[String; 2]; 2] =
            serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/ROOM_MESSAGES")))?;
        for (i, claim) in claims.into_iter().enumerate() {
            if claim
                && tx.execute(
                    "INSERT OR IGNORE INTO room_easter_eggs(room_id,egg_id) VALUES(?,?)",
                    params![id, eggs[i][0]],
                )? > 0
            {
                messages.push(calendar::message(g, id, &eggs[i][1])?);
            }
        }
    }
    let pause = (data["musicEnabled"] == false && music)
        .then(|| audio::pause(g, id))
        .transpose()?;
    tx.commit()?;
    if let Some(event) = pause {
        g.engine.audio.cancel(id);
        g.send("room", id, event);
    }
    if data.get("archived").is_some() {
        roster::rosters(g, &system)?;
    }
    if data.get("showOtherRoomCharacters").is_some() {
        g.send("room", id, json!(ServerEvent::CharactersUpdated));
        roster::refresh(g, id, false)?;
    }
    g.send("room", id, json!(ServerEvent::RoomUpdated));
    for message in messages {
        g.send("room", id, chat_frame(&message));
    }
    Ok(Output::empty(204))
}
fn set_rules(db: &Connection, room: i64, def: &System, changes: &Value) -> Result<()> {
    let name = def.definition["name"]
        .as_str()
        .context("Missing system name")?;
    for (id, flag) in changes
        .as_object()
        .ok_or_else(|| bad("Expected a set of rules."))?
    {
        let enabled = flag.as_bool().ok_or_else(|| bad("Expected a boolean."))?;
        let rule = def
            .rules
            .iter()
            .find(|r| r.id == *id)
            .ok_or_else(|| bad(format!("{name} has no optional rule called {id}.")))?;
        if rule.required.unwrap_or(false) {
            return Err(bad(format!("{} is required by {name}.", rule.label)));
        }
        db.execute("INSERT INTO room_system_rules(room_id,rule_id,enabled) VALUES(?,?,?)
            ON CONFLICT(room_id,rule_id) DO UPDATE SET enabled=excluded.enabled,updated_at=CURRENT_TIMESTAMP",params![room,id,enabled])?;
    }
    Ok(())
}
pub(super) fn delete(g: &Game) -> Result<Output> {
    if g.user.role != devils_contracts::AccountRole::Admin {
        return Err(reject(403, "Server admin access required."));
    }
    let id = g.room();
    let system = crate::uploads::edit(&g.r, |batch| {
        let tx = g.db;
        if g.role(id)?.as_deref() == Some("player") {
            return Err(reject(403, "Players cannot delete their room."));
        }
        if let Some(count) = g.body().get("expectedCharacterCount")
            && *count != roster::impact(tx, id)?
        {
            return Err(reject(
                409,
                "The character count changed. Refresh the room before deleting it.",
            ));
        }
        let system = tx
            .query_row("SELECT system FROM rooms WHERE id=?", [id], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
            .ok_or_else(missing_room)?;
        let mut files=tx.prepare_cached("SELECT stored_name FROM media WHERE room_id=?1
        UNION ALL SELECT portrait_stored_name FROM group_hirelings WHERE room_id=?1 AND portrait_stored_name IS NOT NULL
        UNION ALL SELECT portrait_stored_name FROM group_assets WHERE room_id=?1 AND portrait_stored_name IS NOT NULL")?
        .query_map([id],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let characters = tx
            .prepare_cached(&format!(
                "WITH links AS ({}) {}",
                roster::LINKS,
                roster::AFFECTED
            ))?
            .query_map([id], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        if !characters.is_empty() {
            for (character, portrait) in characters {
                links::detach(tx, character)?;
                tx.execute(
                    "UPDATE memberships SET active_character_id=NULL WHERE active_character_id=?",
                    [character],
                )?;
                tx.execute("DELETE FROM characters WHERE id=?", [character])?;
                if let Some(file) = portrait {
                    files.push(file);
                }
            }
        }
        tx.execute(&format!("WITH links AS MATERIALIZED ({}) UPDATE characters AS c SET origin_room_id=(
        SELECT link.room_id FROM links link JOIN rooms r ON r.id=link.room_id WHERE link.character_id=c.id AND r.id<>?1
        ORDER BY r.archived,r.id LIMIT 1) WHERE COALESCE(c.pool_room_id,c.origin_room_id)=?1",roster::LINKS),[id])?;
        tx.execute("DELETE FROM rooms WHERE id=?", [id])?;
        for name in files {
            batch.remove(&name)?
        }
        Ok(system)
    })?;
    g.engine.audio.cancel(id);
    roster::rosters(g, &system)?;
    roster::refresh(g, id, true)?;
    Ok(Output::empty(204))
}
