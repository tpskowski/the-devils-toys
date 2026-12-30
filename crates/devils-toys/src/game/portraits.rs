//! Portrait changes share one quota transaction. Images on another
//! character or a disabled group profile must not grant access to the file.
use super::*;
use crate::uploads;
use media::serve::ENCODE;
use percent_encoding::utf8_percent_encode;

pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let room = g.room();
    let action = g.method().to_owned();
    let kind = g.param("kind").to_owned();
    let character = g.resource().ends_with("/portrait");
    let read = action == "GET";
    let remove = action == "DELETE";
    let noun = if character { "portrait" } else { "image" };
    let not_found = || {
        missing(if character {
            "Character portrait not found."
        } else {
            "Image not found."
        })
    };
    let (table, id, row) = if character {
        let id = g.id("characterId");
        let role = g.role(room)?.unwrap_or_default();
        if role.is_empty() || !characters::visible(g, room, id, &role, !read)? {
            return Err(if read {
                not_found()
            } else {
                missing("Character not found.")
            });
        }
        ("characters", id, characters::row(g, id)?)
    } else {
        let table = match kind.as_str() {
            "assets" => "group_assets",
            "hirelings" => "group_hirelings",
            _ => return Err(not_found()),
        };
        let role = g.access(room)?;
        let def = if role.is_some() {
            group::definition(g, room)?
        } else {
            Value::Null
        };
        if def.is_null() {
            return Err(if read {
                not_found()
            } else {
                missing("Group page not found.")
            });
        }
        if !read && role.as_deref() != Some("gm") {
            return Err(reject(403, "The group page is maintained by the room GM."));
        }
        let id = g.id("rowId");
        let row = group::row(g, table, id)?
            .filter(|row| group::available(&def, &kind, row))
            .ok_or_else(|| {
                if read || remove {
                    not_found()
                } else {
                    missing("Nothing here to give a picture to.")
                }
            })?;
        (table, id, row)
    };
    if character && !read {
        let def = g.room_definition()?;
        let creation = &def["characterCreation"];
        let required = row["creation_json"].is_string()
            && (creation["guidedFinish"] == true
                || creation["packetGuide"].is_object()
                || row["system"] == "boy-problems");
        if (required || g.data.get("creationRevision").is_some())
            && g.data["creationRevision"] != characters::read::revision(&row)
        {
            return Err(reject(
                409,
                "This character changed. Reopen it before changing the portrait.",
            ));
        }
    }
    let prev = row["portrait_stored_name"]
        .as_str()
        .filter(|s| !s.is_empty());
    if read {
        let stored = prev.ok_or_else(not_found)?;
        let mime = row["portrait_mime_type"]
            .as_str()
            .or((!character).then_some("application/octet-stream"))
            .ok_or_else(not_found)?;
        if !uploads::path(&g.config.paths, stored).is_ok_and(|p| p.is_file()) {
            return Err(not_found());
        }
        if g.preview.is_some() && g.data["query"]["v"] == stored {
            let target = g.data["url"]
                .as_str()
                .and_then(|s| s.splitn(6, '/').nth(5))
                .ok_or_else(not_found)?;
            return Ok(Output::empty(307).header("location", format!("/api/{target}")));
        }
        let filename =
            utf8_percent_encode(row["portrait_filename"].as_str().unwrap_or(noun), ENCODE);
        let mut out = Output::empty(200)
            .header("content-type", mime)
            .header("x-content-type-options", "nosniff")
            .header("cache-control", "private, max-age=31536000, immutable")
            .header(
                "content-disposition",
                format!("inline; filename*=UTF-8''{filename}"),
            );
        out.file = Some(format!("/data/uploads/{stored}"));
        return Ok(out);
    }
    if remove && !character && prev.is_none() {
        return Err(not_found());
    }
    let upload = if remove {
        None
    } else {
        let info = &g.data["upload"];
        let file = g.upload(&format!("Choose a PNG, JPEG, or WebP {noun}."))?;
        let mime = info["mimetype"].as_str().unwrap_or_default();
        let ext = media::extension(mime).ok_or_else(|| {
            reject(
                415,
                if character {
                    "Only PNG, JPEG, and WebP portraits are supported."
                } else {
                    "Only PNG, JPEG, and WebP group images are supported."
                },
            )
        })?;
        if !uploads::signature(&file, mime) {
            return Err(reject(
                415,
                "The file contents do not match a supported image format.",
            ));
        }
        let size = info["size"].as_i64().context("Missing upload size")?;
        let filename = api::clip(info["originalname"].as_str().unwrap_or(noun), 200);
        Some((file, mime, ext, size, filename))
    };
    let world = character.then(|| characters::World::new(g)).transpose()?;
    let (updated, out) = uploads::edit(&g.r, |files| {
        let rev = if character {
            ""
        } else {
            "revision=revision+1,"
        };
        let sql = format!(
            "UPDATE {table} SET {rev}portrait_filename=?,portrait_stored_name=?,portrait_mime_type=?,portrait_size=?,updated_at=CURRENT_TIMESTAMP WHERE id=?"
        );
        if let Some((file, mime, ext, size, filename)) = upload {
            uploads::check(g, size - row["portrait_size"].as_i64().unwrap_or(0))?;
            let name = files.add(&file, ext)?;
            g.db.execute(&sql, params![filename, name, mime, size, id])?;
        } else {
            g.db.execute(
                &sql,
                params![
                    None::<String>,
                    None::<String>,
                    None::<String>,
                    None::<i64>,
                    id
                ],
            )?;
        }
        if let Some(old) = prev {
            files.remove(old)?
        }
        let (updated, body) = if character {
            let row = characters::row(g, id)?;
            let public =
                characters::public(g, world.as_ref().context("Missing rule context")?, &row)?;
            (row, json!({"character":public}))
        } else if remove {
            (Value::Null, json!({"removed":id}))
        } else {
            let row = group::row(g, table, id)?.context("Missing asset")?;
            let key = if kind == "hirelings" {
                "hireling"
            } else {
                "asset"
            };
            (Value::Null, json!({(key):group::public(&kind,&row)}))
        };
        Ok((updated, Output::json(if remove { 200 } else { 201 }, body)))
    })?;
    if character {
        characters::changed(g, &updated)?
    } else {
        g.send("room", room, json!(ServerEvent::GroupUpdated))
    }
    Ok(out)
}
