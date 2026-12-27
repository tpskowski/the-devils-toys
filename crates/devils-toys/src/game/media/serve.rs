use super::*;
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};

pub(in crate::game) const ENCODE: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');
pub(in crate::game) fn version_check(g: &Game, stored: &str, msg: &str) -> Result<Option<Output>> {
    if let Some(query) = g.data["query"].get("v") {
        if query != &version(stored) {
            return Ok(Some(
                Output::json(404, json!({"error":msg})).header("cache-control", "no-store"),
            ));
        }
        if g.preview.is_some() {
            let path = g.data["url"].as_str().context("Missing URL")?;
            let target = path.splitn(6, '/').nth(5).ok_or_else(|| missing(msg))?;
            return Ok(Some(
                Output::empty(307).header("location", format!("/api/{target}")),
            ));
        }
    }
    Ok(None)
}
pub(in crate::game) fn image(g: &Game, output: Output) -> Output {
    output.header(
        "cache-control",
        if g.data["query"].get("v").is_some() {
            "private, max-age=31536000, immutable"
        } else {
            "private, no-cache"
        },
    )
}
pub(super) fn file(g: &Game) -> Result<Output> {
    let thumb = g.resource().ends_with("/thumbnail");
    let id = g.id("mediaId");
    let denied = || {
        missing(if thumb {
            "Thumbnail not found."
        } else {
            "Media not found."
        })
    };
    let row=api::rows(g.db,"SELECT m.room_id AS room,COALESCE(m.category,m.kind) AS kind,m.visible,m.stored_name,m.filename,m.mime_type,r.music_enabled FROM media m JOIN rooms r ON r.id=m.room_id WHERE m.id=?",[id])?.pop().ok_or_else(denied)?;
    let mime = row["mime_type"].as_str().ok_or_else(denied)?;
    let audio = row["kind"] == "audio";
    let raster = extension(mime).is_some();
    if thumb && !raster || audio && row["music_enabled"] != 1 {
        return Err(denied());
    }
    let role = g
        .access(row["room"].as_i64().ok_or_else(denied)?)?
        .ok_or_else(denied)?;
    if role != "gm" && !(audio || row["visible"] == 1) {
        return Err(denied());
    }
    let stored = row["stored_name"].as_str().ok_or_else(denied)?;
    let msg = if thumb {
        "Thumbnail not found."
    } else {
        "Media file not found."
    };
    if !uploads::path(&g.config.paths, stored).is_ok_and(|p| p.is_file()) {
        return Err(missing(msg));
    }
    let mut out = Output::empty(200).header("x-content-type-options", "nosniff");
    if raster {
        if let Some(redirect) = version_check(g, stored, msg)? {
            return Ok(redirect);
        }
        out = image(g, out);
    }
    if thumb {
        let key = format!("{id}-{}.webp", version(stored));
        if !g.config.paths.data(&format!("thumbnails/{key}"))?.is_file() {
            out.thumbnail = Some(thumbnails::Job {
                source: stored.into(),
                key: key.clone(),
            });
        }
        out.file = Some(format!("/data/thumbnails/{key}"));
        Ok(out.header("content-type", "image/webp"))
    } else {
        let name = utf8_percent_encode(row["filename"].as_str().unwrap_or("media"), ENCODE);
        out.file = Some(format!("/data/uploads/{stored}"));
        let kind = if mime == "text/markdown" {
            "text/markdown; charset=utf-8"
        } else {
            mime
        };
        Ok(out.header("content-type", kind).header(
            "content-disposition",
            format!("inline; filename*=UTF-8''{name}"),
        ))
    }
}

pub(super) fn sound(g: &mut Game) -> Result<Output> {
    let room = g.room();
    if g.access(room)?.is_none() {
        return Err(reject(403, "Room access required."));
    }
    let system: String =
        g.db.query_row("SELECT system FROM rooms WHERE id=?", [room], |r| r.get(0))?;
    let sound = g.param("soundId").to_owned();
    let name = g
        .systems()?
        .iter()
        .find(|s| s.id == system)
        .and_then(|s| s.definition["sounds"].as_array())
        .and_then(|sounds| sounds.iter().find(|v| v["id"] == sound))
        .and_then(|s| s["file"].as_str())
        .ok_or_else(|| missing("Sound not found."))?;
    let file = format!("/data/systems/{system}/sounds/{name}");
    let mime = if name.ends_with(".mp3") {
        "audio/mpeg"
    } else if name.ends_with(".wav") {
        "audio/wav"
    } else {
        "audio/ogg"
    };
    if !g.config.paths.resolve(&file).is_ok_and(|p| p.is_file()) {
        return Err(missing("Sound file not found."));
    }
    let mut output = Output::empty(200)
        .header("cache-control", "private, no-cache")
        .header("content-type", mime)
        .header("x-content-type-options", "nosniff");
    output.file = Some(file);
    Ok(output)
}
