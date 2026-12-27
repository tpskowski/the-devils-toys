//! Track storage, lazy metadata, and the server's clock for browser playback.
use super::*;
use crate::{id3, uploads};
use std::{fs::File, io::Read, path::Path};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

fn playback(g: &Game, room: i64) -> Result<Value> {
    let raw =
        g.db.query_row(
            "SELECT audio_json FROM room_state WHERE room_id=?",
            [room],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten();
    let state = raw
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or(Value::Null);
    let playing = state["playing"] == true;
    let now = api::iso_now()?;
    let delta = if playing {
        let now = OffsetDateTime::parse(&now, &Rfc3339)?;
        state["updatedAt"]
            .as_str()
            .and_then(|s| OffsetDateTime::parse(s, &Rfc3339).ok())
            .map_or(0., |then| (now - then).as_seconds_f64().max(0.))
    } else {
        0.
    };
    let repeat = state["repeat"]
        .as_str()
        .filter(|s| matches!(*s, "one" | "all"))
        .unwrap_or("off");
    Ok(
        json!({"trackId":state["trackId"].as_i64(),"playing":playing,
        "position":(state["position"].as_f64().unwrap_or_default()+delta).max(0.),
        "repeat":repeat,"shuffle":state["shuffle"]==true,"playlistId":state["playlistId"].as_i64(),"updatedAt":now}),
    )
}
fn save(g: &Game, room: i64, state: &mut Value) -> Result<()> {
    state["updatedAt"] = json!(api::iso_now()?);
    g.db.execute("INSERT INTO room_state(room_id,audio_json,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(room_id) DO UPDATE SET audio_json=excluded.audio_json,updated_at=CURRENT_TIMESTAMP",params![room,state.to_string()])?;
    Ok(())
}
pub(super) fn pause(g: &Game, room: i64) -> Result<Value> {
    let mut state = playback(g, room)?;
    state["playing"] = json!(false);
    save(g, room, &mut state)?;
    Ok(json!({"type":"audio-playback","playback":state}))
}
fn reset(state: &mut Value) {
    state["trackId"] = Value::Null;
    state["playing"] = json!(false);
    state["position"] = json!(0);
}
fn play(g: &Game) -> Result<Output> {
    let room = g.room();
    let b = g.body();
    let invalid = || bad("Choose a valid track and playback position.");
    if !b["playing"].is_boolean()
        || !b["position"]
            .as_f64()
            .is_some_and(|p| (0.0..=86400.).contains(&p))
        || b.get("trackId").is_none()
        || ["trackId", "playlistId"]
            .iter()
            .any(|&field| !b[field].is_null() && !b[field].as_i64().is_some_and(|i| i > 0))
        || b.get("repeat")
            .is_some_and(|v| !matches!(v.as_str(), Some("one" | "off" | "all")))
        || b.get("shuffle").is_some_and(|v| !v.is_boolean())
    {
        return Err(invalid());
    }
    let mut state = playback(g, room)?;
    if let Some(id) = b["trackId"].as_i64() {
        if !g.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM media WHERE id=? AND room_id=? AND kind='audio')",
            [id, room],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(missing("Track not found."));
        }
        for key in ["trackId", "playing", "position"] {
            state[key] = b[key].clone()
        }
    } else {
        reset(&mut state)
    }
    for key in ["repeat", "shuffle", "playlistId"] {
        if let Some(v) = b.get(key) {
            state[key] = v.clone()
        }
    }
    save(g, room, &mut state)?;
    g.send(
        "room",
        room,
        json!({"type":"audio-playback","playback":state}),
    );
    Ok(Output::ok(json!({"playback":state})))
}

fn tracks(g: &Game, room: i64, track: Option<i64>) -> Result<Vec<Value>> {
    let mut rows=api::rows(g.db,"SELECT id,room_id AS roomId,kind,filename,stored_name,artist,title,album,track_no AS trackNo,metadata_loaded,
        mime_type AS mimeType,size,created_at AS createdAt FROM media WHERE room_id=?1 AND kind='audio' AND (?2 IS NULL OR id=?2) ORDER BY id",params![room,track])?;
    for t in &mut rows {
        let id = t["id"].as_i64().context("Missing track ID")?;
        if t["metadata_loaded"] != 1 {
            let meta = t["stored_name"]
                .as_str()
                .and_then(|name| uploads::path(&g.config.paths, name).ok())
                .and_then(|file| id3::read(&file).ok())
                .unwrap_or_default();
            let meta = json!(meta);
            for k in ["artist", "title", "album", "trackNo"] {
                if t[k].is_null() {
                    t[k] = meta[k].clone()
                }
            }
            if g.preview.is_none() {
                g.db.execute("UPDATE media SET artist=?,title=?,album=?,track_no=?,metadata_loaded=1 WHERE id=? AND metadata_loaded=0",params![t["artist"].as_str(),t["title"].as_str(),t["album"].as_str(),t["trackNo"].as_i64(),id])?;
            }
        }
        let fields = t.as_object_mut().context("Invalid track")?;
        fields.remove("metadata_loaded");
        fields.remove("stored_name");
        t["visible"] = json!(true);
        t["url"] = json!(format!("/api/media/{id}/file"));
    }
    Ok(rows)
}
pub(super) fn mp3(path: &Path) -> bool {
    let mut head = [0u8; 3];
    File::open(path).and_then(|mut f| f.read(&mut head)).is_ok()
        && (&head == b"ID3" || head[0] == 255 && head[1] & 0xe0 == 0xe0)
}
fn upload(g: &Game) -> Result<Output> {
    let room = g.room();
    let info = &g.data["upload"];
    let file = g.upload("Choose an MP3 file.")?;
    if !matches!(info["mimetype"].as_str(), Some("audio/mpeg" | "audio/mp3")) {
        return Err(reject(415, "Only MP3 audio is supported."));
    }
    if !mp3(&file) {
        return Err(reject(415, "The file contents do not match MP3 audio."));
    }
    let size = info["size"].as_i64().context("Missing upload size")?;
    let name = api::clip(
        info["originalname"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("track.mp3"),
        200,
    );
    let t = json!(id3::read(&file).unwrap_or_default());
    let track = uploads::edit(&g.r, |files| {
        uploads::check(&g.r, size)?;
        let stored = files.add(&file, "mp3")?;
        g.db.execute("INSERT INTO media(room_id,uploaded_by,kind,filename,stored_name,artist,title,album,track_no,metadata_loaded,mime_type,size)
          VALUES(?,?,'audio',?,?,?,?,?,?,1,'audio/mpeg',?)",params![room,g.user.id,name,stored,t["artist"].as_str(),t["title"].as_str(),t["album"].as_str(),t["trackNo"].as_i64(),size])?;
        tracks(g, room, Some(g.db.last_insert_rowid()))?
            .pop()
            .context("Missing track")
    })?;
    g.send("room", room, json!({"type":"audio-updated"}));
    Ok(Output::json(201, json!({"track":track})))
}
fn remove(g: &Game) -> Result<Output> {
    let room = g.room();
    let id = g.id("mediaId");
    uploads::edit(&g.r, |files| {
        let name =
            g.db.query_row(
                "SELECT stored_name FROM media WHERE id=? AND room_id=? AND kind='audio'",
                [id, room],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| missing("Track not found."))?;
        files.remove(&name)?;
        let mut state = playback(g, room)?;
        if state["trackId"] == id {
            reset(&mut state);
            save(g, room, &mut state)?
        }
        g.db.execute("DELETE FROM media WHERE id=?", [id])?;
        Ok(())
    })?;
    g.send("room", room, json!({"type":"audio-updated"}));
    Ok(Output::empty(204))
}
pub(super) fn handle(g: &Game) -> Result<Output> {
    let room = g.room();
    if g.method() == "GET" {
        g.access_room()?;
    } else if g.access(room)?.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can manage shared audio."));
    }
    if !g
        .db
        .query_row("SELECT music_enabled FROM rooms WHERE id=?", [room], |r| {
            r.get::<_, bool>(0)
        })?
    {
        return Err(reject(409, "Music playback is not enabled for this room."));
    }
    match g.method() {
        "POST" => upload(g),
        "PATCH" => play(g),
        "DELETE" => remove(g),
        _ => {
            let tracks = tracks(g, room, None)?;
            let mut state = playback(g, room)?;
            if state["trackId"].is_number() && !tracks.iter().any(|t| t["id"] == state["trackId"]) {
                reset(&mut state)
            }
            let playlists = playlists::list(g.db, room)?;
            if state["playlistId"].is_number()
                && !playlists.iter().any(|p| p["id"] == state["playlistId"])
            {
                state["playlistId"] = Value::Null
            }
            Ok(Output::ok(
                json!({"playback":state,"tracks":tracks,"playlists":playlists}),
            ))
        }
    }
}
