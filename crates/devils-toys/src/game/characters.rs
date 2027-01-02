//! One scope for all character references (tags, portraits, Wiki, sheets).
//! Legacy characters can have several homes. Visiting characters require a
//! non-archived home. A seat never confers write access for another player.
use super::*;
mod actions;
mod builder;
mod context;
mod funnel;
mod ownership;
pub(super) mod read;
pub(super) mod reservations;
pub(crate) use reservations::check_reservation_upgrade;
mod save;
pub(super) use context::World;
/// A visiting character is visible to its host but can only be reassigned,
/// returned to a pool or deleted by the room responsible for the sheet.
pub(super) const HOME_ROOM: &str = "COALESCE(c.pool_room_id,c.origin_room_id,
    (SELECT MIN(room_id) FROM legacy_character_rooms WHERE character_id=c.id))";
pub(super) use save::{clear_incompatible, update};

fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn assign(dest: &mut Value, from: &Value) -> Result<()> {
    if let Some(o) = from.as_object() {
        dest.as_object_mut()
            .context("Expected a sheet object")?
            .extend(o.clone())
    }
    Ok(())
}
fn invalid(e: anyhow::Error) -> anyhow::Error {
    bad(e.to_string())
}
pub(super) fn supports(data: &Value) -> bool {
    let path = data["resource"].as_str().unwrap_or_default();

    matches!(
        path,
        "/api/rooms/:roomId/characters/:characterId/creation"
            | "/api/rooms/:roomId/characters/:characterId/creation/roll"
            | "/api/rooms/:roomId/characters/:characterId/creation/finish"
            | "/api/rooms/:roomId/characters"
            | "/api/rooms/:roomId/characters/:characterId/fields"
            | "/api/rooms/:roomId/characters/:characterId/claim"
            | "/api/rooms/:roomId/characters/:characterId/unassign"
            | "/api/rooms/:roomId/characters/:characterId/linked-character"
            | "/api/rooms/:roomId/characters/:characterId"
            | "/api/rooms/:roomId/instafunnel"
            | "/api/rooms/:roomId/characters/:characterId/finish-build"
            | "/api/rooms/:roomId/characters/:characterId/shop"
            | "/api/rooms/:roomId/characters/:characterId/possessions"
            | "/api/rooms/:roomId/characters/:characterId/spend"
            | "/api/rooms/:roomId/characters/:characterId/recovery"
            | "/api/rooms/:roomId/characters/:characterId/entry-marks"
    ) || path == "/api/rooms/:roomId/characters/:characterId/advancement"
        && data["body"].get("section").is_some()
        || path == "/api/rooms/:roomId/manual-build-preview"
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    if g.resource().ends_with("/creation") && g.method() == "DELETE" {
        return ownership::discard(g);
    }
    if g.resource().contains("/creation") {
        return builder::handle(g);
    }
    if g.resource().ends_with("/fields") {
        return save::fields(g);
    }
    if g.method() == "PATCH" {
        return save::patch(g);
    }
    let role = g.role(g.room())?;
    let action = g.r.data["resource"]
        .as_str()
        .unwrap_or_default()
        .rsplit('/')
        .next()
        .unwrap_or_default();
    if action == "unassign" && role.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can unassign characters."));
    }
    if role.is_none() && matches!(action, "finish-build" | "shop" | "possessions") {
        return Err(missing("Character builder unavailable."));
    }
    let role = role.ok_or_else(|| {
        missing(
            if matches!(
                action,
                "characters" | "claim" | "instafunnel" | "manual-build-preview"
            ) {
                "Room not found."
            } else {
                "Character not found."
            },
        )
    })?;
    let world = World::new(g)?;
    match action {
        "instafunnel" => funnel::insta(g, &world, &role),
        "manual-build-preview" => funnel::preview(g, &world, &role),
        "characters" if g.method() == "GET" => read::roster(g, &world, &role),
        "characters" => ownership::create(g, &world, &role),
        "claim" | "unassign" => ownership::transfer(g, &world, &role, action == "claim"),
        "linked-character" => ownership::attach(g, &world, &role),
        ":characterId" => ownership::delete(g, &role),
        _ => actions::handle(g, &world, &role, action),
    }
}

pub(super) fn visible(g: &Game, room: i64, id: i64, role: &str, edit: bool) -> Result<bool> {
    // Wiki reads admit configuration access for an unseated GM.
    // Editing a character always requires a seat.
    if edit && role == "gm" && g.role(room)?.as_deref() != Some("gm") {
        return Ok(false);
    }
    let found: bool = g.db.prepare_cached(&format!("WITH links AS ({}), scope AS (
       SELECT c.id, c.owner_account_id AS owner, c.pool_room_id AS pool,
         COALESCE(c.pool_room_id,c.origin_room_id)=r.id OR
          (c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND
           EXISTS(SELECT 1 FROM links WHERE character_id=c.id AND room_id=r.id)) AS local,
         EXISTS(SELECT 1 FROM memberships m WHERE m.room_id=r.id AND m.active_character_id=c.id) AS seated,
         EXISTS(SELECT 1 FROM memberships m WHERE m.room_id=r.id AND m.account_id=c.owner_account_id) AS member,
         r.show_other_room_characters AND EXISTS(
            SELECT 1 FROM links l JOIN rooms home ON home.id=l.room_id WHERE l.character_id=c.id AND home.archived=0
         ) AS visiting
       FROM characters c JOIN rooms r ON r.id=?1 AND c.system=r.system WHERE c.id=?2
    ) SELECT EXISTS(SELECT 1 FROM scope WHERE (local OR visiting) AND
      CASE WHEN ?4 THEN (local OR owner=?3 OR seated) AND (pool=?1 OR member)
           ELSE owner=?3 OR (NOT ?5 AND ((owner IS NULL AND pool=?1) OR seated)) END)", roster::LINKS))?
      .query_row(params![room,id,g.user.id,role=="gm",edit], |r|r.get(0))?;
    if !found {
        return Ok(false);
    }
    Ok(admitted(g.db, g.registry, room, &[id])?.contains(&id))
}

pub(super) fn row(g: &Game, id: i64) -> Result<Value> {
    api::rows(g.db,"SELECT c.*,a.username AS owner_username FROM characters c LEFT JOIN accounts a ON a.id=c.owner_account_id WHERE c.id=?",[id])?.pop().ok_or_else(||missing("Character not found."))
}
pub(super) use read::describe as public;
pub(super) fn changed(g: &Game, row: &Value) -> Result<()> {
    let mut q=g.db.prepare_cached("SELECT room_id FROM memberships m JOIN rooms r ON r.id=m.room_id WHERE account_id=? AND r.system=? UNION SELECT ?3 WHERE ?3 IS NOT NULL")?;
    let targets = q.query_map(
        params![
            row["owner_account_id"].as_i64(),
            row["system"].as_str(),
            row["pool_room_id"].as_i64()
        ],
        |r| r.get(0),
    )?;
    for id in targets {
        let room = id?;
        g.send("room", room, json!(ServerEvent::CharactersUpdated));
        roster::refresh(g, room, false)?;
    }
    Ok(())
}

/// Evaluate room scope and the linked avatar's current rule dependencies.
/// The query mirrors the legacy roomCharacterScope, including characters
/// with no single home. Never reveal the name of an inadmissible character.
pub(super) fn admitted(
    db: &Connection,
    registry: &Registry,
    room: i64,
    ids: &[i64],
) -> Result<std::collections::HashSet<i64>> {
    let mut admitted = std::collections::HashSet::new();
    if ids.is_empty() {
        return Ok(admitted);
    }
    let candidates=api::rows(db,&format!("WITH links AS ({}) SELECT c.id,c.sheet_json,c.rule_context_json,c.creation_json
 FROM characters c JOIN rooms r ON c.system=r.system
 WHERE r.id=? AND c.id IN (SELECT value FROM json_each(?)) AND (
 COALESCE(c.pool_room_id,c.origin_room_id)=r.id
 OR (c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND EXISTS(SELECT 1 FROM links WHERE character_id=c.id AND room_id=r.id))
 OR (r.show_other_room_characters AND EXISTS(SELECT 1 FROM links l JOIN rooms home ON home.id=l.room_id WHERE l.character_id=c.id AND home.archived=0)))",roster::LINKS),params![room,serde_json::to_string(ids)?])?;
    if candidates.is_empty() {
        return Ok(admitted);
    }
    let Ok(world) = World::for_room(db, registry, room) else {
        return Ok(admitted);
    };
    for row in candidates {
        let id = row["id"].as_i64().context("Missing character ID")?;
        let link = links::read(db, id)?.unwrap_or_default();
        if world.admission(&row, &link).is_none() {
            admitted.insert(id);
        }
    }
    Ok(admitted)
}
