//! Combatants refer to an existing character, hireling or NPC. The NPC
//! snapshot and any template it needs are inserted in the same transaction.
use super::*;
fn validate(def: &Value, stats: &Value) -> Result<()> {
    let issues = devils_rules::npcs::issues(&def["npcStatblock"], stats);
    if let Some(reason) = issues
        .as_object()
        .and_then(|v| v.values().next())
        .and_then(Value::as_str)
    {
        return Err(bad(reason));
    }
    Ok(())
}
fn unknown() -> anyhow::Error {
    missing("Combatant not found.")
}
fn no_character() -> anyhow::Error {
    missing("Character not found.")
}
fn denied() -> anyhow::Error {
    reject(403, "Only the room GM can manage encounters.")
}
fn npc(g: &Game, ctx: &ContextRoom, b: &Value) -> Result<(String, i64, Value)> {
    let preferred = b["name"].as_str();
    if let Some(new) = b.get("newNpc") {
        validate(&ctx.world.def, &new["statblock"])?;
        let name = text(&new["name"]);
        g.db.execute("INSERT INTO custom_npcs(room_id,created_by,name,notes,statblock_json) VALUES(?,?,?,?,?)",
            params![g.room(),g.user.id,name,text(&new["notes"]),new["statblock"].to_string()])?;
        return Ok((
            name.to_owned(),
            g.db.last_insert_rowid(),
            new["statblock"].clone(),
        ));
    }
    if let Some(id) = b["npcId"].as_i64() {
        let source=api::rows(g.db,"SELECT name,notes,statblock_json,catalog_key FROM custom_npcs WHERE id=? AND room_id=?",[id,g.room()])?.pop().ok_or_else(||missing("Custom NPC not found."))?;
        let name = preferred.unwrap_or_else(|| text(&source["name"]));
        let stats = npcs::fields(&source["statblock_json"]);
        let key = source["catalog_key"].as_str().filter(|v| !v.is_empty());
        let id = if let Some(key) = key {
            if !library::npcs(g, &ctx.world.def, &ctx.world.state)?
                .iter()
                .any(|v| library::npc_key(v) == key)
            {
                return Err(missing("NPC template is unavailable in this room."));
            }
            npcs::spawn(g, name, text(&source["notes"]), &stats.to_string(), key)?
        } else {
            id
        };
        return Ok((name.to_owned(), id, stats));
    }
    let entry = npcs::select(
        g,
        &ctx.world.def,
        b["catalogId"].as_str(),
        b["catalogName"].as_str(),
    )?
    .ok_or_else(|| missing("Built-in bestiary entry not found."))?;
    let name = preferred.unwrap_or_else(|| text(&entry["name"]));
    let stats = &entry["statblock"];
    let npc = npcs::spawn(
        g,
        name,
        text(&entry["markdown"]),
        &stats.to_string(),
        text(&entry["catalogKey"]),
    )?;
    Ok((name.to_owned(), npc, stats.clone()))
}
pub(super) fn add(g: &Game, ctx: &ContextRoom, id: i64) -> Result<(Output, bool)> {
    let b = parse(g, "combatantAdd", None, "Invalid combatant.")?;
    let kind = text(&b["kind"]);
    let sides = ctx.sides();
    let party = sides
        .iter()
        .find(|s| s["id"] == "party")
        .or_else(|| sides.first());
    let enemy = sides
        .iter()
        .find(|s| s["id"] == "enemies")
        .or_else(|| sides.iter().find(|s| Some(*s) != party))
        .or(party);
    let side = b["side"]
        .as_str()
        .or_else(|| {
            if kind == "npc" { enemy } else { party }?
                .get("id")?
                .as_str()
        })
        .unwrap_or_default();
    ctx.valid(side)?;
    if kind == "character" && !b["characterId"].is_i64() {
        return Err(bad("Choose a character."));
    }
    if kind == "hireling" && !b["hirelingId"].is_i64() {
        return Err(bad("Choose a hireling."));
    }
    let sources = [
        b["npcId"].is_i64(),
        b["catalogId"].is_string() || b["catalogName"].is_string(),
        b["newNpc"].is_object(),
    ];
    if sources.iter().filter(|v| **v).count() != usize::from(kind == "npc") {
        return Err(bad("Choose one NPC source."));
    }
    let (mut character_id, mut hireling_id, mut npc_id, mut stats) = (None, None, None, json!({}));
    let name = match kind {
        "character" => {
            let cid = number(&b["characterId"]);
            if !characters::visible(g, g.room(), cid, &ctx.role, false)? {
                return Err(no_character());
            }
            if side == "enemies" {
                return Err(bad("Characters must be on the party side."));
            }
            character_id = Some(cid);
            let v = characters::row(g, cid)?;
            b["name"]
                .as_str()
                .unwrap_or_else(|| text(&v["name"]))
                .to_owned()
        }
        "hireling" => {
            let hid = number(&b["hirelingId"]);
            let v = group::row(g, "group_hirelings", hid)?
                .ok_or_else(|| missing("Hireling not found."))?;
            if side == "enemies" {
                return Err(bad("Hirelings must be on the party side."));
            }
            hireling_id = Some(hid);
            b["name"]
                .as_str()
                .or_else(|| v["name"].as_str())
                .unwrap_or("Hireling")
                .to_owned()
        }
        _ => {
            let (name, who, snapshot) = npc(g, ctx, &b)?;
            npc_id = Some(who);
            stats = snapshot;
            name
        }
    };
    let key = text(&ctx.world.def["npcStatblock"]["hitPointsKey"]);
    let hp = stats[key].as_f64();
    let result=g.db.execute("INSERT INTO encounter_combatants(encounter_id,kind,character_id,npc_id,hireling_id,name,side,sort_order,hp_current,hp_max,statblock_json)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)",params![id,kind,character_id,npc_id,hireling_id,name,side,number(&b["sortOrder"]),hp,hp,stats.to_string()]);
    if result
        .as_ref()
        .err()
        .and_then(|e| e.sqlite_error())
        .is_some_and(|e| e.extended_code.get() == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE)
    {
        return Err(reject(
            409,
            "That character or hireling is already in this encounter.",
        ));
    }
    result?;
    let data = json!({"combatantId":g.db.last_insert_rowid()});
    Ok((ctx.response(g, id, 201, data)?, b["newNpc"].is_object()))
}
pub(super) fn delete(g: &Game, id: i64) -> Result<Output> {
    if g.db.execute("DELETE FROM encounter_combatants WHERE id=? AND encounter_id IN(SELECT id FROM encounters WHERE id=? AND room_id=?)",
        [g.id("combatantId"),id,g.room()])?==0{return Err(unknown())}
    Ok(Output::empty(204))
}

fn sheet(g: &Game, ctx: &ContextRoom, id: i64) -> Result<Value> {
    if !characters::visible(g, g.room(), id, &ctx.role, true)? {
        return Err(no_character());
    }
    let mut character = characters::public(g, &ctx.world, &characters::row(g, id)?)?;
    Ok(if character["sheetDefinition"].is_object() {
        character["sheetDefinition"].take()
    } else {
        ctx.world.def["characterSheet"].clone()
    })
}
fn check_player(g: &Game, ctx: &ContextRoom, row: &Value, b: &Value) -> Result<()> {
    let keys = b.as_object().context("Missing update")?;
    let kind = text(&row["kind"]);
    let movement =
        keys.len() == 1 && (keys.contains_key("zoneId") || keys.contains_key("mapPosition"));
    if kind == "npc"
        || kind == "hireling" && !movement
        || keys.keys().any(|k| {
            !matches!(
                k.as_str(),
                "hpCurrent"
                    | "resourceValues"
                    | "attributes"
                    | "zoneId"
                    | "mapPosition"
                    | "criticalDamage"
            )
        })
    {
        return Err(denied());
    }
    if kind == "character"
        && !characters::visible(g, g.room(), number(&row["character_id"]), &ctx.role, true)?
    {
        return Err(no_character());
    }
    Ok(())
}
fn edit_npc(g: &Game, ctx: &ContextRoom, row: &Value, b: &Value) -> Result<()> {
    let def = &ctx.world.def;
    let alone = row["kind"] == "npc" && b.as_object().is_some_and(|m| m.len() == 1);
    let id = number(&row["id"]);
    let mut stats = npcs::fields(&row["statblock_json"]);
    if let Some(edit) = b.get("npcEdit") {
        if !alone || def["id"] != "outgunned" {
            return Err(bad("Choose an Outgunned NPC to edit."));
        }
        let fields = &edit["fields"];
        validate(def, fields)?;
        let max = &fields["grit"];
        let current = &edit["current"];
        if max.is_null() != current.is_null()
            || (!max.is_null()
                && (!max.as_u64().is_some_and(|n| n <= 9_007_199_254_740_991)
                    || number(current) > number(max)))
        {
            return Err(bad("Current Grit must be between zero and total Grit."));
        }
        if row["name"] != edit["originalName"]
            || row["hp_current"] != edit["originalCurrent"]
            || serde_json::to_vec(&stats)? != serde_json::to_vec(&edit["originalFields"])?
        {
            return Err(reject(
                409,
                "This NPC changed. Reopen its sheet to edit the latest values.",
            ));
        }
        g.db.execute("UPDATE encounter_combatants SET name=?,hp_current=?,hp_max=?,statblock_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
            params![text(&edit["name"]),current.as_i64(),max.as_i64(),fields.to_string(),id])?;
    } else {
        let change = &b["statblockText"];
        if !alone
            || !list(&def["npcStatblock"]["fields"]).iter().any(|f| {
                f["kind"] == "text" && f["editableInEncounter"] == true && f["key"] == change["key"]
            })
        {
            return Err(bad("This NPC field cannot be edited here."));
        }
        stats[text(&change["key"])] = change["value"].clone();
        g.db.execute(
            "UPDATE encounter_combatants SET statblock_json=? WHERE id=?",
            params![stats.to_string(), id],
        )?;
    }
    Ok(())
}
fn scores(g: &Game, ctx: &ContextRoom, row: &Value, b: &Value) -> Result<Value> {
    use devils_rules::gear;
    let def = &ctx.world.def;
    let kind = text(&row["kind"]);
    let cid = number(&row["character_id"]);
    if let Some(values) = b.get("resourceValues") {
        if kind != "character" || !b.as_object().is_some_and(|m| m.len() == 1) {
            return Err(bad(
                "Update character resources separately from encounter details.",
            ));
        }
        let available = gear::resources(&sheet(g, ctx, cid)?, &Value::Null);
        if values
            .as_object()
            .into_iter()
            .flat_map(|m| m.keys())
            .any(|k| !list(&available).iter().any(|v| v["field"]["key"] == *k))
        {
            return Err(bad("This Hero does not offer that encounter resource."));
        }
        return Ok(values.clone());
    }
    if let Some(side) = b["side"].as_str() {
        ctx.valid(side)?
    }
    if let Some(zid) = b["zoneId"].as_i64()
        && !g.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM encounter_zones WHERE id=? AND encounter_id=?)",
            [zid, number(&row["encounter_id"])],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(missing("Zone not found."));
    }
    let mut patch = json!({});
    let damage = &def["attributeDamage"];
    let base = if kind == "hireling" {
        &def["groupPage"]["hirelings"]["sheet"]
    } else {
        &def["characterSheet"]
    };
    if let Some(attrs) = b["attributes"].as_object() {
        if !damage.is_object() {
            return Err(bad("This system does not track attribute damage."));
        }
        for (id, value) in attrs {
            let attr = list(&damage["attributes"])
                .iter()
                .find(|a| a["id"] == *id)
                .ok_or_else(|| bad("Unknown attribute."))?;
            let key = text(
                &attr[if kind == "npc" {
                    "statblockKey"
                } else {
                    "currentKey"
                }],
            );
            if key.is_empty() || kind != "npc" && !gear::fields(base).any(|f| f["key"] == key) {
                return Err(bad(format!(
                    "Nothing here records {}.",
                    text(&attr["label"])
                )));
            }
            patch[key] = value.clone()
        }
    }
    if let Some(v) = b.get("criticalDamage") {
        let key = damage["criticalDamage"]["key"]
            .as_str()
            .ok_or_else(|| bad("This system does not track critical damage."))?;
        patch[key] = v.clone()
    }
    if kind != "npc"
        && let Some(v) = b.get("hpCurrent")
    {
        let effective;
        let fields = if kind == "character" {
            effective = sheet(g, ctx, cid)?;
            &effective
        } else {
            base
        };
        if !gear::fields(fields).any(|f| f["key"] == "hpCurrent") {
            return Err(bad(format!("This system has no {kind} HP field.")));
        }
        patch["hpCurrent"] = v.clone()
    }
    Ok(patch)
}
fn apply(db: &Connection, row: &Value, b: &Value) -> Result<()> {
    if b.get("resourceValues").is_some() {
        return Ok(());
    }
    let has = |k: &str| b.get(k).is_some();
    let point = &b["mapPosition"];
    if db.execute("UPDATE encounter_combatants SET name=COALESCE(?,name),side=COALESCE(?,side),
        initiative=CASE WHEN ? THEN ? ELSE initiative END, acts_first_turn=CASE WHEN ? THEN ? ELSE acts_first_turn END,
        sort_order=COALESCE(?,sort_order),included=COALESCE(?,included),conditions=COALESCE(?,conditions),
        hp_current=CASE WHEN kind='npc' AND ? THEN ? ELSE hp_current END,
        zone_id=CASE WHEN ? THEN ? ELSE zone_id END, map_x=CASE WHEN ? THEN ? ELSE map_x END,map_y=CASE WHEN ? THEN ? ELSE map_y END,
        updated_at=CURRENT_TIMESTAMP WHERE id=? AND encounter_id=?",
        params![b["name"].as_str(),b["side"].as_str(),has("initiative"),b["initiative"].as_i64(),has("actsFirstTurn"),
        b["actsFirstTurn"].as_bool(),b["sortOrder"].as_i64(),b["included"].as_bool(),b["conditions"].as_str(),has("hpCurrent"),
        b["hpCurrent"].as_i64(),has("zoneId"),b["zoneId"].as_i64(),has("mapPosition"),point["x"].as_f64(),has("mapPosition"),
        point["y"].as_f64(),number(&row["id"]),number(&row["encounter_id"])])?==0{return Err(unknown())}
    Ok(())
}

pub(super) fn patch(g: &mut Game, ctx: &ContextRoom, id: i64) -> Result<Output> {
    ctx.row(g, id)?;
    let row = api::rows(
        g.db,
        "SELECT * FROM encounter_combatants WHERE id=? AND encounter_id=?",
        [g.id("combatantId"), id],
    )?
    .pop()
    .ok_or_else(unknown)?;
    let b = parse(g, "combatantPatch", None, "Invalid combatant update.")?;
    if !ctx.gm() {
        check_player(g, ctx, &row, &b)?;
    }
    if b.get("npcEdit").is_some() || b.get("statblockText").is_some() {
        let tx = Transaction::new_unchecked(g.db, Immediate)?;
        edit_npc(g, ctx, &row, &b)?;
        tx.commit()?;
    } else {
        let patch = scores(g, ctx, &row, &b)?;
        let has_scores = patch.as_object().is_some_and(|m| !m.is_empty());
        if row["kind"] == "character" && has_scores {
            // Persist the positions inside the sheet writer's transaction.
            // A failed map update must never charge the sheet anyway.
            characters::update(
                g,
                &ctx.world,
                &ctx.role,
                number(&row["character_id"]),
                json!({"sheetPatch":patch}),
                |db| apply(db, &row, &b),
            )?;
        } else {
            let tx = Transaction::new_unchecked(g.db, Immediate)?;
            let hireling = has_scores && row["kind"] == "hireling";
            if hireling {
                let hid = number(&row["hireling_id"]);
                let mut state = group::sheet(
                    &group::row(g, "group_hirelings", hid)?
                        .ok_or_else(|| missing("Hireling not found."))?,
                );
                merge(&mut state, &patch)?;
                g.db.execute("UPDATE group_hirelings SET sheet_json=?,revision=revision+1,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![state.to_string(),hid])?;
            } else if has_scores {
                let mut fields = npcs::fields(&row["statblock_json"]);
                for key in patch.as_object().into_iter().flat_map(|o| o.keys()) {
                    let max = format!("{key}Max");
                    if fields.get(&max).is_none() && fields[key].is_number() {
                        fields[max] = fields[key].clone()
                    }
                }
                merge(&mut fields, &patch)?;
                g.db.execute(
                    "UPDATE encounter_combatants SET statblock_json=? WHERE id=?",
                    params![fields.to_string(), number(&row["id"])],
                )?;
            }
            apply(g.db, &row, &b)?;
            tx.commit()?;
            if hireling {
                g.send("room", g.room(), json!(ServerEvent::GroupUpdated))
            }
        }
    }
    changed(g);
    ctx.response(g, id, 200, json!({}))
}
