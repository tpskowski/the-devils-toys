//! Shared map markup. All members can draw, undo or erase single marks.
//! Only a seated GM can clear all marks or learn of marks on a hidden map.
use super::*;

fn invalid() -> anyhow::Error {
    bad("Invalid map notation.")
}
fn point(input: &Value, out: &mut Value, keys: &[&str]) -> Result<()> {
    for &key in keys {
        if !input[key].as_f64().is_some_and(|v| (0.0..=1.).contains(&v)) {
            return Err(invalid());
        }
        out[key] = input[key].clone();
    }
    Ok(())
}
pub(super) fn validate(input: &Value) -> Result<Value> {
    let color = input["color"]
        .as_str()
        .and_then(devils_contracts::MapNotationColor::parse)
        .ok_or_else(invalid)?;
    let kind = input["kind"].as_str().ok_or_else(invalid)?;
    let mut out = json!({"kind":kind,"color":color});
    match kind {
        "line" => {
            let points = input["points"]
                .as_array()
                .filter(|a| (2..=1000).contains(&a.len()))
                .ok_or_else(invalid)?;
            let mut clean = Vec::with_capacity(points.len());
            for p in points {
                let mut output = json!({});
                point(p, &mut output, &["x", "y"])?;
                clean.push(output);
            }
            out["points"] = Value::Array(clean);
        }
        "label" => {
            point(input, &mut out, &["x", "y"])?;
            if input.get("width").is_some() || input.get("height").is_some() {
                point(input, &mut out, &["width", "height"])?
            }
            out["text"] = json!(api::bounded(&input["text"], 1, 200).map_err(|_| invalid())?);
            out["fontSize"] =
                json!(api::integer(&input["fontSize"], 8, 72).map_err(|_| invalid())?);
        }
        "box" | "circle" => point(input, &mut out, &["x", "y", "width", "height"])?,
        _ => return Err(invalid()),
    }
    Ok(out)
}

pub(super) fn handle(g: &Game) -> Result<Output> {
    let room = g.room();
    let media = g.id("mediaId");
    let gm = g.member()? == "gm";
    let (visible, enabled) =
        g.db.query_row(
            "SELECT m.visible,r.map_notation_enabled FROM media m JOIN rooms r ON r.id=m.room_id
        WHERE m.id=? AND m.room_id=? AND COALESCE(m.category,m.kind)='map'",
            [media, room],
            |row| Ok((row.get::<_, bool>(0)?, row.get::<_, bool>(1)?)),
        )
        .optional()?
        .filter(|(shown, _)| gm || *shown)
        .ok_or_else(|| missing("Map not found."))?;
    if !enabled {
        return Err(reject(409, "Map notation is not enabled for this room."));
    }
    let notify = |event| g.send(if visible { "room" } else { "gm" }, room, event);
    if g.method() == "GET" {
        let mut q = g.db.prepare_cached(
            "SELECT id,notation_json FROM map_notations WHERE room_id=? AND media_id=? ORDER BY id",
        )?;
        let mut rows = q.query([room, media])?;
        let mut marks = Vec::new();
        while let Some(row) = rows.next()? {
            if let Ok(mut parsed) = serde_json::from_str::<Value>(&row.get::<_, String>(1)?)
                && parsed.is_object()
            {
                parsed["id"] = json!(row.get::<_, i64>(0)?);
                marks.push(parsed);
            }
        }
        return Ok(Output::ok(json!({"notations":marks})));
    }
    let undo = g.resource().ends_with("/undo");
    if undo || g.resource().ends_with("/:notationId") {
        let id=if undo{
            g.db.query_row("DELETE FROM map_notations WHERE id=(SELECT id FROM map_notations WHERE room_id=? AND media_id=? ORDER BY id DESC LIMIT 1) RETURNING id",[room,media],|row|row.get::<_,i64>(0))
        }else{
            g.db.query_row("DELETE FROM map_notations WHERE room_id=? AND media_id=? AND id=? RETURNING id",[room,media,g.id("notationId")],|row|row.get::<_,i64>(0))
        }.optional()?;
        if let Some(id) = id {
            notify(json!(ServerEvent::MapNotationRemoved {
                media_id: media,
                notation_id: id
            }))
        }
        return Ok(if undo {
            Output::ok(json!({"notationId":id}))
        } else {
            Output::empty(204)
        });
    }
    if g.method() == "DELETE" {
        if !gm {
            return Err(reject(403, "Only the room GM can clear map notation."));
        }
        g.db.execute(
            "DELETE FROM map_notations WHERE room_id=? AND media_id=?",
            [room, media],
        )?;
        notify(json!(ServerEvent::MapNotationsCleared { media_id: media }));
        return Ok(Output::empty(204));
    }
    let body = g.body();
    let mut mark = validate(body.get("notation").unwrap_or(body))?;
    let mut client_mutation_id = None;
    if body.get("notation").is_some()
        && let Some(key) = body.get("clientMutationId")
    {
        client_mutation_id = Some(api::bounded(key, 1, 120).map_err(|_| invalid())?.to_owned());
    }
    let stored = mark.to_string();
    mark["id"] = json!(0);
    let mut notation: devils_contracts::MapNotation = serde_json::from_value(mark)?;
    g.db.execute(
        "INSERT INTO map_notations(room_id,media_id,notation_json,created_by) VALUES(?,?,?,?)",
        params![room, media, stored, g.user.id],
    )?;
    notation.set_id(g.db.last_insert_rowid());
    let result = Output::json(201, json!({"notation":notation}));
    notify(json!(ServerEvent::MapNotationAdded {
        media_id: media,
        notation,
        client_mutation_id
    }));
    Ok(result)
}
