use super::*;
use devils_contracts::{CoreRoulettePending, RouletteRescuer};
fn eligible(g: &Game, world: &World, account: i64) -> Result<Option<Hero>> {
    let Some(row)=api::rows(g.db,"SELECT c.* FROM memberships m JOIN characters c ON c.id=m.active_character_id WHERE m.room_id=?1 AND m.account_id=?2 AND c.owner_account_id=?2 AND c.system='outgunned' AND c.creation_json IS NULL",params![g.room(),account])?.pop() else{return Ok(None)};
    let h = Hero::new(g, world, row)?;
    Ok((h.core()
        && list(&h.rules["missingModules"]).is_empty()
        && h.sheet["left-for-dead"] != true
        && !pending(g, h.id())?
        && h.count("spotlight", 3).unwrap_or_default() > 0)
        .then_some(h))
}
pub(super) fn list_pending(g: &mut Game) -> Result<Output> {
    let gm = g.member()? == "gm";
    let rows = api::rows(
        g.db,
        "SELECT r.*,m.message_id FROM core_roulette_outcomes r LEFT JOIN meter_checks m ON m.request_id=r.check_id WHERE r.room_id=? AND r.resolution IS NULL",
        [g.room()],
    )?;
    let mut results = vec![];
    if !rows.is_empty() {
        let world = World::new(g)?;
        let mine = eligible(g, &world, g.user.id)?;
        let mut options = vec![];
        if gm {
            for seat in api::rows(
                g.db,
                "SELECT account_id FROM memberships WHERE room_id=? AND active_character_id IS NOT NULL",
                [g.room()],
            )? {
                if let Some(h) = eligible(g, &world, n(&seat["account_id"]))? {
                    options.push(RouletteRescuer {
                        character_id: h.id(),
                        name: text(&h.row["name"]).to_owned(),
                    })
                }
            }
            let collator = api::collator();
            options.sort_by(|a, b| {
                collator
                    .compare(&a.name, &b.name)
                    .then(a.character_id.cmp(&b.character_id))
            });
        }
        for row in rows {
            let character_id = n(&row["character_id"]);
            let rescuer_name = mine
                .as_ref()
                .filter(|h| h.id() != character_id)
                .map(|h| text(&h.row["name"]).to_owned());
            let rescuers = gm.then(|| {
                options
                    .iter()
                    .filter(|h| h.character_id != character_id)
                    .cloned()
                    .collect()
            });
            results.push(CoreRoulettePending {
                check_id: text(&row["check_id"]).to_owned(),
                character_id,
                message_id: row["message_id"].as_i64(),
                rescuer_name,
                rescuers,
            });
        }
    }
    Ok(Output::ok(json!({"pending":results})))
}
fn repeat(g: &Game, record: &Value, action: &str, choice: Option<i64>) -> Result<Output> {
    if record["resolution"] != action
        || record["resolved_by"] != g.user.id
        || !record["result_json"].is_string()
    {
        return Err(conflict("This Death Roulette result was already resolved."));
    }
    let result: Value = serde_json::from_str(text(&record["result_json"]))?;
    let hero = &result["rescuer"];
    if action == "rescued"
        && match choice {
            Some(id) => hero["characterId"] != id,
            None => !hero.is_null() && hero["accountId"] != g.user.id,
        }
    {
        return Err(conflict(
            "This rescue was already resolved with a different or unrecorded Hero.",
        ));
    }
    Ok(Output::ok(json!({"message":result["message"]})))
}
fn rescue(
    g: &mut Game,
    world: &World,
    target: &mut Hero,
    record: &Value,
    choice: Option<i64>,
) -> Result<(Value, String, String)> {
    let denied = || {
        reject(
            403,
            "Choose an active Core Hero who can spend a Spotlight to save this friend.",
        )
    };
    let account = if let Some(id) = choice {
        g.db.query_row(
            "SELECT account_id FROM memberships WHERE room_id=? AND active_character_id=?",
            params![g.room(), id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(denied)?
    } else {
        g.user.id
    };
    let mut friend = eligible(g, world, account)?
        .filter(|h| h.id() != target.id() && choice.is_none_or(|id| id == h.id()))
        .ok_or_else(denied)?;
    let current = n(&record["bullets"]) + n(&record["heat_bullets"]);
    if target.sheet["lethalBullets"] != current {
        return Err(conflict(
            "The failed Hero’s cylinder changed. Restore its recorded bullet count before the rescue.",
        ));
    }
    let points = target
        .count("spotlight", 3)
        .ok_or_else(|| conflict("Correct the failed Hero’s Spotlight track before the rescue."))?;
    let showdown = heat_status(g)?["locked"] == true;
    let tails = !showdown && random::random(2)? == 1;
    friend.sheet["spotlight"] =
        json!(friend.count("spotlight", 3).context("Spotlight missing")? - 1);
    let next = 6.min(current + 1);
    target.sheet["lethalBullets"] = json!(next);
    if tails {
        target.sheet["spotlight"] = json!(3.min(points + 1))
    }
    friend.save(g)?;
    let name = text(&target.row["name"]);
    let body = format!(
        "{} spent a Spotlight to save {name}.",
        text(&friend.row["name"])
    );
    let bullet = if next == current {
        "Cylinder already full".to_owned()
    } else {
        format!("Lethal Bullets: {current} → {next}")
    };
    let note = if showdown {
        "Showdown · Spotlight spent".to_owned()
    } else if !tails {
        "Heads".to_owned()
    } else if points == 3 {
        "Tails: the saved Hero’s Spotlight track is full".to_owned()
    } else {
        format!("Tails: {name} gained 1 Spotlight")
    };
    Ok((friend.row, body, format!("{bullet} · {note}")))
}
pub(super) fn resolve(g: &mut Game) -> Result<Output> {
    let gm = g.member()? == "gm";
    let b = g.body().clone();
    let action = text(&b["action"]);
    let saved = action == "rescued";
    let choice = b["rescuerCharacterId"].as_i64().filter(|id| *id > 0);
    if !(saved
        && keys(&b, &["action", "rescuerCharacterId"])
        && (choice.is_some() || b.get("rescuerCharacterId").is_none())
        || action == "left-for-dead" && keys(&b, &["action"]))
    {
        return Err(bad("Choose how to resolve Death Roulette."));
    }
    if !gm && !saved {
        return Err(reject(
            403,
            "The Director resolves an unrescued Death Roulette result.",
        ));
    }
    if !gm && choice.is_some() {
        return Err(reject(
            403,
            "Only the Director can choose another Hero to spend a Spotlight.",
        ));
    }
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let record = api::rows(
        g.db,
        "SELECT * FROM core_roulette_outcomes WHERE check_id=? AND room_id=?",
        params![g.param("checkId"), g.room()],
    )?
    .pop()
    .ok_or_else(|| missing("This Death Roulette check was not found."))?;
    if !record["resolution"].is_null() {
        return repeat(g, &record, action, choice);
    }
    let world = World::new(g)?;
    let mut target = Hero::new(g, &world, characters::row(g, n(&record["character_id"]))?)?;
    let mut affected = vec![];
    let mut result = json!({});
    let (body, detail) = if saved {
        let (row, body, detail) = rescue(g, &world, &mut target, &record, choice)?;
        result["rescuer"] = json!({"characterId":row["id"],"accountId":row["owner_account_id"]});
        affected.push(row);
        (body, Some(detail))
    } else {
        (
            format!("{} was Left for Dead.", text(&target.row["name"])),
            None,
        )
    };
    target.sheet["left-for-dead"] = json!(!saved);
    target.save(g)?;
    if !saved && group::core(&world.def, &world.state) {
        affected = heat::raise(
            g,
            &world,
            "loss",
            rules::heat::Options {
                skip_unavailable: true,
                ..Default::default()
            },
        )?;
    }
    let message = chat::insert(g, "roll", &body, detail.as_deref())?;
    result["message"] = message.clone();
    g.db.execute("UPDATE core_roulette_outcomes SET resolution=?,resolved_by=?,result_json=? WHERE check_id=?",params![action,g.user.id,result.to_string(),g.param("checkId")])?;
    tx.commit()?;
    broadcast(g, &message);
    characters::changed(g, &target.row)?;
    for row in affected {
        characters::changed(g, &row)?
    }
    if !saved {
        send(g, ServerEvent::GroupUpdated);
        send(g, ServerEvent::EncountersUpdated)
    }
    Ok(Output::json(201, json!({"message":message})))
}
pub(super) fn restore(g: &mut Game) -> Result<Output> {
    let row = accessible(g, g.id("characterId"))?.ok_or_else(|| missing("Character not found."))?;
    let world = World::new(g)?;
    let hero = Hero::new(g, &world, row)?;
    if !hero.roulette() || !hero.row["creation_json"].is_null() {
        return Err(bad("This Hero does not use Core Death Roulette."));
    }
    if pending(g, hero.id())? {
        return Err(conflict(
            "Resolve this Hero’s pending Death Roulette first.",
        ));
    }
    let returned=g.db.execute(r#"UPDATE characters SET sheet_json=json_set(sheet_json, '$."left-for-dead"', json('false')),updated_at=strftime('%Y-%m-%d %H:%M:%f','now') WHERE id=? AND json_type(sheet_json,'$."left-for-dead"')='true'"#,[hero.id()])?!=0;
    if returned {
        characters::changed(g, &hero.row)?;
        send(g, ServerEvent::GroupUpdated);
        send(g, ServerEvent::EncountersUpdated)
    }
    Ok(Output::ok(json!({"returned":returned})))
}
