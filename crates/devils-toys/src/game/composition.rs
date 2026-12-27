//! Room-level configuration and destructive module removal. The caller must
//! hold the write lock until group, NPC, inventory and character changes agree.
mod remove;
use super::*;
use devils_rules::composition as books;
use std::collections::HashSet;

fn read(db: &Connection, room: i64) -> Result<(Value, i64)> {
    let stored = db
        .query_row(
            "SELECT configuration_json,revision FROM room_system_configuration WHERE room_id=?",
            [room],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?;
    match stored {
        Some((input, revision)) => Ok((serde_json::from_str(&input)?, revision)),
        None => Ok((Value::Null, 0)),
    }
}
pub(super) fn current(db: &Connection, def: &Value, room: i64) -> Result<Value> {
    if def["composition"].is_null() {
        return Ok(Value::Null);
    }
    let (config, _) = read(db, room)?;
    books::resolve(&def["composition"], &config, &Value::Null, false)
}
pub(super) fn modules(
    db: &Connection,
    definition: &Value,
    room: Option<i64>,
) -> Result<HashSet<String>> {
    let world = if let Some(room) = room {
        current(db, definition, room)?
    } else {
        books::resolve(
            &definition["composition"],
            &Value::Null,
            &Value::Null,
            false,
        )?
    };
    Ok(api::strings(&world["moduleIds"]).into_iter().collect())
}
pub(super) fn initial(engine: &Engine, d: &Value, input: Option<&Value>) -> Result<Value> {
    let config = if let Some(v) = input {
        let mut parsed = bridge::invoke(&engine.ctx, "bookInput", v, false)?;
        if let Some(err) = parsed["error"].as_str() {
            return Err(bad(err));
        }
        if d.get("composition").is_none() {
            return Err(bad("This system does not offer book configuration."));
        }
        parsed["data"].take()
    } else {
        Value::Null
    };
    if d["composition"].is_null() {
        return Ok(Value::Null);
    }
    let mut world =
        books::resolve(&d["composition"], &config, &Value::Null, false).map_err(invalid)?;
    books::group::page(d, &world).map_err(invalid)?;
    Ok(world["configuration"].take())
}
pub(super) fn extras(db: &Connection, d: &Value, room: i64, gm: bool) -> Result<Value> {
    let world = current(db, d, room)?;
    let mut free = world["base"]["dice"]
        .get("freeRoll")
        .or_else(|| d["dice"].get("freeRoll"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let enabled = world["moduleIds"].as_array().context("Missing modules")?;
    let composition = &d["composition"];
    for item in composition["modules"].as_array().into_iter().flatten() {
        if let Some(roll) = item["freeRoll"].as_object()
            && enabled.contains(&item["id"])
        {
            let mut sides = free
                .get("sides")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            if let Some(extra) = item["freeRoll"]["sides"].as_object() {
                sides.extend(extra.clone())
            }
            free.extend(roll.clone());
            free.insert("sides".to_owned(), Value::Object(sides));
        }
    }
    let offered = composition["offerSupplements"]
        .as_bool()
        .unwrap_or(d["id"] == "outgunned");
    let available =
        gm && offered && !books::supplements(composition, &world["configuration"])?.is_empty();
    Ok(json!({"freeRoll":free,"hasSupplements":available}))
}
pub(super) fn sheet(d: &Value, world: &Value) -> Result<Value> {
    if world.is_null() {
        return Ok(d["characterSheet"].clone());
    }
    let context = books::character::new_context(d, world, None)?;
    let mut resolved = books::character::resolve_sheet(d, world, &json!({}), &context)?;
    Ok(resolved["sheetDefinition"].take())
}
fn invalid(e: anyhow::Error) -> anyhow::Error {
    bad(e.to_string())
}
fn conflict(message: &str) -> Output {
    Output::json(409, json!({"error":message,"status":409}))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let room = g.room();
    let role = g.access(room)?;
    let update = g.method() == "PATCH";
    if update && role.as_deref() != Some("gm") {
        return Err(reject(403, "Only the room GM can configure books."));
    }
    let role = role.ok_or_else(|| reject(403, "Room access required."))?;
    let def = g.room_definition()?;
    let d = &def["composition"];
    let no = "This room does not offer book configuration.";
    if !update {
        if d.is_null() {
            return Err(missing(no));
        }
        let (input, revision) = read(g.db, room)?;
        let world = books::resolve(d, &input, &Value::Null, false)?;
        let mut result = api::select(
            &world,
            &[
                "configuration",
                "moduleIds",
                "mechanics",
                "characterMechanics",
            ],
        );
        result["archived"] = json!(g.db.query_row(
            "SELECT archived FROM rooms WHERE id=?",
            [room],
            |r| r.get::<_, bool>(0)
        )?);
        result["revision"] = json!(revision);
        if role == "gm" {
            result["declaration"] = d.clone()
        }
        return Ok(Output::ok(result));
    }
    let input = g.body();
    let refused = || bad("Invalid book configuration.");
    if !input.as_object().is_some_and(|v| {
        v.keys()
            .all(|k| matches!(k.as_str(), "configuration" | "revision" | "confirmRemoval"))
    }) || input.get("confirmRemoval").is_some_and(|v| !v.is_boolean())
    {
        return Err(refused());
    }
    let revision = api::integer(&input["revision"], 0, i64::MAX - 1).map_err(|_| refused())?;
    let parse = g.invoke("bookInput", &input["configuration"])?;
    let next = parse.get("data").ok_or_else(refused)?;
    if d.is_null() {
        return Err(bad(no));
    }
    let confirm = input["confirmRemoval"] == true;
    let mut removed = false;
    let result = crate::uploads::edit(&g.r, |files| {
        let (stored, current) = read(g.db, room)?;
        if current != revision {
            return Ok(conflict(
                "Book configuration changed. Reload before saving.",
            ));
        }
        let before = books::resolve(d, &stored, &Value::Null, false).map_err(invalid)?;
        let after = books::resolve(d, next, &before["configuration"], true).map_err(invalid)?;
        books::group::page(&def, &after).map_err(invalid)?;
        let active = api::strings(&after["moduleIds"]);
        let lost = api::strings(&before["moduleIds"])
            .into_iter()
            .filter(|v| !active.contains(v))
            .collect::<Vec<_>>();
        let removing = !lost.is_empty();
        if removing && !confirm {
            return Err(bad(
                "Archive the room and confirm permanent removal of its module assets before saving.",
            ));
        }
        if removing
            && !g
                .db
                .query_row("SELECT archived FROM rooms WHERE id=?", [room], |r| {
                    r.get::<_, bool>(0)
                })?
        {
            return Ok(conflict("Archive this room before disabling a module."));
        }
        let characters = if removing {
            remove::snapshot(g)?
        } else {
            vec![]
        };
        g.db.execute("INSERT INTO room_system_configuration(room_id,configuration_json,revision) VALUES(?,?,?) ON CONFLICT(room_id) DO UPDATE SET configuration_json=excluded.configuration_json,revision=excluded.revision",params![room,after["configuration"].to_string(),current+1])?;
        if removing {
            remove::assets(g, files, &def, &before, &after, &lost, &characters)?;
            removed = true;
        }
        Ok(Output::ok(
            json!({"configuration":after["configuration"],"revision":current+1}),
        ))
    })?;
    if result.status == 200 {
        if removed {
            roster::refresh(g, room, false)?;
            for kind in [
                "npcs-updated",
                "encounters-updated",
                "group-updated",
                "items-updated",
                "tags-updated",
            ] {
                g.send("room", room, json!({"type":kind}))
            }
        }
        for kind in ["room-updated", "characters-updated"] {
            g.send("room", room, json!({"type":kind}))
        }
    }
    Ok(result)
}
