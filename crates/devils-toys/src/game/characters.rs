//! One scope for all character references (tags, portraits, Wiki, sheets).
//! Legacy characters can have several homes. Visiting characters require a
//! non-archived home. A seat never confers write access for another player.
use super::*;

pub(super) fn visible(g: &Game, room: i64, id: i64, role: &str, edit: bool) -> Result<bool> {
    if role == "gm" && g.role(room)?.as_deref() != Some("gm") {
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
