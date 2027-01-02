//! Only declared, public choices on admitted sheets reserve a place in the room.
use super::*;
use devils_rules::creation::ledger;
use std::collections::HashSet;

pub(super) fn packet(d: &Value) -> Option<(&str, &str)> {
    let creation = &d["characterCreation"];
    let step = creation["packetGuide"]["packetStep"].as_str()?;
    let field =
        list(&creation["steps"]).iter().find(|s| s["id"] == step)?["into"]["field"].as_str()?;
    Some((step, field))
}
pub(in crate::game) fn field(d: &Value) -> Option<&str> {
    if let Some(rule) = d.get("classReservation") {
        return rule["field"]
            .as_str()
            .filter(|_| rule["exclusive"] != false);
    }
    packet(d)
        .map(|(_, k)| k)
        .filter(|_| d["characterCreation"]["packetGuide"]["exclusive"] == true)
}
fn allowed(g: &Request, sys: &System, world: &World, key: &str) -> Result<HashSet<String>> {
    let d = &world.def;
    if let Some(rule) = d.get("classReservation") {
        if let Some(names) = rule.get("values") {
            return Ok(api::strings(names).into_iter().collect());
        }
        return Ok(
            devils_rules::composition::sheets::fields(&d["characterSheet"])
                .filter(|f| f["key"] == key)
                .flat_map(|f| list(&f["options"]))
                .filter_map(|o| o["value"].as_str().map(str::to_owned))
                .collect(),
        );
    }
    let definition =
        builder::system_book(g, sys, world, None)?.definition(world.creation()?.as_ref());
    Ok(list(&definition["steps"])
        .iter()
        .filter(|s| s["step"]["id"] == d["characterCreation"]["packetGuide"]["packetStep"])
        .flat_map(|s| list(&s["options"]))
        .filter_map(|o| o["name"].as_str().map(str::to_owned))
        .collect())
}
fn owners(g: &Request, id: i64, key: &str) -> Result<Vec<i64>> {
    if id > 0
        && let Some(link) = links::read(g.db, id)?
        && group_shared(&link, key)?
    {
        return Ok(vec![
            link["real_character_id"]
                .as_i64()
                .context("Missing owner")?,
            link["avatar_character_id"]
                .as_i64()
                .context("Missing avatar")?,
        ]);
    }
    Ok(vec![id])
}
fn group_shared(link: &Value, key: &str) -> Result<bool> {
    let keys: Vec<String> = serde_json::from_str(
        link["shared_fields_json"]
            .as_str()
            .context("Missing shared fields")?,
    )?;
    Ok(keys.iter().any(|k| k == key))
}
// Called before inserting membership under the same write transaction.
pub(in crate::game) fn admit(g: &Game, room: i64, account: i64) -> Result<()> {
    let rows=api::rows(g.db,&format!("SELECT c.* FROM characters c JOIN ({}) link ON link.character_id=c.id JOIN rooms r ON r.id=link.room_id
 WHERE r.id=?1 AND c.owner_account_id=?2 AND r.system=c.system AND c.pool_room_id IS NULL AND NOT EXISTS
 (SELECT 1 FROM memberships WHERE room_id=?1 AND account_id=?2)",roster::LINKS),params![room,account])?;
    if rows.is_empty() {
        return Ok(());
    }
    let world = World::for_room(g.db, g.registry, room)?;
    let Some(key) = field(&world.def) else {
        return Ok(());
    };
    let sys = g
        .registry
        .registered(world.def["id"].as_str().context("Missing system")?)?;
    let allowed = allowed(g, sys, &world, key)?;
    let mut taken = occupied(g, &world, room, 0)?;
    let mut seen = HashSet::new();
    for row in rows {
        let id = row["id"].as_i64().context("Missing character ID")?;
        let link = links::read(g.db, id)?.unwrap_or_default();
        if world.admission(&row, &link).is_some() || !seen.insert(owners(g, id, key)?[0]) {
            continue;
        }
        let sheet = world.sheet(g, &row, &link)?;
        if let Some(name) = sheet[key].as_str().filter(|n| allowed.contains(*n)) {
            if taken.iter().any(|(k, _)| k == name) {
                return Err(reject(
                    409,
                    "A returning character's choice is already in the cast.",
                ));
            }
            taken.push((name.into(), "Taken"));
        }
    }
    Ok(())
}
struct Claim {
    owner: i64,
    name: String,
    draft: bool,
}

// Read the same admitted sheets for the picker and for a staged replacement.
// A linked pair that shares the field represents a single reservation.
fn claims(
    g: &Request,
    sys: &System,
    world: &World,
    room: i64,
    id: i64,
    key: &str,
) -> Result<Vec<Claim>> {
    let allowed = allowed(g, sys, world, key)?;
    let skip = owners(g, id, key)?;
    let system = sys.id.as_str();
    let rows=api::rows(g.db,&format!("SELECT c.* FROM characters c
        JOIN ({}) link ON link.character_id=c.id
        WHERE link.room_id=?1 AND c.system=?2 AND c.id<>?3 AND
        (c.pool_room_id=?1 OR c.owner_account_id IN (SELECT account_id FROM memberships WHERE room_id=?1))",roster::LINKS),params![room,system,id])?;
    let mut result = vec![];
    for row in rows {
        let who = row["id"].as_i64().context("Missing ID")?;
        if skip.contains(&who) {
            continue;
        }
        let link = links::read(g.db, who)?.unwrap_or_default();
        let sheet = world.sheet(g, &row, &link)?;
        let Some(name) = sheet[key].as_str() else {
            continue;
        };
        if !allowed.contains(name) {
            continue;
        }
        if world.admission(&row, &link).is_some() {
            continue;
        }
        let draft = ledger::read(
            &world.def["characterCreation"],
            system,
            &row["creation_json"],
        )
        .is_some();
        let owner = if !link.is_null() && group_shared(&link, key)? {
            link["real_character_id"]
                .as_i64()
                .context("Missing owner")?
        } else {
            who
        };
        result.push(Claim {
            owner,
            name: name.into(),
            draft,
        });
    }
    Ok(result)
}

/// Validate against the staged books and upgraded room configuration before commit.
pub(crate) fn check_reservation_upgrade(r: &Request, sys: &System) -> Result<()> {
    let Some(key) = field(&sys.definition) else {
        return Ok(());
    };
    let label = sys.definition["classReservation"]["label"]
        .as_str()
        .unwrap_or("Choice");
    let mut rooms = r.db.prepare("SELECT id,name FROM rooms WHERE system=?")?;
    let rows = rooms.query_map([&sys.id], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (room, name) = row?;
        let world = World {
            def: sys.definition.clone(),
            state: composition::current(r.db, &sys.definition, room)?,
        };
        let mut taken = std::collections::HashMap::new();
        for claim in claims(r, sys, &world, room, 0, key)? {
            if let Some(owner) = taken.insert(claim.name.clone(), claim.owner)
                && owner != claim.owner
            {
                return Err(bad(format!(
                    r#"Resolve duplicate {label} "{}" in room "{name}" before installing this update."#,
                    claim.name
                )));
            }
        }
    }
    Ok(())
}

fn occupied(g: &Game, world: &World, room: i64, id: i64) -> Result<Vec<(String, &'static str)>> {
    let Some(key) = field(&world.def) else {
        return Ok(vec![]);
    };
    let sys = g
        .registry
        .registered(world.def["id"].as_str().context("Missing system")?)?;
    let mut result: Vec<(String, &'static str)> = vec![];
    for Claim { name, draft, .. } in claims(g, sys, world, room, id, key)? {
        if let Some((_, status)) = result.iter_mut().find(|(key, _)| *key == name) {
            if !draft {
                *status = "Taken"
            }
        } else {
            result.push((name, if draft { "In progress" } else { "Taken" }));
        }
    }
    Ok(result)
}

pub(super) fn query(g: &Game, world: &World, role: &str, raw: &Value) -> Result<Output> {
    let id = raw
        .as_str()
        .and_then(|s| s.parse::<i64>().ok())
        .ok_or_else(|| missing("Character not found."))?;
    if !visible(g, g.room(), id, role, true)? {
        return Err(missing("Character not found."));
    }
    Ok(Output::ok(
        json!({"occupied":occupied(g,world,g.room(),id)?}),
    ))
}

pub(in crate::game) fn initial(
    g: &Game,
    world: &World,
    room: i64,
    sheet: &mut Value,
    provided: &Value,
) -> Result<()> {
    if let Some(key) = field(&world.def)
        && let Some(name) = sheet[key].as_str().filter(|s| !s.is_empty())
        && occupied(g, world, room, 0)?.iter().any(|(k, _)| k == name)
    {
        if provided.get(key).is_some() {
            return Err(conflict(world));
        }
        sheet[key] = json!("");
    }
    Ok(())
}
fn conflict(world: &World) -> anyhow::Error {
    reject(
        409,
        format!(
            "{} already taken in this room.",
            world.def["classReservation"]["label"]
                .as_str()
                .unwrap_or("Choice")
        ),
    )
}
pub(in crate::game) fn verify(
    g: &Game,
    world: &World,
    room: i64,
    id: i64,
    sheet: &Value,
) -> Result<()> {
    if let Some(key) = field(&world.def)
        && let Some(name) = sheet[key].as_str().filter(|s| !s.is_empty())
        && occupied(g, world, room, id)?.iter().any(|(k, _)| k == name)
    {
        return Err(conflict(world));
    }
    Ok(())
}
pub(super) fn check_linked(g: &Game, world: &World, id: i64, sheet: &Value) -> Result<()> {
    let Some(key) = field(&world.def) else {
        return Ok(());
    };
    verify(g, world, g.room(), id, sheet)?;
    let mut statement = g.db.prepare(&format!(
        "SELECT room_id FROM ({}) WHERE character_id=? AND room_id<>?",
        roster::LINKS
    ))?;
    for owner in owners(g, id, key)? {
        for room in statement.query_map([owner, g.room()], |r| r.get::<_, i64>(0))? {
            let room = room?;
            verify(
                g,
                &World::for_room(g.db, g.registry, room)?,
                room,
                id,
                sheet,
            )?;
        }
    }
    Ok(())
}
pub(super) fn reset(d: &Value, sheet: &mut Value, draft: &mut Value) -> Result<()> {
    let steps = draft["steps"]
        .as_object_mut()
        .context("Invalid creation draft")?;
    for id in api::strings(&d["packetGuide"]["resetSteps"]) {
        let Some(step) = list(&d["steps"]).iter().find(|s| s["id"] == id) else {
            continue;
        };
        let record = steps.remove(&id).unwrap_or_default();
        if step["kind"] == "grant" && record["skipped"] != true && record["applied"].is_object() {
            ledger::revert(sheet, &record["applied"])?;
        }
        if step["kind"] == "text"
            && let Some(key) = step["field"].as_str()
        {
            sheet[key] = json!("");
        }
    }
    Ok(())
}
