//! A playbook belongs to one cast member in each room where the sheet participates.
use super::*;
use devils_rules::creation::ledger;

pub(super) const SYSTEM: &str = "pasion-de-las-pasiones";

fn occupied(g: &Game, world: &World, room: i64, id: i64) -> Result<Vec<(String, &'static str)>> {
    let definition = builder::book(g, world, None)?.definition(world.creation()?.as_ref());
    let Some(step) = list(&definition["steps"])
        .iter()
        .find(|s| s["step"]["id"] == "playbook")
    else {
        return Ok(vec![]);
    };
    let rows=api::rows(g.db,&format!("SELECT c.* FROM characters c
        JOIN ({}) link ON link.character_id=c.id
        WHERE link.room_id=?1 AND c.system=?2 AND c.id<>?3 AND
        (c.pool_room_id=?1 OR c.owner_account_id IN (SELECT account_id FROM memberships WHERE room_id=?1))",roster::LINKS),params![room,SYSTEM,id])?;
    let mut result: Vec<(String, &'static str)> = vec![];
    for row in rows {
        let sheet = group::sheet(&row);
        let Some(name) = sheet["playbook"].as_str() else {
            continue;
        };
        if !list(&step["options"]).iter().any(|o| o["name"] == name) {
            continue;
        }
        let who = row["id"].as_i64().context("Missing character ID")?;
        if world
            .admission(&row, &links::read(g.db, who)?.unwrap_or_default())
            .is_some()
        {
            continue;
        }
        let draft = ledger::read(
            &world.def["characterCreation"],
            SYSTEM,
            &row["creation_json"],
        )
        .is_some();
        if let Some((_, status)) = result.iter_mut().find(|(key, _)| key == name) {
            if !draft {
                *status = "Taken"
            }
        } else {
            result.push((name.into(), if draft { "In progress" } else { "Taken" }));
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

// Called under the same write transaction as the character or membership change.
pub(in crate::game) fn check(
    g: &Game,
    world: &World,
    id: i64,
    sheet: &Value,
    linked: bool,
) -> Result<()> {
    let Some(name) = sheet["playbook"].as_str().filter(|s| !s.is_empty()) else {
        return Ok(());
    };
    if world.def["id"] != SYSTEM {
        return Ok(());
    }
    let verify = |world: &World, room| -> Result<()> {
        if occupied(g, world, room, id)?
            .iter()
            .any(|(key, _)| key == name)
        {
            return Err(reject(
                409,
                "That playbook is already in the cast. Choose another playbook.",
            ));
        }
        Ok(())
    };
    verify(world, g.room())?;
    if linked {
        let mut statement = g.db.prepare(&format!(
            "SELECT room_id FROM ({}) WHERE character_id=? AND room_id<>?",
            roster::LINKS
        ))?;
        for room in statement.query_map([id, g.room()], |r| r.get::<_, i64>(0))? {
            let room = room?;
            verify(&World::for_room(g.db, g.registry, room)?, room)?;
        }
    }
    Ok(())
}

pub(super) fn reset(sheet: &mut Value, draft: &mut Value, previous: bool) -> Result<()> {
    let steps = draft["steps"]
        .as_object_mut()
        .context("Invalid creation draft")?;
    if let Some(cards) = steps.remove("starting-cards")
        && cards["skipped"] != true
        && cards["applied"].is_object()
    {
        ledger::revert(sheet, &cards["applied"])?;
    }
    steps.remove("feature");
    steps.remove("last-time-on");
    if previous {
        sheet["feature"] = json!("");
        sheet["recapLog"] = json!("");
    }
    Ok(())
}
