//! One scope for all character references (tags, portraits, Wiki, sheets).
//! Legacy characters can have several homes. Visiting characters require a
//! non-archived home. A seat never confers write access for another player.
use super::*;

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
    Ok(g.invoke("admittedIds", &json!({"room":room,"ids":[id]}))?[0] == id)
}

pub(super) fn row(g: &Game, id: i64) -> Result<Value> {
    api::rows(g.db,"SELECT c.*,a.username AS owner_username FROM characters c LEFT JOIN accounts a ON a.id=c.owner_account_id WHERE c.id=?",[id])?.pop().ok_or_else(||missing("Character not found."))
}
pub(super) fn public(g: &Game, row: &Value) -> Result<Value> {
    g.invoke("describeCharacter", &json!({"room":g.room(),"row":row}))
}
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
        g.send("room", room, json!({"type":"characters-updated"}));
        roster::refresh(g, room, false)?;
    }
    Ok(())
}
