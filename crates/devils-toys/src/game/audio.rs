//! Track storage, lazy metadata, and synchronized playback for browsers and CLI.
mod timer;
use super::*;
use crate::{id3, uploads};
use devils_contracts::{AudioPlaybackState, AudioRepeatMode};
use std::{fs::File, io::Read, path::Path};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
pub(crate) use timer::Timers;

fn playback(db: &Connection, room: i64) -> Result<AudioPlaybackState> {
    let raw = db
        .query_row(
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
        .and_then(AudioRepeatMode::parse)
        .unwrap_or(AudioRepeatMode::Off);
    Ok(AudioPlaybackState {
        server_managed: Some(state["serverManaged"] == true),
        track_id: state["trackId"].as_i64(),
        playing,
        position: (state["position"].as_f64().unwrap_or_default() + delta).max(0.),
        repeat,
        shuffle: state["shuffle"] == true,
        playlist_id: state["playlistId"].as_i64(),
        updated_at: now,
    })
}
fn save(db: &Connection, room: i64, state: &mut AudioPlaybackState) -> Result<()> {
    state.updated_at = api::iso_now()?;
    db.execute("INSERT INTO room_state(room_id,audio_json,updated_at) VALUES(?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(room_id) DO UPDATE SET audio_json=excluded.audio_json,updated_at=CURRENT_TIMESTAMP",params![room,serde_json::to_string(state)?])?;
    Ok(())
}
pub(super) fn pause(g: &Game, room: i64) -> Result<Value> {
    let mut state = playback(g.db, room)?;
    state.playing = false;
    save(g.db, room, &mut state)?;
    Ok(json!(ServerEvent::AudioPlayback { playback: state }))
}
fn reset(state: &mut AudioPlaybackState) {
    state.track_id = None;
    state.playing = false;
    state.position = 0.;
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
            .is_some_and(|v| v.as_str().and_then(AudioRepeatMode::parse).is_none())
        || b.get("shuffle").is_some_and(|v| !v.is_boolean())
    {
        return Err(invalid());
    }
    let mut state = playback(g.db, room)?;
    if let Some(id) = b["trackId"].as_i64() {
        if !g.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM media WHERE id=? AND room_id=? AND kind='audio')",
            [id, room],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(missing("Track not found."));
        }
        state.track_id = Some(id);
        state.playing = b["playing"] == true;
        state.position = b["position"].as_f64().ok_or_else(invalid)?;
    } else {
        reset(&mut state)
    }
    if let Some(v) = b.get("repeat") {
        state.repeat = v
            .as_str()
            .and_then(AudioRepeatMode::parse)
            .ok_or_else(invalid)?;
    }
    if let Some(v) = b.get("shuffle") {
        state.shuffle = v.as_bool().ok_or_else(invalid)?;
    }
    if let Some(v) = b.get("playlistId") {
        state.playlist_id = v.as_i64();
    }
    state.server_managed = Some(g.data.get("cliGrant").is_some());
    save(g.db, room, &mut state)?;
    g.engine.audio.schedule(g.engine, room, &state)?;
    let response = Output::ok(json!({"playback":state}));
    g.send(
        "room",
        room,
        json!(ServerEvent::AudioPlayback { playback: state }),
    );
    Ok(response)
}

fn tracks(g: &Game, room: i64, track: Option<i64>) -> Result<Vec<devils_contracts::MediaAsset>> {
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
    Ok(serde_json::from_value(Value::Array(rows))?)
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
    g.send("room", room, json!(ServerEvent::AudioUpdated));
    Ok(Output::json(201, json!({"track":track})))
}
fn remove(g: &Game) -> Result<Output> {
    let room = g.room();
    let id = g.id("mediaId");
    let stopped = uploads::edit(&g.r, |files| {
        let name =
            g.db.query_row(
                "SELECT stored_name FROM media WHERE id=? AND room_id=? AND kind='audio'",
                [id, room],
                |r| r.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| missing("Track not found."))?;
        files.remove(&name)?;
        let mut state = playback(g.db, room)?;
        let stopped = state.track_id == Some(id);
        if stopped {
            reset(&mut state);
            state.server_managed = None;
            save(g.db, room, &mut state)?
        }
        g.db.execute("DELETE FROM media WHERE id=?", [id])?;
        Ok(stopped)
    })?;
    if stopped {
        g.engine.audio.cancel(room);
    }
    g.send("room", room, json!(ServerEvent::AudioUpdated));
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
            let mut state = playback(g.db, room)?;
            if state
                .track_id
                .is_some_and(|id| !tracks.iter().any(|t| t.id == id))
            {
                reset(&mut state)
            }
            let playlists = playlists::list(g.db, room)?;
            if state
                .playlist_id
                .is_some_and(|id| !playlists.iter().any(|p| p.id == id))
            {
                state.playlist_id = None
            }
            if state.server_managed == Some(true) && state.playing && !g.engine.audio.active(room) {
                g.engine.audio.schedule(g.engine, room, &state)?;
            }
            Ok(Output::ok(json!(devils_contracts::RoomAudioState {
                playback: state,
                tracks,
                playlists
            })))
        }
    }
}
