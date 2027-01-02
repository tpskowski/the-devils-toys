use super::*;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use std::collections::BTreeSet;

pub(super) fn handle(g: &Game) -> Result<Output> {
    let room = g.room();
    let id = g.id("mediaId");
    let empty = || Ok(Output::empty(204));
    match g.resource() {
        "/api/rooms/:roomId/media" => upload(g),
        "/api/rooms/:roomId/map" => active(g, "map", "Map"),
        "/api/rooms/:roomId/scene" => active(g, "scene", "Scene"),
        "/api/rooms/:roomId/media/bulk" => bulk(g),
        "/api/rooms/:roomId/media/bulk-delete" => remove(g, true),
        "/api/rooms/:roomId/media/:mediaId/visibility" => {
            let visible = g.body()["visible"]
                .as_bool()
                .ok_or_else(|| bad("Choose whether this asset is visible."))?;
            if g.db.execute(
                &format!("UPDATE media SET visible=? WHERE id=? AND room_id=? AND {IN_LIBRARY}"),
                params![visible, id, room],
            )? == 0
            {
                return Err(missing("Media not found."));
            }
            empty()
        }
        "/api/rooms/:roomId/references/:mediaId/reveal" => {
            if g.db.execute("UPDATE media SET visible=1 WHERE id=? AND room_id=? AND COALESCE(category,kind)='reference'",[id,room])?==0{return Err(missing("Reference not found."))}
            empty()
        }
        _ if g.method() == "DELETE" => remove(g, false),
        _ => {
            let invalid = || bad("Names may be at most 120 characters.");
            let name = match g.body().get("displayName").ok_or_else(invalid)? {
                Value::Null => None,
                v => {
                    Some(api::bounded(v, 0, 120).map_err(|_| invalid())?).filter(|n| !n.is_empty())
                }
            };
            if g.db.execute(
                &format!(
                    "UPDATE media SET display_name=? WHERE id=? AND room_id=? AND {IN_LIBRARY}"
                ),
                params![name, id, room],
            )? == 0
            {
                return Err(missing("Media not found."));
            }
            Ok(Output::ok(json!({"media":one(g,id)?})))
        }
    }
}
fn stored_kind(kind: &str) -> &str {
    if kind == "map" { "scene" } else { kind }
}
fn upload(g: &Game) -> Result<Output> {
    let invalid = "Choose a supported file and classify it.";
    let file = g.upload(invalid)?;
    let upload = &g.data["upload"];
    let mime = upload["mimetype"].as_str().unwrap_or_default();
    let original = upload["originalname"].as_str().unwrap_or_default();
    let markdown = matches!(
        mime,
        "text/markdown" | "text/plain" | "application/octet-stream"
    ) && original.len() > 3
        && original.to_ascii_lowercase().ends_with(".md");
    let ext = if markdown {
        "md"
    } else {
        extension(mime).ok_or_else(|| {
            reject(
                415,
                "Only PNG, JPEG, WebP, and Markdown files are supported.",
            )
        })?
    };
    let kind = match g.body()["kind"].as_str() {
        Some(kind @ ("scene" | "reference" | "map")) => kind,
        _ => return Err(bad(invalid)),
    };
    if markdown && kind != "reference" {
        return Err(bad("Markdown files can only be uploaded as References."));
    }
    let size = upload["size"].as_i64().context("Missing file size")?;
    let reference = uploads::limit_mb(
        g,
        "DEVILS_TOYS_REFERENCE_IMAGE_LIMIT_MB",
        uploads::limit_mb(g, "DEVILS_TOYS_IMAGE_LIMIT_MB", 20.),
    );
    if kind == "reference" && size as f64 > reference * 1048576. {
        return Err(reject(
            413,
            format!("References may be at most {reference} MB."),
        ));
    }
    if markdown {
        if g.data["validMarkdown"] != true {
            return Err(reject(415, "The file is not valid UTF-8 Markdown."));
        }
    } else if !uploads::signature(&file, mime) {
        return Err(reject(
            415,
            "The file contents do not match a supported image format.",
        ));
    }
    let filename = api::clip(original, 200);
    uploads::edit(g, |files| {
        uploads::check(g, size)?;
        let stored = files.add(&file, ext)?;
        g.db.execute("INSERT INTO media(room_id,uploaded_by,kind,category,filename,stored_name,mime_type,size)
            VALUES(?,?,?,?,?,?,?,?)",params![g.room(),g.user.id,stored_kind(kind),kind,filename,stored,if markdown{"text/markdown"}else{mime},size])?;
        Ok(Output::json(
            201,
            json!({"media":one(g,g.db.last_insert_rowid())?}),
        ))
    })
}
fn active(g: &Game, kind: &str, label: &str) -> Result<Output> {
    let room = g.room();
    let invalid = || bad(format!("Choose a valid {label}."));
    let id = match g.body().get("mediaId").ok_or_else(invalid)? {
        Value::Null => None,
        v => Some(v.as_i64().filter(|id| *id > 0).ok_or_else(invalid)?),
    };
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if let Some(id) = id
        && tx.execute(
            "UPDATE media SET visible=1 WHERE id=? AND room_id=? AND COALESCE(category,kind)=?",
            params![id, room, kind],
        )? == 0
    {
        return Err(missing(format!("{label} not found.")));
    }
    let col = if kind == "map" { "map_id" } else { "scene_id" };
    tx.execute(
        &format!(
            "INSERT INTO room_state(room_id,{col},updated_at) VALUES(?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(room_id) DO UPDATE SET {col}=excluded.{col},updated_at=CURRENT_TIMESTAMP"
        ),
        params![room, id],
    )?;
    tx.commit()?;
    Ok(Output::empty(204))
}
fn selection(g: &Game, msg: &str) -> Result<BTreeSet<i64>> {
    g.body()["ids"]
        .as_array()
        .filter(|a| (1..=500).contains(&a.len()))
        .ok_or_else(|| bad(msg))?
        .iter()
        .map(|v| v.as_i64().filter(|id| *id > 0).ok_or_else(|| bad(msg)))
        .collect()
}
fn foreign() -> anyhow::Error {
    missing("One of those assets is not in this room.")
}
fn remove(g: &Game, bulk: bool) -> Result<Output> {
    let ids = if bulk {
        selection(g, "Choose the assets to delete.")?
    } else {
        BTreeSet::from([g.id("mediaId")])
    };
    uploads::edit(g, |files| {
        let sql = if bulk {
            format!("SELECT stored_name FROM media WHERE id=? AND room_id=? AND {IN_LIBRARY}")
        } else {
            "SELECT stored_name FROM media WHERE id=? AND room_id=?".to_string()
        };
        let mut find = g.db.prepare_cached(&sql)?;
        let mut delete =
            g.db.prepare_cached("DELETE FROM media WHERE id=? AND room_id=?")?;
        for &id in &ids {
            let key = find
                .query_row([id, g.room()], |r| r.get::<_, String>(0))
                .optional()?
                .ok_or_else(|| {
                    if bulk {
                        foreign()
                    } else {
                        missing("Media not found.")
                    }
                })?;
            files.remove(&key)?;
            delete.execute([id, g.room()])?;
        }
        Ok(())
    })?;
    for &id in &ids {
        thumbnails::clear(&g.config.paths, id)
    }
    Ok(if bulk {
        Output::ok(json!({"deleted":ids.len()}))
    } else {
        Output::empty(204)
    })
}
fn bulk(g: &Game) -> Result<Output> {
    let invalid = "Choose assets and what to change about them.";
    let room = g.room();
    let ids = selection(g, invalid)?;
    let data = g.body();
    let visible = data["visible"].as_bool();
    let category = data["category"].as_str();
    if (category.is_none() && visible.is_none())
        || data
            .get("category")
            .is_some_and(|v| !matches!(v.as_str(), Some("map" | "scene" | "reference")))
        || ["visible", "discardMapNotations"]
            .iter()
            .any(|&key| data.get(key).is_some_and(|v| !v.is_boolean()))
    {
        return Err(bad(invalid));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let mut refile = BTreeSet::new();
    let mut marked = Vec::new();
    let mut count = 0i64;
    {
        let mut find=tx.prepare_cached(&format!("SELECT COALESCE(category,kind),mime_type,
            (SELECT count(*) FROM map_notations WHERE room_id=?2 AND media_id=?1) FROM media WHERE id=?1 AND room_id=?2 AND {IN_LIBRARY}"))?;
        for &id in &ids {
            let (current, mime, n) = find
                .query_row([id, room], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                })
                .optional()?
                .ok_or_else(foreign)?;
            if let Some(kind) = category
                && kind != current
            {
                if kind != "reference" && mime == "text/markdown" {
                    return Err(bad("Markdown files can only be References."));
                }
                if current == "map" && n > 0 {
                    marked.push(id);
                    count += n
                }
                refile.insert(id);
            }
        }
    }
    if count > 0 && data["discardMapNotations"] != true {
        let suffix = if count == 1 { "" } else { "s" };
        return Ok(Output::json(
            409,
            json!({"error":format!("{count} map notation{suffix} would be permanently deleted."),
            "code":"MAP_NOTATIONS_EXIST","notationCount":count,"mediaIds":marked}),
        ));
    }
    for id in marked {
        tx.prepare_cached("DELETE FROM map_notations WHERE room_id=? AND media_id=?")?
            .execute([room, id])?;
    }
    for id in ids {
        if let Some(kind) = category
            && refile.contains(&id)
        {
            tx.prepare_cached("UPDATE media SET kind=?,category=? WHERE room_id=? AND id=?")?
                .execute(params![stored_kind(kind), kind, room, id])?;
        }
        if let Some(shown) = visible {
            tx.prepare_cached("UPDATE media SET visible=? WHERE room_id=? AND id=?")?
                .execute(params![shown, room, id])?;
        }
        if visible == Some(false) || refile.contains(&id) {
            tx.prepare_cached("UPDATE room_state SET map_id=NULLIF(map_id,?1),scene_id=NULLIF(scene_id,?1),updated_at=CURRENT_TIMESTAMP WHERE room_id=?2 AND (map_id=?1 OR scene_id=?1)")?.execute([id,room])?;
        }
    }
    tx.commit()?;
    Ok(Output::empty(204))
}
