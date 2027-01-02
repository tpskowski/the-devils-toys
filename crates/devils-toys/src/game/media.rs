//! The room Library. Every URL, version and thumbnail is scoped to an
//! authenticated request. Versions are derived from the stored filename so
//! replacing a campaign image under the same media ID invalidates old URLs.
mod change;
pub(super) mod serve;
use super::*;
use crate::{thumbnails, uploads};
use devils_contracts::{MapLegend, MediaAsset, MediaKind, RoomMediaState};
use sha2::{Digest, Sha256};

const FIELDS: &str =
    "id,room_id AS roomId,COALESCE(category,kind) AS kind,filename,display_name AS displayName,
  stored_name,visible,mime_type AS mimeType,size,created_at AS createdAt";
const IN_LIBRARY: &str = "COALESCE(category,kind) IN ('map','scene','reference')";

pub(super) fn supports(path: &str) -> bool {
    matches!(
        path,
        "/api/rooms/:roomId/media"
            | "/api/rooms/:roomId/map"
            | "/api/rooms/:roomId/scene"
            | "/api/rooms/:roomId/media/bulk"
            | "/api/rooms/:roomId/media/bulk-delete"
            | "/api/rooms/:roomId/media/:mediaId/visibility"
            | "/api/rooms/:roomId/media/:mediaId"
            | "/api/rooms/:roomId/references/:mediaId/reveal"
            | "/api/media/:mediaId/thumbnail"
            | "/api/media/:mediaId/file"
            | "/api/rooms/:roomId/system-sounds/:soundId"
            | "/api/rooms/:roomId/maps/:mediaId/notations"
            | "/api/rooms/:roomId/maps/:mediaId/notations/:notationId"
            | "/api/rooms/:roomId/maps/:mediaId/notations/undo"
    )
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    if g.resource().ends_with("/system-sounds/:soundId") {
        return serve::sound(g);
    }
    let path = g.resource();
    if path.contains("/maps/") {
        return maps::handle(g);
    }
    if path.starts_with("/api/media/") {
        return serve::file(g);
    }
    if g.method() == "GET" {
        return list(g);
    }
    if g.access(g.room())?.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can manage media."));
    }
    let response = change::handle(g)?;
    if response.status < 400 {
        g.send("room", g.room(), json!(ServerEvent::MediaUpdated));
    }
    Ok(response)
}
pub(super) fn version(name: &str) -> String {
    hex::encode(&Sha256::digest(name.as_bytes())[..6])
}
pub(super) fn image_url(id: i64, stored: &str) -> String {
    format!("/api/media/{id}/file?v={}", version(stored))
}
pub(super) fn extension(mime: &str) -> Option<&'static str> {
    match mime {
        "image/png" => Some("png"),
        "image/jpeg" => Some("jpg"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}
fn public(mut row: Value) -> Result<MediaAsset> {
    let id = row["id"].as_i64().context("Missing media ID")?;
    api::booleans(&mut row, &["visible"]);
    let name = row
        .as_object_mut()
        .context("Media missing")?
        .remove("stored_name")
        .context("Unknown media")?;
    if row["mimeType"].as_str().and_then(extension).is_some() {
        let stored = name.as_str().context("Invalid image file")?;
        row["url"] = json!(image_url(id, stored));
        row["thumbnailUrl"] = json!(format!("/api/media/{id}/thumbnail?v={}", version(stored)));
    } else {
        row["url"] = json!(format!("/api/media/{id}/file"))
    }
    Ok(serde_json::from_value(row)?)
}
fn one(g: &Game, id: i64) -> Result<MediaAsset> {
    public(
        api::rows(
            g.db,
            &format!("SELECT {FIELDS} FROM media WHERE room_id=? AND id=?"),
            [g.room(), id],
        )?
        .pop()
        .ok_or_else(|| missing("Media not found."))?,
    )
}
fn list(g: &Game) -> Result<Output> {
    let gm = g.access_room()? == "gm";
    let room = g.room();
    let active =
        g.db.query_row(
            "SELECT map_id,scene_id FROM room_state WHERE room_id=?",
            [room],
            |r| Ok((r.get::<_, Option<i64>>(0)?, r.get::<_, Option<i64>>(1)?)),
        )
        .optional()?
        .unwrap_or_default();
    let mut map = None;
    let mut scene = None;
    let extra = if gm {
        ",(SELECT COUNT(*) FROM map_notations WHERE media_id=media.id) AS notationCount"
    } else {
        ""
    };
    let sql = format!(
        "SELECT {FIELDS}{extra} FROM media WHERE room_id=? AND {IN_LIBRARY} AND (? OR visible=1) ORDER BY id DESC"
    );
    let mut library = vec![];
    let mut references = vec![];
    let mut revealed = vec![];
    for row in api::rows(g.db, &sql, params![room, gm])? {
        let row = public(row)?;
        let id = row.id;
        match row.kind {
            MediaKind::Reference => {
                references.push(row.clone());
                if row.visible {
                    revealed.push(id)
                }
            }
            MediaKind::Map if active.0 == Some(id) => {
                let legend=g.db.query_row("SELECT p.slug,p.title FROM wiki_pages p JOIN rooms r ON r.id=p.room_id
                WHERE p.room_id=? AND r.wiki_enabled=1 AND p.map_media_id=? AND (? OR p.visible=1 OR p.owner_account_id=?)",
                params![room,id,gm,g.user.id],|r| Ok(MapLegend{slug:r.get(0)?,title:r.get(1)?})).optional()?;
                map = Some(MediaAsset {
                    notation_count: None,
                    legend: Some(legend),
                    ..row.clone()
                });
            }
            MediaKind::Scene if active.1 == Some(id) => {
                scene = Some(MediaAsset {
                    notation_count: None,
                    ..row.clone()
                });
            }
            _ => (),
        }
        library.push(row);
    }
    Ok(Output::ok(json!(RoomMediaState {
        map,
        scene,
        references,
        library: Some(library),
        revealed_reference_ids: gm.then_some(revealed)
    })))
}
