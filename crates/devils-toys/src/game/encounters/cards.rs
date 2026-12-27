//! A deck has one revision per encounter. A card can represent several
//! ordinary NPCs but a monster may have multiple cards of its own.
use super::*;
use std::collections::HashMap;

fn deal(g: &Game, id: i64, config: &Value, view: &Value, b: &Value, round: i64) -> Result<()> {
    let actors = list(&view["combatants"])
        .iter()
        .filter(|v| v["included"] == true)
        .collect::<Vec<_>>();
    let index = actors
        .iter()
        .map(|v| (number(&v["id"]), *v))
        .collect::<HashMap<_, _>>();
    let key = text(&config["slotsFrom"]);
    let size = number(&config["size"]);
    let mut groups = HashMap::new();
    let invalid = || bad("Group distinct included ordinary NPCs on the same side.");
    for group in list(&b["groups"]) {
        let ids = list(group).iter().map(number).collect::<Vec<_>>();
        let first = index
            .get(ids.first().ok_or_else(invalid)?)
            .ok_or_else(invalid)?;
        for who in &ids {
            let actor = index.get(who).ok_or_else(invalid)?;
            if config["npcGroups"] != true
                || actor["kind"] != "npc"
                || actor["side"] != first["side"]
                || actor["statblock"].get(key).is_some_and(|v| v != "")
                || groups.contains_key(who)
            {
                return Err(invalid());
            }
            groups.insert(*who, group);
        }
    }
    let owner = |who: i64| groups.get(&who).map_or(who, |v| number(&v[0]));
    let mut slots = vec![];
    for actor in actors {
        let who = number(&actor["id"]);
        if owner(who) != who {
            continue;
        }
        let count = match actor["statblock"].get(key) {
            None => 1,
            Some(v) if v == "" => 1,
            Some(v) => devils_rules::warnings::number(v)
                .filter(|n| n.fract() == 0.)
                .unwrap_or(0.) as i64,
        };
        if count < 1 || count > size - slots.len() as i64 {
            return Err(bad(
                "Check the monster turn counts and the number of included actors. The deal must fit the deck.",
            ));
        }
        slots.extend(std::iter::repeat_n(who, count as usize));
    }
    if slots.is_empty() {
        return Err(bad("Include a combatant before dealing."));
    }
    let mut ranks = (1..=size).collect::<Vec<_>>();
    let mut reserved = HashMap::new();
    for pick in list(&b["picks"]) {
        let who = owner(number(&pick["combatantId"]));
        let rank = number(&pick["rank"]);
        let error = || {
            bad(
                "First-round picks must assign distinct available cards to distinct included combatants.",
            )
        };
        let at = ranks.iter().position(|n| *n == rank).ok_or_else(error)?;
        if round != 0
            || config["firstRoundPicks"] != true
            || !slots.contains(&who)
            || reserved.insert(who, rank).is_some()
        {
            return Err(error());
        }
        ranks.remove(at);
    }
    g.db.execute("DELETE FROM initiative_slots WHERE encounter_id=?", [id])?;
    let mut insert =
        g.db.prepare_cached("INSERT INTO initiative_slots(encounter_id,rank) VALUES(?,?)")?;
    let mut member = g
        .db
        .prepare_cached("INSERT INTO initiative_slot_members(slot_id,combatant_id) VALUES(?,?)")?;
    for actor in slots {
        let rank = if let Some(n) = reserved.remove(&actor) {
            n
        } else {
            ranks.remove(bridge::random(ranks.len() as u64)? as usize)
        };
        insert.execute([id, rank])?;
        let slot = g.db.last_insert_rowid();
        if let Some(group) = groups.get(&actor) {
            for who in list(group) {
                member.execute([slot, number(who)])?;
            }
        } else {
            member.execute([slot, actor])?;
        }
    }
    Ok(())
}
fn wait(g: &Game, id: i64, config: &Value, view: &Value, b: &Value) -> Result<()> {
    let invalid = || {
        bad(
            "Only the current non-monster turn may wait for a later unused card whose owner has not waited.",
        )
    };
    let mut ready = list(&view["cardRound"]["slots"])
        .iter()
        .filter(|v| v["used"].is_null());
    let source = ready.next().ok_or_else(invalid)?;
    let target = ready
        .find(|v| v["rank"] == b["target"])
        .ok_or_else(invalid)?;
    let actor = list(&view["combatants"])
        .iter()
        .find(|v| v["id"] == source["combatantId"])
        .ok_or_else(invalid)?;
    let a = number(&source["rank"]);
    let z = number(&target["rank"]);
    if config["waiting"] != true
        || b["rank"] != a
        || z <= a
        || target["waited"] == true
        || source["combatantId"] == target["combatantId"]
        || actor["kind"] == "npc"
            && devils_rules::warnings::number(&actor["statblock"][text(&config["slotsFrom"])])
                .is_some_and(|v| v > 0.)
    {
        return Err(invalid());
    }
    let mut swap = g.db.prepare_cached(
        "UPDATE initiative_slots SET rank=?,waited=? WHERE encounter_id=? AND rank=?",
    )?;
    for params in [[0, 1, id, a], [a, 0, id, z], [z, 1, id, 0]] {
        swap.execute(params)?;
    }
    Ok(())
}
pub(super) fn write(g: &Game, ctx: &ContextRoom, id: i64) -> Result<Output> {
    let config = &ctx.world.def["initiative"];
    if config["model"] != "cards" || !config["cards"].is_object() {
        return Err(bad("This system has no initiative deck."));
    }
    let cards = &config["cards"];
    let b = parse(g, "cards", cards["size"].as_u64(), "Invalid card action.")?;
    let mut view = View::new(g, ctx)?.project(g, &ctx.row(g, id)?)?;
    let revision = number(&view["cardRound"]["revision"]);
    if b["revision"] != revision {
        return Err(reject(
            409,
            "The initiative cards changed. Refresh the encounter.",
        ));
    }
    let mut round = number(&view["cardRound"]["round"]);
    match text(&b["action"]) {
        "deal" => {
            deal(g, id, cards, &view, &b, round)?;
            round += 1
        }
        "wait" => wait(g, id, cards, &view, &b)?,
        _ => {
            if !list(&view["cardRound"]["slots"])
                .iter()
                .any(|v| v["rank"] == b["rank"])
            {
                return Err(reject(409, "That turn card is no longer available."));
            }
            g.db.execute(
                "UPDATE initiative_slots SET used=? WHERE encounter_id=? AND rank=?",
                params![b["used"].as_str(), id, number(&b["rank"])],
            )?;
        }
    }
    g.db.execute(
        "INSERT INTO encounter_card_rounds(encounter_id,round,revision) VALUES(?,?,?)
        ON CONFLICT(encounter_id) DO UPDATE SET round=excluded.round,revision=excluded.revision",
        [id, round, revision + 1],
    )?;
    view["cardRound"] = json!({"round":round,"revision":revision+1,"slots":read::slots(g.db,id,list(&view["combatants"]))?});
    Ok(Output::ok(json!({"encounter":view})))
}
