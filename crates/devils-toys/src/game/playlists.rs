use super::*;
use rusqlite::{Transaction, TransactionBehavior::Immediate};

pub(super) fn list(db: &Connection, room: i64) -> Result<Vec<devils_contracts::RoomPlaylist>> {
    let mut entries = db.prepare_cached(
        "SELECT id,name,sort_order FROM room_playlists WHERE room_id=? ORDER BY sort_order,id",
    )?;
    let mut statement=db.prepare_cached("SELECT media_id FROM room_playlist_tracks WHERE playlist_id=? ORDER BY sort_order,media_id")?;
    let items = entries
        .query_map([room], |row| {
            let id: i64 = row.get(0)?;
            let track_ids = statement
                .query_map([id], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(devils_contracts::RoomPlaylist {
                id,
                name: row.get(1)?,
                sort_order: row.get(2)?,
                track_ids,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(items)
}
pub(super) fn handle(g: &Game) -> Result<Output> {
    rooms::may_configure(g)?;
    let room = g.room();
    if !g.can_configure(room)? {
        return Err(missing("Room not found."));
    }
    if g.method() == "GET" {
        return Ok(Output::ok(json!({"playlists":list(g.db,room)?})));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let body = g.body();
    let (id, status) = if g.method() == "POST" {
        let name =
            api::bounded(&body["name"], 1, 80).map_err(|_| bad("Give the playlist a name."))?;
        tx.execute("INSERT INTO room_playlists(room_id,name,sort_order) SELECT ?1,?2,COALESCE(MAX(sort_order),-1)+1 FROM room_playlists WHERE room_id=?1",params![room,name])?;
        (tx.last_insert_rowid(), 201)
    } else {
        let id = g.id("playlistId");
        if !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM room_playlists WHERE id=? AND room_id=?)",
            [id, room],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(missing("Playlist not found."));
        }
        if g.method() == "DELETE" {
            tx.execute("DELETE FROM room_playlists WHERE id=?", [id])?;
            (id, 204)
        } else {
            let invalid = || bad("Invalid playlist.");
            if !body.is_object() {
                return Err(invalid());
            }
            if let Some(v) = body.get("name") {
                let name = api::bounded(v, 1, 80).map_err(|_| invalid())?;
                tx.execute(
                    "UPDATE room_playlists SET name=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                    params![name, id],
                )?;
            }
            if let Some(v) = body.get("trackIds") {
                let ids = v
                    .as_array()
                    .filter(|a| a.len() <= 500)
                    .ok_or_else(invalid)?;
                tx.execute("DELETE FROM room_playlist_tracks WHERE playlist_id=?", [id])?;
                let mut owns = tx.prepare_cached(
                    "SELECT EXISTS(SELECT 1 FROM media WHERE room_id=? AND id=? AND kind='audio')",
                )?;
                let mut insert=tx.prepare_cached("INSERT OR IGNORE INTO room_playlist_tracks(playlist_id,media_id,sort_order) VALUES(?,?,?)")?;
                let tracks = ids
                    .iter()
                    .map(|value| value.as_i64().filter(|id| *id > 0).ok_or_else(invalid))
                    .collect::<Result<Vec<_>>>()?;
                for (order, track) in tracks.into_iter().enumerate() {
                    if !owns.query_row([room, track], |r| r.get::<_, bool>(0))? {
                        return Err(reject(409, "Choose tracks from this room's audio library."));
                    }
                    insert.execute(params![id, track, order as i64])?;
                }
            }
            (id, 200)
        }
    };
    let output = if status == 204 {
        Output::empty(204)
    } else {
        let item = list(&tx, room)?
            .into_iter()
            .find(|v| v.id == id)
            .context("Missing playlist")?;
        Output::json(status, json!({"playlist":item}))
    };
    tx.commit()?;
    g.send("room", room, json!(ServerEvent::AudioUpdated));
    Ok(output)
}

pub(super) fn tags(g: &Game) -> Result<Output> {
    let room = g.room();
    if g.access(room)?.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can manage media."));
    }
    let invalid = || bad("Invalid track details.");
    let mut columns = vec![];
    let mut values = vec![];
    for field in ["artist", "title", "album", "trackNo"] {
        if let Some(value) = g.body().get(field) {
            columns.push(if field == "trackNo" {
                "track_no = ?".into()
            } else {
                format!("{field} = ?")
            });
            values.push(if value.is_null() || field == "trackNo" && value == 0 {
                rusqlite::types::Value::Null
            } else if field == "trackNo" {
                api::integer(value, 0, 9999).map_err(|_| invalid())?.into()
            } else {
                let s = api::bounded(value, 0, 200).map_err(|_| invalid())?;
                if s.is_empty() {
                    rusqlite::types::Value::Null
                } else {
                    s.to_owned().into()
                }
            });
        }
    }
    if columns.is_empty() {
        return Err(invalid());
    }
    values.push(g.id("mediaId").into());
    values.push(room.into());
    let sql = format!(
        "UPDATE media SET {},metadata_loaded=1 WHERE id=? AND room_id=? AND kind='audio'",
        columns.join(", ")
    );
    if g.db.execute(&sql, rusqlite::params_from_iter(values))? == 0 {
        return Err(missing("Track not found."));
    }
    g.send("room", room, json!(ServerEvent::AudioUpdated));
    Ok(Output::ok(json!({"updated":true})))
}
