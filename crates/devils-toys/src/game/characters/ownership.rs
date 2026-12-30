//! A linked pair has a single owner. Check admission for both sheets, then
//! update both rows and any active seats before notifying other rooms.
use super::*;
use devils_rules::composition::sheets;
use rusqlite::{Transaction, TransactionBehavior::Immediate};

fn input(g: &Game, link: bool) -> Result<Value> {
    if link {
        input::parse("linked", g.body())
            .map_err(|_| bad("Choose a name and enabled linked-character mode."))
    } else {
        input::parse("character", g.body())
    }
}
fn insert(
    g: &Game,
    world: &World,
    name: &Value,
    owner: Option<i64>,
    pool: Option<i64>,
    sheet: &Value,
    rules: &Value,
) -> Result<i64> {
    g.db.execute("INSERT INTO characters (system,owner_account_id,pool_room_id,origin_room_id,created_by,name,sheet_json,rule_context_json) VALUES (?,?,?,?,?,?,?,?)",params![world.def["id"].as_str(),owner,pool,g.room(),g.user.id,name.as_str(),sheet.to_string(),rules.get("context").map(Value::to_string)])?;
    Ok(g.db.last_insert_rowid())
}
pub(super) fn create(g: &mut Game, world: &World, role: &str) -> Result<Output> {
    let data = input(g, false)?;
    let unassigned = data["unassigned"] == true;
    if unassigned && role != "gm" {
        return Err(reject(
            403,
            "Only the room GM can create an unassigned character.",
        ));
    }
    let initial = if data["dccFunnel"] == true
        || ["dccManual", "dccAlignment", "dccBuildLevel"]
            .iter()
            .any(|k| data.get(k).is_some())
    {
        funnel::start(g, world, role, &data)?
    } else if data["coreHero"].is_object() {
        core::new_sheet(g, world, &data)?
    } else {
        data["sheet"].clone()
    };
    let (mut sheet, rules) = world.initial(&initial, &data["ruleContext"])?;
    if sheet.is_null() {
        return Ok(Output::json(
            409,
            json!({"error":"Enable this character’s required rules before creating it.","missingModules":rules["missingModules"]}),
        ));
    }
    let draft = if data["startCreation"] == true {
        let definition = world.creation()?;
        if unassigned
            || !definition.is_object()
            || initial.as_object().is_none_or(|obj| !obj.is_empty())
        {
            return Err(bad("Start the builder with a new character."));
        }
        Some(devils_rules::creation::ledger::initial(
            world.def["id"].as_str().context("Missing system")?,
            &definition,
        ))
    } else {
        None
    };
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    reservations::initial(g, world, g.room(), &mut sheet, &initial)?;
    let id = insert(
        g,
        world,
        &data["name"],
        (!unassigned).then_some(g.user.id),
        unassigned.then(|| g.room()),
        &sheet,
        &rules,
    )?;
    if let Some(draft) = draft {
        tx.execute(
            "UPDATE characters SET creation_json=? WHERE id=?",
            params![draft.to_string(), id],
        )?;
    }
    if role == "player" {
        tx.execute("UPDATE memberships SET active_character_id=? WHERE room_id=? AND account_id=? AND active_character_id IS NULL",[id,g.room(),g.user.id])?;
    }
    let new = row(g, id)?;
    let body = read::describe(g, world, &new)?;
    tx.commit()?;
    changed(g, &new)?;
    Ok(Output::json(201, json!({"character":body})))
}
fn pair(link: &Value, id: i64) -> Vec<i64> {
    match (
        link["real_character_id"].as_i64(),
        link["avatar_character_id"].as_i64(),
    ) {
        (Some(a), Some(b)) => vec![a, b],
        _ => vec![id],
    }
}
fn require_home(g: &Game, ids: &[i64], action: &str) -> Result<()> {
    let mut q = g.db.prepare_cached(&format!(
        "SELECT EXISTS(SELECT 1 FROM characters c WHERE c.id=? AND {HOME_ROOM}=?)"
    ))?;
    for &id in ids {
        if !q.query_row([id, g.room()], |row| row.get::<_, bool>(0))? {
            return Err(reject(
                403,
                format!("Only the home room can {action} a character."),
            ));
        }
    }
    Ok(())
}

pub(super) fn transfer(g: &Game, world: &World, role: &str, claim: bool) -> Result<Output> {
    let room = g.room();
    let id = g.id("characterId");
    if claim && role != "player" {
        return Err(reject(403, "Only players can claim pool characters."));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let link = links::read(&tx, id)?.unwrap_or_default();
    let ids = pair(&link, id);
    let original = if claim {
        let original=api::rows(&tx,"SELECT * FROM characters WHERE id=? AND system=? AND owner_account_id IS NULL AND pool_room_id=?",params![id,world.def["id"].as_str(),room])?.pop().ok_or_else(||reject(409,"That character is no longer available to claim."))?;
        if let Some(reason) = world.admission(&original, &link) {
            return Err(reject(409, reason));
        }
        if reservations::field(&world.def).is_some() {
            reservations::verify(g, world, room, id, &world.sheet(g, &original, &link)?)?;
        }
        for &other in &ids {
            if other == id {
                continue;
            }
            let linked=api::rows(&tx,"SELECT * FROM characters WHERE id=? AND owner_account_id IS NULL AND pool_room_id=?",[other,room])?.pop();
            let Some(linked) = linked.filter(|v| world.admission(v, &link).is_none()) else {
                return Err(reject(
                    409,
                    "Both linked sheets must be available and compatible before claiming them.",
                ));
            };
            if reservations::field(&world.def).is_some() {
                reservations::verify(g, world, room, other, &world.sheet(g, &linked, &link)?)?;
            }
        }
        for other in ids {
            if tx.execute("UPDATE characters SET owner_account_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND owner_account_id IS NULL AND pool_room_id=?",[g.user.id,other,room])?!=1{
                return Err(reject(409,"That character was just claimed by someone else."))
            }
        }
        tx.execute(
            "UPDATE memberships SET active_character_id=? WHERE room_id=? AND account_id=?",
            [id, room, g.user.id],
        )?;
        original
    } else {
        if role != "gm" || !visible(g, room, id, role, true)? {
            return Err(reject(403, "Only the room GM can unassign characters."));
        }
        require_home(g, &ids, "unassign")?;
        let original = row(g, id)?;
        for &other in &ids {
            if other != id && !visible(g, room, other, role, true)? {
                return Err(reject(
                    409,
                    "Both linked sheets must be compatible before unassigning them.",
                ));
            }
        }
        for other in ids {
            tx.execute(
                "UPDATE memberships SET active_character_id=NULL WHERE active_character_id=?",
                [other],
            )?;
            tx.execute("UPDATE characters SET owner_account_id=NULL,pool_room_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[room,other])?;
        }
        original
    };
    let new = row(g, id)?;
    let mut result = json!({"character":read::describe(g,world,&new)?});
    if claim {
        result["activeCharacterId"] = json!(id)
    }
    tx.commit()?;
    changed(g, &original)?;
    changed(g, &new)?;
    Ok(Output::ok(result))
}
pub(super) fn delete(g: &Game, role: &str) -> Result<Output> {
    let id = g.id("characterId");
    if !visible(g, g.room(), id, role, true)? {
        return Err(missing("Character not found."));
    }
    if role != "gm" {
        return Err(reject(403, "Only the room GM can delete a character."));
    }
    let link = links::read(g.db, id)?.unwrap_or_default();
    require_home(g, &pair(&link, id), "delete")?;
    if g.body()["confirmation"] != "DELETE" {
        return Err(bad("Type DELETE to confirm."));
    }
    remove(g, id, row(g, id)?)
}

// Discarding a new draft is independent of the GM's delete operation.
// Never remove a linked, completed or previously existing character here.
pub(super) fn discard(g: &mut Game) -> Result<Output> {
    let id = g.id("characterId");
    let role = g
        .role(g.room())?
        .ok_or_else(|| missing("Character not found."))?;
    if !visible(g, g.room(), id, &role, true)? {
        return Err(missing("Character not found."));
    }
    let current = row(g, id)?;
    if current["owner_account_id"] != g.user.id {
        return Err(reject(403, "Only your own draft can be discarded."));
    }
    if g.body()["discard"] != true {
        return Err(bad("Confirm that you want to discard this draft."));
    }
    if read::stale(
        &World::new(g)?.def,
        &current,
        g.body(),
        &read::revision(&current),
    ) {
        return Err(reject(
            409,
            "The draft changed. Reopen it before discarding.",
        ));
    }
    let world = World::new(g)?;
    let draft = devils_rules::creation::ledger::read(
        &world.def["characterCreation"],
        current["system"].as_str().unwrap_or_default(),
        &current["creation_json"],
    );
    let sheet = group::sheet(&current);
    let unfinished = world.def["dccAdvancement"].is_object()
        && (save::truthy(&sheet["dccPendingAlignment"])
            || matches!(sheet["dccBuildLevel"].as_i64(), Some(0..=2)));
    if links::read(g.db, id)?.is_some()
        || (!unfinished && draft.is_none_or(|d| d["existingCharacter"] == true))
    {
        return Err(reject(
            409,
            "This character is no longer an unfinished draft. Reopen the sheet to check it.",
        ));
    }
    remove(g, id, current)
}

fn remove(g: &Game, id: i64, original: Value) -> Result<Output> {
    crate::uploads::edit(&g.r, |files| {
        g.db.execute(
            "UPDATE memberships SET active_character_id=NULL WHERE active_character_id=?",
            [id],
        )?;
        links::detach(g.db, id)?;
        g.db.execute("DELETE FROM characters WHERE id=?", [id])?;
        if let Some(name) = original["portrait_stored_name"].as_str() {
            files.remove(name)?
        }
        Ok(())
    })?;
    changed(g, &original)?;
    Ok(Output::empty(204))
}
pub(super) fn check_shared(
    keys: &Value,
    reference: &Value,
    effective: &Value,
    creating: bool,
) -> Result<()> {
    for key in list(keys) {
        if !sheets::fields(reference)
            .find(|v| v["key"] == *key)
            .is_some_and(|expected| {
                sheets::fields(effective).any(|v| v["key"] == *key && v["kind"] == expected["kind"])
            })
        {
            if !creating {
                return Err(reject(
                    409,
                    format!("The linked sheet must keep its shared field {key}."),
                ));
            }
            return Err(reject(
                409,
                format!(
                    "Both sheets must keep the shared field \"{}\".",
                    key.as_str().unwrap_or_default()
                ),
            ));
        }
    }
    Ok(())
}
pub(super) fn attach(g: &Game, world: &World, role: &str) -> Result<Output> {
    let id = g.id("characterId");
    if !visible(g, g.room(), id, role, true)? {
        return Err(missing("Character not found."));
    }
    let data = input(g, true)?;
    let selected = list(&world.state["characterLinks"])
        .iter()
        .find(|v| v["modeId"] == data["modeId"])
        .ok_or_else(|| {
            reject(
                409,
                "This room does not enable that linked-character play mode.",
            )
        })?;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if links::read(&tx, id)?.is_some() {
        return Err(reject(409, "This character already has a linked sheet."));
    }
    let mut source = row(g, id)?;
    if source["creation_json"]
        .as_str()
        .is_some_and(|s| !s.is_empty())
    {
        return Err(reject(
            409,
            "Finish character creation before adding a linked sheet.",
        ));
    }
    let mut context = if data["ruleContext"].is_null() {
        world.fresh()?
    } else {
        data["ruleContext"].clone()
    };
    let modules = context["modules"]
        .as_array_mut()
        .context("Missing character modules")?;
    if !modules.contains(&selected["moduleId"]) {
        modules.push(selected["moduleId"].clone())
    }
    assign(
        &mut context["resolutions"],
        &selected["characterResolutions"],
    )?;
    let (mut avatar, rules) = world.initial(&data["sheet"], &context)?;
    if avatar.is_null() {
        return Err(reject(
            409,
            "Enable this linked character’s required rules first.",
        ));
    }
    let mut real = world.sheet(g, &source, &Value::Null)?;
    let real_rules = world.rules(&source, &real, &Value::Null, None)?;
    let keys = &selected["sharedFields"];
    for effective in [&real_rules["sheetDefinition"], &rules["sheetDefinition"]] {
        check_shared(keys, &world.def["characterSheet"], effective, true)?;
    }
    let mut shared = json!({});
    for key in api::strings(keys) {
        let entries = sheets::fields(&rules["sheetDefinition"])
            .any(|v| v["key"] == key && v["kind"] == "entries");
        shared[&key] = real
            .as_object_mut()
            .context("Expected a real sheet")?
            .remove(&key)
            .filter(|v| !v.is_null())
            .unwrap_or_else(|| if entries { json!([]) } else { json!("") });
        avatar
            .as_object_mut()
            .context("Expected an avatar")?
            .remove(&key);
    }
    reservations::initial(g, world, g.room(), &mut avatar, &data["sheet"])?;
    let next = insert(
        g,
        world,
        &data["name"],
        source["owner_account_id"].as_i64(),
        source["pool_room_id"].as_i64(),
        &avatar,
        &rules,
    )?;
    tx.execute("INSERT INTO character_links (real_character_id,avatar_character_id,module_id,mode_id,mode_value,label,shared_fields_json,shared_json) VALUES (?,?,?,?,?,?,?,?)",params![id,next,selected["moduleId"].as_str(),selected["modeId"].as_str(),selected["modeValue"].as_str(),selected["label"].as_str(),keys.to_string(),shared.to_string()])?;
    source["sheet_json"] = json!(real.to_string());
    tx.execute(
        "UPDATE characters SET sheet_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
        params![source["sheet_json"].as_str(), id],
    )?;
    let result = json!({"character":read::describe(g,world,&source)?,"linkedCharacter":read::describe(g,world,&row(g,next)?)?});
    tx.commit()?;
    changed(g, &source)?;
    Ok(Output::json(201, result))
}
