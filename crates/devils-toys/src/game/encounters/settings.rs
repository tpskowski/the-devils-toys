use super::*;
use std::collections::HashSet;
fn settings(g: &Game, ctx: &ContextRoom, id: i64) -> Result<Output> {
    let room = g.room();
    let create = g.method() == "POST";
    let value = if create {
        parse(
            g,
            "encounterCreate",
            None,
            "Give the encounter a name and valid settings.",
        )?
    } else {
        parse(g, "encounterEdit", None, "Invalid encounter update.")?
    };
    if value.get("coreAdrenalineDelta").is_some() && !ctx.core {
        return Err(bad("Director Adrenaline is available in Core encounters."));
    }
    if value["individualInitiative"] == true
        && ctx.world.def["initiative"]["allowIndividualVariant"] != true
    {
        return Err(bad(
            "Individual initiative is not available for this system.",
        ));
    }
    let mid = value["mediaId"].as_i64();
    if let Some(mid) = mid
        && !read::media(g, mid)?.is_some_and(|m| m["kind"] == "map" || m["kind"] == "scene")
    {
        return Err(bad("Encounter images must be map or scene assets."));
    }
    let name = value["name"].as_str();
    let notes = value["notes"].as_str();
    let individual = value["individualInitiative"].as_bool();
    if create {
        g.db.execute("INSERT INTO encounters(room_id,name,media_id,notes,individual_initiative,created_by) VALUES(?,?,?,?,?,?)",params![room,name,mid,notes,individual,g.user.id])?;
        let id = g.db.last_insert_rowid();
        for side in ctx.sides() {
            g.db.execute(
                "INSERT INTO encounter_sides(encounter_id,side) VALUES(?,?)",
                params![id, text(&side["id"])],
            )?;
        }
        ctx.response(g, id, 201, json!({}))
    } else {
        g.db.execute("UPDATE encounters SET name=COALESCE(?,name),notes=COALESCE(?,notes),
        media_id=CASE WHEN ? THEN ? ELSE media_id END,display=COALESCE(?,display),individual_initiative=COALESCE(?,individual_initiative),
        core_adrenaline=MAX(0,core_adrenaline+?),updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=?",
        params![name,notes,value.get("mediaId").is_some(),mid,value["display"].as_str(),individual,number(&value["coreAdrenalineDelta"]),id,room])?;
        ctx.response(g, id, 200, json!({}))
    }
}
fn zone(g: &Game, id: i64) -> Result<u16> {
    let body = g.body();
    let name = body["name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 60);
    let zid = g.id("zoneId");
    match g.method() {
        "POST" => {
            let name = name.ok_or_else(|| bad("Give the zone a name."))?;
            g.db.execute("INSERT INTO encounter_zones(encounter_id,name,sort_order)
                SELECT ?,?,COALESCE(MAX(sort_order),-1)+1 FROM encounter_zones WHERE encounter_id=?",params![id,name,id])?;
            return Ok(201);
        }
        "DELETE" => {
            if g.db.execute(
                "DELETE FROM encounter_zones WHERE id=? AND encounter_id=?",
                [zid, id],
            )? == 0
            {
                return Err(missing("Zone not found."));
            }
        }
        _ if g.resource().ends_with("/zones") => {
            let order = body["order"]
                .as_array()
                .filter(|v| v.len() <= 60 && v.iter().all(|id| number(id) > 0))
                .ok_or_else(|| bad("Give the zones in the order they should read."))?;
            let given = order.iter().map(number).collect::<HashSet<_>>();
            let all = api::rows(
                g.db,
                "SELECT id FROM encounter_zones WHERE encounter_id=?",
                [id],
            )?;
            if given.len() != order.len()
                || all.len() != given.len()
                || all.iter().any(|v| !given.contains(&number(&v["id"])))
            {
                return Err(bad("Order every zone of this encounter exactly once."));
            }
            let mut update = g.db.prepare_cached(
                "UPDATE encounter_zones SET sort_order=? WHERE id=? AND encounter_id=?",
            )?;
            for (i, v) in order.iter().enumerate() {
                update.execute([i as i64, number(v), id])?;
            }
        }
        _ => {
            let order = body["sortOrder"].as_i64().filter(|v| *v >= 0);
            if order.is_none() && name.is_none()
                || body.get("sortOrder").is_some() && order.is_none()
                || body.get("name").is_some() && name.is_none()
            {
                return Err(bad("Invalid zone update."));
            }
            if g.db.execute("UPDATE encounter_zones SET name=COALESCE(?,name),sort_order=COALESCE(?,sort_order) WHERE id=? AND encounter_id=?",params![name,order,zid,id])?==0{return Err(missing("Zone not found."))}
        }
    }
    Ok(200)
}
fn react(g: &Game, ctx: &ContextRoom, id: i64) -> Result<()> {
    if !ctx.core {
        return Err(missing(
            "Core Reaction Turns are unavailable in this encounter.",
        ));
    }
    let b = g.body();
    let (Some(open), Some(round), Some(2)) = (
        b["open"].as_bool(),
        b["expectedRound"].as_i64(),
        b.as_object().map(|o| o.len()),
    ) else {
        return Err(bad("Choose whether to open or close the Reaction Turn."));
    };
    if open == (round > 0) {
        return Err(reject(409, "The Reaction Turn is already in that state."));
    }
    let stale = || reject(409, "The active encounter or Reaction Turn changed.");
    let next = if open {
        round
            .checked_abs()
            .and_then(|v| v.checked_add(1))
            .ok_or_else(stale)?
    } else {
        -round
    };
    if g.db.execute(
        "UPDATE encounters SET core_reaction_round=?,updated_at=CURRENT_TIMESTAMP
        WHERE room_id=? AND id=? AND active=1 AND core_reaction_round=?",
        [next, g.room(), id, round],
    )? == 0
    {
        return Err(stale());
    }
    Ok(())
}
fn opening(g: &Game, ctx: &ContextRoom, id: i64) -> Result<u16> {
    let clear = g.method() == "DELETE";
    let mut results = &[][..];
    if !clear {
        let rule = &ctx.world.def["initiative"]["entrySave"];
        if rule.is_null() || rule == false {
            return Err(bad("This system has no opening saves."));
        }
        results = g.body()["results"]
            .as_array()
            .filter(|a| {
                a.len() <= 200
                    && a.iter()
                        .all(|v| number(&v["combatantId"]) > 0 && v["actsFirstTurn"].is_boolean())
            })
            .ok_or_else(|| bad("Invalid opening save results."))?;
    }
    g.db.execute(
        "UPDATE encounter_combatants SET acts_first_turn=NULL WHERE encounter_id=?",
        [id],
    )?;
    let mut put=g.db.prepare_cached("UPDATE encounter_combatants SET acts_first_turn=? WHERE id=? AND encounter_id=? AND kind IN ('character','hireling')")?;
    for v in results {
        put.execute(params![
            v["actsFirstTurn"] == true,
            number(&v["combatantId"]),
            id
        ])?;
    }
    Ok(if clear { 204 } else { 200 })
}
pub(super) fn write(g: &Game, ctx: &ContextRoom, id: i64) -> Result<Output> {
    let room = g.room();
    let mut status = 200;
    match g.resource().rsplit('/').next().unwrap_or_default() {
        ":encounterId" if g.method() == "DELETE" => {
            g.db.execute(
                "DELETE FROM encounters WHERE id=? AND room_id=?",
                [id, room],
            )?;
            status = 204
        }
        "activate" if g.method() == "DELETE" => {
            g.db.execute("UPDATE encounters SET active=0,core_reaction_round=-ABS(core_reaction_round),updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=?",[id,room])?;
            status = 204
        }
        "activate" => {
            if g.body()["confirm"]!=true&&let Some(name)=g.db.query_row("SELECT name FROM encounters WHERE room_id=? AND active=1 AND id<>? LIMIT 1",[room,id],|r|r.get::<_,String>(0)).optional()?{
                return Ok(Output::json(409,json!({"error":format!("Another encounter is active: {name}."),"requiresConfirmation":true})))
            }
            g.db.execute("UPDATE encounters SET active=0,core_reaction_round=-ABS(core_reaction_round) WHERE room_id=? AND active=1 AND id<>?",[room,id])?;
            g.db.execute("UPDATE encounters SET active=1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=?",[id,room])?;
        }
        "dcc-next-round" => {
            if !ctx.rounds {
                return Err(missing("Round tracking is unavailable for this encounter."));
            }
            let n = g.body()["expectedRound"]
                .as_i64()
                .filter(|n| *n > 0)
                .ok_or_else(|| bad("Choose the current round."))?;
            if g.db.execute("UPDATE encounters SET dcc_round=dcc_round+1,updated_at=CURRENT_TIMESTAMP WHERE room_id=? AND id=? AND active=1 AND dcc_round=?",[room,id,n])?==0{return Err(reject(409,"The active encounter or round changed."))}
            status = 204
        }
        "core-reaction-turn" => react(g, ctx, id)?,
        ":side" => {
            let side = g.param("side");
            ctx.valid(side)?;
            if ctx.world.def["initiative"]["sideOrder"] != "roll" {
                return Err(bad("This system uses fixed side order."));
            }
            let n = g
                .body()
                .get("initiative")
                .filter(|v| v.is_null() || v.is_i64())
                .ok_or_else(|| bad("Initiative must be an integer or null."))?;
            if g.db.execute(
                "UPDATE encounter_sides SET initiative=? WHERE encounter_id=? AND side=?",
                params![n.as_i64(), id, side],
            )? == 0
            {
                return Err(missing("Encounter side not found."));
            }
        }
        "zones" | ":zoneId" => status = zone(g, id)?,
        "opening-saves" => status = opening(g, ctx, id)?,
        _ => return settings(g, ctx, id),
    }
    ctx.response(g, id, status, json!({}))
}
