//! Room and account administration. An admin can configure an unseated room,
//! but listing its private characters requires explicitly opening that scope.
use super::*;
use crate::api::rows;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::collections::HashSet;

const ROOMS: &str = "SELECT r.id,r.name,r.system,r.theme,r.archived,m.role AS seat FROM rooms r
    LEFT JOIN memberships m ON m.room_id=r.id AND m.account_id=?1";
const OWNED: &str = "SELECT DISTINCT r.id,r.name,r.system FROM rooms r
    LEFT JOIN memberships m ON m.room_id=r.id AND m.account_id=?1 AND m.role='gm'
    WHERE r.created_by=?1 OR m.account_id IS NOT NULL ORDER BY r.name";
const PLAYER_NOT_FOUND: &str = "Player not found.";
fn number(record: &Value, key: &str) -> Result<i64> {
    record[key].as_i64().context("Missing numeric id")
}
fn require_manager(g: &Game) -> Result<()> {
    if g.user.role == devils_contracts::AccountRole::Player {
        return Err(reject(
            403,
            "Player and character management is reserved for admins and GMs.",
        ));
    }
    Ok(())
}
fn candidate(db: &Connection, id: i64) -> Result<()> {
    if !db.query_row(
        &format!("SELECT EXISTS({} AND a.id=?)", roster::SEATABLE),
        [id],
        |row| row.get::<_, bool>(0),
    )? {
        return Err(missing(PLAYER_NOT_FOUND));
    }
    Ok(())
}
fn room_record(db: &Connection, mut room: Value) -> Result<Value> {
    let id = number(&room, "id")?;
    let cast = rows(
        db,
        "SELECT a.id,a.username,m.role FROM memberships m JOIN accounts a ON a.id=m.account_id
        WHERE m.room_id=? ORDER BY a.username",
        [id],
    )?;
    let public = |m: &Value| api::select(m, &["id", "username"]);
    room.as_object_mut().context("Invalid room")?.remove("seat");
    api::booleans(&mut room, &["archived"]);
    room["affectedCharacterCount"] = json!(roster::impact(db, id)?);
    room["gm"] = cast
        .iter()
        .find(|m| m["role"] == "gm")
        .map(public)
        .unwrap_or_default();
    room["players"] = Value::Array(
        cast.iter()
            .filter(|m| m["role"] == "player")
            .map(public)
            .collect(),
    );
    Ok(room)
}
fn record(g: &Game, id: i64, status: u16) -> Result<Output> {
    let room = rows(
        g.db,
        "SELECT id,name,system,theme,archived FROM rooms WHERE id=?",
        [id],
    )?
    .pop()
    .ok_or_else(|| missing("Room not found."))?;
    Ok(Output::json(
        status,
        json!({"room":room_record(g.db,room)?}),
    ))
}
fn overview(g: &mut Game) -> Result<Output> {
    let db = g.r.db;
    let admin = g.user.is_admin;
    let all = rows(
        db,
        &format!("{ROOMS} ORDER BY r.archived,r.name"),
        [g.user.id],
    )?;
    let mut managed = Vec::new();
    let mut ids = HashSet::new();
    let mut character_rooms = Vec::new();
    let private = !admin || g.data["query"]["includePrivate"] == "true";
    for room in all {
        let id = number(&room, "id")?;
        let gm = room["seat"] == "gm"
            || (room["seat"] == "player" && g.role(id)?.as_deref() == Some("gm"));
        if !gm && (!admin || !room["seat"].is_null()) {
            continue;
        }
        if private || gm {
            character_rooms.push(id);
        }
        ids.insert(id);
        managed.push(room_record(db, room)?);
    }
    let candidates = rows(
        db,
        &format!(
            "SELECT id,username,account_role AS role FROM ({}) ORDER BY username",
            roster::SEATABLE
        ),
        [],
    )?;
    let gms = if admin {
        rows(
            db,
            "SELECT id,username,account_role AS role FROM accounts WHERE account_role<>'player' ORDER BY username",
            [],
        )?
    } else {
        vec![]
    };
    let mut players = Vec::new();
    for mut row in rows(
        db,
        "SELECT id,username,account_role AS role,created_at AS createdAt FROM accounts ORDER BY username",
        [],
    )? {
        let id = number(&row, "id")?;
        if !crate::identity::manageable(db, &g.user, id)? {
            continue;
        }
        let mut games = rows(
            db,
            "SELECT r.id,r.name,r.system FROM memberships m JOIN rooms r ON r.id=m.room_id
            WHERE m.account_id=? AND m.role='player' ORDER BY r.name",
            [id],
        )?;
        games.retain(|r| r["id"].as_i64().is_some_and(|id| ids.contains(&id)));
        row["rooms"] = Value::Array(games);
        row["ownedRooms"] = if admin {
            Value::Array(rows(db, OWNED, [id])?)
        } else {
            json!([])
        };
        players.push(row);
    }
    let mut characters = vec![];
    for row in rows(db, &format!("{} ORDER BY c.name", character_select()), [])? {
        if let Some(home) = row["roomId"].as_i64() {
            if !character_rooms.contains(&home) {
                continue;
            }
        } else if !admin && row["creator"] != g.user.id {
            continue;
        }
        characters.push(public_character(g, &row)?);
    }
    let systems = g
        .registry
        .systems(&g.r)?
        .iter()
        .map(|s| {
            let mut item = api::select(&s.definition, &["id", "name", "glyph"]);
            if let Some(value) = crate::registry::character_wizard(&s.definition, None) {
                item["defaultCharacterWizardOnEntry"] = json!(value);
            }
            item
        })
        .collect::<Vec<_>>();
    let mut overview = json!({"viewerRole":g.user.role,"viewerAccountId":g.user.id,"rooms":managed,
       "playerCandidates":candidates,"characterRoomIds":character_rooms,"gmCandidates":gms,"players":players,"characters":characters,"systems":systems});
    if admin {
        overview["build"] = json!({
            "version": env!("CARGO_PKG_VERSION"),
            "revision": env!("DEVILS_TOYS_BUILD_REVISION"),
        });
    }
    Ok(Output::ok(overview))
}
fn gm_seat(db: &Connection, id: i64) -> Result<()> {
    let (name, role): (String, String) = db
        .query_row(
            "SELECT username,account_role FROM accounts WHERE id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| missing("Account not found."))?;
    if role == "player" {
        return Err(reject(
            409,
            format!(
                "{name} is a player account. Make them a game master before giving them a room to run."
            ),
        ));
    }
    Ok(())
}
fn manage_room(g: &mut Game) -> Result<Output> {
    let id = g.room();
    let admin = g.user.role == devils_contracts::AccountRole::Admin;
    let data = g.r.body();
    if g.method() == "POST" {
        let gm = data
            .get("gmAccountId")
            .map(|v| api::integer(v, 1, i64::MAX))
            .transpose()?
            .unwrap_or(g.user.id);
        if gm != g.user.id && !admin {
            return Err(reject(
                403,
                "Only an admin can make a room for somebody else to run.",
            ));
        }
        gm_seat(g.db, gm)?;
        let created = rooms::create_for(g, gm, false)?;
        return record(g, number(&created, "id")?, 201);
    }
    if g.method() == "DELETE" && !admin {
        return Err(reject(
            403,
            "Only an admin can delete a room. Archive it instead.",
        ));
    }
    if !g.can_configure(id)? {
        return Err(missing("Room not found."));
    }
    if g.method() == "DELETE" {
        return rooms::delete(g);
    }
    if !admin {
        return Err(reject(
            403,
            "Only an admin can hand a room to a different GM.",
        ));
    }
    let gm = data["gmAccountId"]
        .as_i64()
        .filter(|n| *n > 0)
        .ok_or_else(|| bad("Choose the account that will run this room."))?;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    gm_seat(&tx, gm)?;
    let previous = tx
        .prepare_cached("SELECT account_id FROM memberships WHERE room_id=? AND role='gm'")?
        .query_map([id], |r| r.get::<_, i64>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if previous != [gm] {
        characters::reservations::admit(g, id, gm)?;
        tx.execute(
            "UPDATE memberships SET role='player' WHERE room_id=? AND role='gm' AND account_id<>?",
            [id, gm],
        )?;
        tx.execute(
            "INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'gm')
            ON CONFLICT(room_id,account_id) DO UPDATE SET role='gm',active_character_id=NULL",
            [id, gm],
        )?;
        tx.execute("UPDATE rooms SET created_by=? WHERE id=?", [gm, id])?;
    }
    tx.commit()?;
    roster::refresh(g, id, true)?;
    record(g, id, 200)
}
fn change_role(g: &Game) -> Result<Output> {
    if !g.user.is_admin {
        return Err(reject(403, "Only admins can change account roles."));
    }
    let account = g.id("playerId");
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if !crate::identity::manageable(&tx, &g.user, account)? {
        return Err(missing("Account not found."));
    }
    let data = g.body();
    let invalid = || bad("Choose a valid account role.");
    let role = data["role"]
        .as_str()
        .filter(|s| matches!(*s, "player" | "gm" | "admin"))
        .ok_or_else(invalid)?;
    if data
        .get("confirmRoomTransfer")
        .is_some_and(|v| !v.is_boolean())
    {
        return Err(invalid());
    }
    let rooms = rows(&tx, OWNED, [account])?;
    if role == "player" && !rooms.is_empty() && data["confirmRoomTransfer"] != true {
        let name = if rooms.len() == 1 { "room" } else { "rooms" };
        return Err(reject(
            409,
            format!(
                "Downgrading this account will transfer their {name} to you. Confirm the role change to continue."
            ),
        ));
    }
    tx.execute(
        "UPDATE accounts SET account_role=?,is_admin=? WHERE id=?",
        params![role, role == "admin", account],
    )?;
    if role != "admin" {
        tx.execute(
            "DELETE FROM room_admin_sessions WHERE account_id=?",
            [account],
        )?;
    }
    if role == "player" {
        for room in &rooms {
            let id = number(room, "id")?;
            characters::reservations::admit(g, id, g.user.id)?;
            tx.execute(
                "UPDATE memberships SET role='player' WHERE room_id=? AND account_id=?",
                [id, account],
            )?;
            tx.execute(
                "INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'gm')
                ON CONFLICT(room_id,account_id) DO UPDATE SET role='gm'",
                [id, g.user.id],
            )?;
            tx.execute("UPDATE rooms SET created_by=? WHERE id=?", [g.user.id, id])?;
        }
    }
    tx.commit()?;
    g.engine
        .events
        .borrow_mut()
        .push(json!({"target":"disconnect","accountId":account}));
    for room in rooms {
        roster::refresh(g, number(&room, "id")?, true)?;
    }
    Ok(Output::empty(204))
}
fn seat(g: &Game) -> Result<Output> {
    let (account, id) = (g.id("playerId"), g.room());
    candidate(g.db, account)?;
    if !g.can_configure(id)? {
        return Err(reject(403, "You cannot manage that room."));
    }
    if g.method() == "PUT" {
        let tx = Transaction::new_unchecked(g.db, Immediate)?;
        characters::reservations::admit(g, id, account)?;
        if g.db.execute("INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'player') ON CONFLICT DO NOTHING",[id,account])?==0{
            return Err(reject(409,"That account already has room access."));
        }
        tx.commit()?;
    } else if g.db.execute(
        "DELETE FROM memberships WHERE room_id=? AND account_id=? AND role='player'",
        [id, account],
    )? == 0
    {
        return Err(missing("Player does not have access to that room."));
    }
    roster::refresh(g, id, true)?;
    Ok(Output::empty(204))
}

fn character_select() -> String {
    format!("WITH links AS ({}) SELECT c.id,c.system,c.name,c.owner_account_id AS ownerAccountId,
       a.username AS ownerUsername,c.pool_room_id AS pool,c.portrait_stored_name AS portrait,c.created_by AS creator,
       c.sheet_json,c.rule_context_json,r.id AS roomId,r.name AS roomName,c.updated_at AS updatedAt,
       NOT EXISTS(SELECT 1 FROM links l JOIN rooms active ON active.id=l.room_id WHERE l.character_id=c.id AND active.archived=0) AS archived
       FROM characters c LEFT JOIN accounts a ON a.id=c.owner_account_id LEFT JOIN rooms r ON r.id={}",roster::LINKS,characters::HOME_ROOM)
}
fn managed_character(g: &Game, id: i64) -> Result<Option<Value>> {
    let Some(row) = rows(g.db, &format!("{} WHERE c.id=?", character_select()), [id])?.pop() else {
        return Ok(None);
    };
    let allowed = if let Some(home) = row["roomId"].as_i64() {
        g.can_configure(home)?
    } else {
        g.user.is_admin || row["creator"] == g.user.id
    };
    Ok(allowed.then_some(row))
}
fn public_character(g: &mut Game, row: &Value) -> Result<Value> {
    let mut item = api::select(
        row,
        &[
            "id",
            "system",
            "name",
            "ownerAccountId",
            "ownerUsername",
            "roomId",
            "archived",
            "roomName",
            "updatedAt",
        ],
    );
    api::booleans(&mut item, &["archived"]);
    let sheet = serde_json::from_str(row["sheet_json"].as_str().unwrap_or_default())
        .unwrap_or_else(|_| json!({}));
    let rules = g
        .systems()?
        .iter()
        .find(|s| s.id == row["system"])
        .map(|s| &s.definition["warningRules"])
        .unwrap_or(&Value::Null);
    item["warnings"] = json!(devils_rules::warnings::for_system(
        rules,
        &sheet,
        row["system"].as_str()
    ));
    Ok(item)
}
fn announce(g: &Game, row: &Value) -> Result<()> {
    let mut targets = HashSet::new();
    if let Some(id) = row["pool"].as_i64() {
        targets.insert(id);
    }
    if let Some(owner) = row["ownerAccountId"].as_i64() {
        for id in g.db.prepare_cached("SELECT m.room_id FROM memberships m JOIN rooms r ON r.id=m.room_id WHERE m.account_id=? AND r.system=?")?
            .query_map(params![owner,row["system"].as_str()],|r|r.get(0))?{targets.insert(id?);}
    }
    for room in targets {
        g.send("room", room, json!(ServerEvent::CharactersUpdated));
    }
    Ok(())
}
fn assign(g: &Game, system: &str, owner: Option<i64>, room: i64) -> Result<bool> {
    if let Some(id) = owner {
        candidate(g.db, id)?;
    }
    if !g.can_configure(room)? {
        return Err(reject(403, "You cannot manage that room."));
    }
    let (target, archived): (String, bool) = g.db.query_row(
        "SELECT system,archived FROM rooms WHERE id=?",
        [room],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if target != system {
        return Err(reject(
            409,
            format!("This {system} character cannot be assigned to a {target} room."),
        ));
    }
    if let Some(id)=owner&& !g.db.query_row("SELECT EXISTS(SELECT 1 FROM memberships WHERE room_id=? AND account_id=? AND role='player')",
        [room,id],|r|r.get::<_,bool>(0))?{return Err(reject(409,"Give the player access to the room before assigning their character."));}
    Ok(archived)
}
fn owner(data: &Value, fallback: Option<i64>) -> Result<Option<i64>> {
    match data.get("ownerAccountId") {
        None => Ok(fallback),
        Some(Value::Null) => Ok(None),
        Some(v) => Ok(Some(api::integer(v, 1, i64::MAX)?)),
    }
}
const ASSIGNMENT: &str = "/api/rooms/:roomId/characters/:characterId/assignment";

fn characters(g: &mut Game) -> Result<Output> {
    let scope = (g.resource() == ASSIGNMENT).then(|| g.room());
    let in_scope = |row: &Value| scope.is_none_or(|id| row["roomId"] == id);
    let db = g.r.db;
    let body = g.r.body();
    if g.method() == "DELETE" {
        let id = g.id("characterId");
        let old = crate::uploads::edit(&g.r, |files| {
            let old = managed_character(g, id)?.ok_or_else(|| missing("Character not found."))?;
            db.execute(
                "UPDATE memberships SET active_character_id=NULL WHERE active_character_id=?",
                [id],
            )?;
            links::detach(db, id)?;
            db.execute("DELETE FROM characters WHERE id=?", [id])?;
            if let Some(file) = old["portrait"].as_str() {
                files.remove(file)?
            }
            Ok(old)
        })?;
        announce(g, &old)?;
        return Ok(Output::empty(204));
    }
    let tx = Transaction::new_unchecked(db, Immediate)?;
    let (id, status) = if g.method() == "POST" {
        let name = api::bounded(&body["name"], 1, 80)?;
        let system = body["system"].as_str().ok_or_else(|| bad("Required"))?;
        if !g.registry.systems(&g.r)?.iter().any(|s| s.id == system) {
            return Err(bad(format!("No such system: {system}.")));
        }
        let room = api::integer(&body["roomId"], 1, i64::MAX)?;
        let player = owner(body, None)?;
        if assign(g, system, player, room)? {
            return Err(reject(409, "Restore the room before creating a character."));
        }
        let world = characters::World::for_room(db, g.registry, room)?;
        let ctx = if let Some(input) = body.get("ruleContext") {
            let value = input::character_context(input.clone()).map_err(input::reject)?;
            if world.state.is_null() {
                return Err(bad("This system does not offer character rule contexts."));
            }
            value
        } else {
            world.fresh().map_err(input::reject)?
        };
        let rules = devils_rules::composition::character::resolve_sheet(
            &world.def,
            &world.state,
            &json!({}),
            &ctx,
        )
        .map_err(input::reject)?;
        if rules["missingModules"]
            .as_array()
            .is_some_and(|v| !v.is_empty())
        {
            return Err(reject(
                409,
                "Enable this character’s required rules in the target room first.",
            ));
        }
        let mut sheet = devils_rules::composition::sheets::defaults(&rules["sheetDefinition"]);
        characters::reservations::initial(g, &world, room, &mut sheet, &Value::Null)?;
        tx.execute("INSERT INTO characters(system,owner_account_id,pool_room_id,created_by,name,sheet_json,rule_context_json)
            VALUES(?,?,?,?,?,?,?)",params![system,player,room,g.user.id,name,sheet.to_string(),rules.get("context").map(Value::to_string)])?;
        let id = tx.last_insert_rowid();
        tx.commit()?;
        (id, 201)
    } else {
        let id = g.id("characterId");
        let old = managed_character(g, id)?
            .filter(in_scope)
            .ok_or_else(|| missing("Character not found."))?;
        if !["name", "ownerAccountId", "roomId"]
            .iter()
            .any(|key| body.get(*key).is_some())
        {
            return Err(bad("Invalid character."));
        }
        let player = owner(body, old["ownerAccountId"].as_i64())?;
        let name = body
            .get("name")
            .map(|v| api::bounded(v, 1, 80))
            .transpose()?;
        let room = body
            .get("roomId")
            .map(|v| api::integer(v, 1, i64::MAX))
            .transpose()?
            .or_else(|| old["roomId"].as_i64())
            .ok_or_else(|| bad("Choose a room for this character."))?;
        assign(
            g,
            old["system"].as_str().context("Missing system")?,
            player,
            room,
        )?;
        let ids = tx
            .query_row(
                "SELECT real_character_id,avatar_character_id FROM character_links
            WHERE real_character_id=?1 OR avatar_character_id=?1",
                [id],
                |r| Ok(vec![r.get::<_, i64>(0)?, r.get(1)?]),
            )
            .optional()?
            .unwrap_or_else(|| vec![id]);
        let world = characters::World::for_room(db, g.registry, room)?;
        for &linked in &ids {
            let row = managed_character(g, linked)?
                .filter(in_scope)
                .ok_or_else(|| reject(403, "You must be able to manage both linked sheets."))?;
            let link = links::read(db, linked)?.unwrap_or_default();
            if old["roomId"] != room || player != old["ownerAccountId"].as_i64() {
                characters::reservations::verify(
                    g,
                    &world,
                    room,
                    linked,
                    &world.sheet(g, &row, &link)?,
                )?;
            }
            if let Some(reason) = world.admission(&row, &link) {
                return Err(reject(409, reason));
            }
        }
        for linked in ids {
            if player != old["ownerAccountId"].as_i64() || old["roomId"] != room {
                tx.execute(
                    "UPDATE memberships SET active_character_id=NULL WHERE active_character_id=?",
                    [linked],
                )?;
            }
            tx.execute("UPDATE characters SET name=COALESCE(?,name),owner_account_id=?,
                pool_room_id=CASE WHEN ? THEN ? ELSE pool_room_id END,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                params![if linked==id{name}else{None},player,old["roomId"]!=room||player.is_none(),room,linked])?;
        }
        tx.commit()?;
        announce(g, &old)?;
        (id, 200)
    };
    let row = managed_character(g, id)?.context("Character unavailable after write")?;
    announce(g, &row)?;
    Ok(Output::json(
        status,
        json!({"character":public_character(g,&row)?}),
    ))
}
pub(super) fn supports(path: &str) -> bool {
    matches!(
        path,
        "/api/management"
            | "/api/management/rooms"
            | "/api/management/rooms/:roomId"
            | "/api/management/players/:playerId/role"
            | "/api/management/players/:playerId/rooms/:roomId"
            | "/api/management/characters"
            | "/api/management/characters/:characterId"
            | ASSIGNMENT
    )
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    if g.resource().ends_with("/role") {
        return change_role(g);
    }
    if g.resource() == ASSIGNMENT {
        if g.role(g.room())?.as_deref() != Some("gm") {
            return Err(reject(403, "Only the room GM can assign a character."));
        }
        if !g.body().as_object().is_some_and(|o| o.len() == 1)
            || !g.body()["ownerAccountId"].as_i64().is_some_and(|id| id > 0)
        {
            return Err(bad("Choose a player in this room."));
        }
    }
    require_manager(g)?;
    match g.resource() {
        "/api/management" => overview(g),
        "/api/management/rooms" | "/api/management/rooms/:roomId" => manage_room(g),
        "/api/management/players/:playerId/rooms/:roomId" => seat(g),
        _ => characters(g),
    }
}
