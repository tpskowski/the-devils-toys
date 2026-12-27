//! A deck has one revision per encounter. A card can represent several
//! ordinary NPCs but a monster may have multiple cards of its own.
use super::*;
use std::collections::HashMap;

fn deal(
    g: &Game,
    id: i64,
    config: &Value,
    view: &Value,
    b: &Value,
    round: i64,
) -> Result<Option<Value>> {
    let draft = &view["cardRound"]["draft"];
    if draft.is_object() && (draft["offer"].is_object() || b.get("picks").is_some()) {
        return Err(bad(
            "Finish the current draw without changing reservations.",
        ));
    }
    let deal_groups = list(b.get("groups").unwrap_or(&draft["groups"]));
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
    for group in deal_groups {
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
    let character = |who| index.get(&who).is_some_and(|v| v["kind"] == "character");
    // Keep the order in which reservations were made across multiple draws.
    let mut reserved = Vec::new();
    let picks = list(draft.get("picks").unwrap_or(&b["picks"]));
    for pick in picks {
        let who = owner(number(&pick["combatantId"]));
        let rank = number(&pick["rank"]);
        let error = || bad("Choose distinct available cards or retain a character’s own card.");
        let at = ranks.iter().position(|n| *n == rank).ok_or_else(error)?;
        let allowed = draft.is_object()
            || if pick["retain"] == true {
                !text(&config["retainLabel"]).is_empty()
                    && character(who)
                    && list(&view["cardRound"]["slots"])
                        .iter()
                        .any(|slot| slot["rank"] == rank && slot["combatantId"] == who)
            } else {
                round == 0 && config["firstRoundPicks"] == true
            };
        if !allowed || !slots.contains(&who) || reserved.iter().any(|(id, _)| *id == who) {
            return Err(error());
        }
        ranks.remove(at);
        reserved.push((who, rank));
    }
    if let Some(who) = b.get("drawFor").and_then(Value::as_i64) {
        if text(&config["drawTwoLabel"]).is_empty()
            || !character(who)
            || reserved.iter().any(|(id, _)| *id == who)
            || ranks.len() < 2
        {
            return Err(bad(
                "Choose a character without a reservation and leave two free cards.",
            ));
        }
        let picks = reserved
            .into_iter()
            .map(|(id, rank)| json!({"combatantId": id, "rank":rank}))
            .collect::<Vec<_>>();
        let mut draw =
            || -> Result<i64> { Ok(ranks.remove(random::random(ranks.len() as u64)? as usize)) };
        return Ok(Some(
            json!({"groups":deal_groups, "picks":picks, "offer":{"combatantId":who,"ranks":[draw()?,draw()?]}}),
        ));
    }
    let mut reserved = reserved.into_iter().collect::<HashMap<_, _>>();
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
            ranks.remove(random::random(ranks.len() as u64)? as usize)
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
    Ok(None)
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
    let mut draft = view["cardRound"].get("draft").cloned();
    match text(&b["action"]) {
        "deal" => {
            draft = deal(g, id, cards, &view, &b, round)?;
            if draft.is_none() {
                round += 1;
            }
        }
        "keep" => {
            let choosing = draft
                .as_mut()
                .filter(|d| list(&d["offer"]["ranks"]).contains(&b["rank"]))
                .ok_or_else(|| bad("Choose one of the two offered cards."))?;
            let pick = json!({"combatantId":choosing["offer"]["combatantId"],"rank":b["rank"]});
            choosing["picks"]
                .as_array_mut()
                .context("Missing draft picks")?
                .push(pick);
            choosing
                .as_object_mut()
                .context("Missing draft")?
                .shift_remove("offer");
        }
        "wait" => wait(g, id, cards, &view, &b)?,
        _ => {
            let slot = list(&view["cardRound"]["slots"])
                .iter()
                .find(|v| v["rank"] == b["rank"])
                .ok_or_else(|| reject(409, "That turn card is no longer available."))?;
            let members = list(&slot["combatantIds"]);
            let actor = b
                .get("combatantId")
                .or(if let [one] = members { Some(one) } else { None })
                .filter(|who| members.contains(who))
                .ok_or_else(|| bad("Choose a member of this initiative card."))?;
            g.db.execute(
                "INSERT OR REPLACE INTO initiative_member_uses(slot_id,combatant_id,used)
                 SELECT id,?,? FROM initiative_slots WHERE encounter_id=? AND rank=?",
                params![number(actor), b["used"].as_str(), id, number(&b["rank"])],
            )?;
        }
    }
    if let Some(value) = &draft {
        g.db.execute(
            "INSERT OR REPLACE INTO encounter_card_drafts(encounter_id,draft_json) VALUES(?,?)",
            params![id, value.to_string()],
        )?;
    } else {
        g.db.execute(
            "DELETE FROM encounter_card_drafts WHERE encounter_id=?",
            [id],
        )?;
    }
    g.db.execute(
        "INSERT INTO encounter_card_rounds(encounter_id,round,revision) VALUES(?,?,?)
        ON CONFLICT(encounter_id) DO UPDATE SET round=excluded.round,revision=excluded.revision",
        [id, round, revision + 1],
    )?;
    view["cardRound"] = json!({"round":round,"revision":revision+1,"slots":read::slots(g.db,id,list(&view["combatants"]))?});
    if let Some(value) = draft {
        view["cardRound"]["draft"] = value;
    }
    Ok(Output::ok(json!({"encounter":view})))
}
