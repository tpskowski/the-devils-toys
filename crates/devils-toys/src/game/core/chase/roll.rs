use super::*;
use rules::difficulty::assess;
pub(in crate::game::core) fn active(g: &Game, world: &World) -> Result<Value> {
    if !group::core(&world.def, &world.state) {
        return Ok(Value::Null);
    }
    let Some(h) = super::super::actor(g, world)? else {
        return Ok(Value::Null);
    };
    let id = &h.row["id"];
    let key = h.id().to_string();
    let Some(s) = chases(g, &group::stored(g.db, g.room())?.0)?
        .into_iter()
        .find(|s| s["result"].is_null() && list(&s["heroes"]).contains(id))
    else {
        return Ok(Value::Null);
    };
    if s["rideRescueId"].is_number() || list(&s["rides"]).is_empty() && h.sheet["gritLost"] == 12 {
        return Ok(Value::Null);
    }
    let special = list(&s["special"]["heroes"]).contains(id);
    let mut roll = api::select(&s, &["id", "name", "actionTurn", "turn"]);
    roll["sceneTurn"] = s["turn"].clone();
    roll["heroId"] = id.clone();
    if special {
        let definition = track::special(text(&s["special"]["action"]));
        if !definition["attribute"].is_string() {
            return Ok(Value::Null);
        }
        let mut choice = api::select(&definition, &["label", "attribute", "skill"]);
        choice["id"] = s["special"]["id"].clone();
        roll["special"] = choice;
        roll["turn"] = json!("reaction");
        roll["difficulty"] = json!("critical");
    } else if list(&s["rolled"]).contains(id)
        || s["turn"] == "action" && s["actionSkips"][&key] == s["actionTurn"]
    {
        return Ok(Value::Null);
    } else if s["turn"] == "reaction" {
        roll["difficulty"] = s["reactionDifficulty"].clone()
    }
    let driver = moving(&s).find(|v| v["driverId"] == *id);
    if let Some(crew) = driver {
        roll["driverRideId"] = crew["rideId"].clone()
    }
    let full = driver.is_some() && has(&h.sheet, "full-throttle");
    if full {
        roll["ignoresNervous"] = json!(true)
    }
    let rain = if roll["turn"] == "reaction" {
        n(&s["reactionPenalties"][key])
    } else {
        0
    };
    roll["rainPenalty"] = json!(rain);
    roll["modifier"] = json!(-i64::from(driver.is_some() && s["speed"] == 6 && !full) - rain);
    roll["gamble"] = json!(driver.is_some() && s["highSpeed"] == true && roll["turn"] == "action");
    Ok(roll)
}

pub(in crate::game::core) fn prepare(g: &Game, world: &World, request: &Value) -> Result<Value> {
    let order = active(g, world)?;
    if order["id"] != request["chaseId"]
        || order["heroId"] != request["hero"]["id"]
        || order["turn"] != request["turn"]
        || order["actionTurn"] != request["chaseActionTurn"]
        || order["special"]["id"] != request["chaseSpecialId"]
    {
        return Err(conflict("The chase turn changed. Reopen the dice roller."));
    }
    if order["special"].is_object()
        && ["attribute", "skill"]
            .iter()
            .any(|k| order["special"][*k] != request["hero"][*k])
    {
        return Err(bad(
            "The Special Action determines the Attribute and Skill.",
        ));
    }
    Ok(order)
}
fn reaction(
    g: &Game,
    s: &mut Value,
    id: &Value,
    result: &Value,
    heroes: &mut [Hero],
    rows: &mut Vec<Value>,
) -> Result<String> {
    let missing = || conflict("The Special Action’s Hero or Ride is no longer available.");
    let i = crew(s, &s["special"]["rideId"]).ok_or_else(missing)?;
    let h = heroes
        .iter_mut()
        .find(|v| v.row["id"] == *id)
        .ok_or_else(missing)?;
    let check = assess(result, "critical");
    let success = check["met"] == check["required"];
    let kind = s["special"]["action"].clone();
    let key = text(&kind);
    let mut notes = vec![
        text(&track::special(key)["label"]).to_string(),
        if success {
            "Reaction succeeded."
        } else {
            "Reaction failed."
        }
        .into(),
    ];
    if !success {
        if matches!(key, "rush-hour" | "malfunction") {
            track::change(s, -1)
        }
        let condition = match key {
            "jay-walker" => "nervous",
            "scramble" if h.sheet["confused"] == true => "tired",
            "scramble" => "confused",
            _ => "",
        };
        if !condition.is_empty()
            && h.sheet[condition] != true
            && rules::conditions(h.definition()).any(|f| f["key"] == condition)
        {
            h.sheet[condition] = json!(true);
            h.save(g)?;
            rows.push(h.row.clone());
            notes.push(format!("{} became {condition}.", text(&h.row["name"])))
        }
        if matches!(key, "obstacle" | "malfunction")
            || key == "scramble" && s["rides"][i]["driverId"] == *id
        {
            let (more, note) = damage::hit(g, s, i, damage::Hit::Armor(1), heroes)?;
            rows.extend(more);
            notes.push(note)
        }
    }
    if let Some(remaining) = s["special"]["heroes"].as_array_mut() {
        remaining.retain(|v| v != id)
    }
    command::prune(s);
    let event = notes.join(" · ");
    s["note"] = json!(event);
    Ok(event)
}

pub(in crate::game::core) fn keep(
    g: &Game,
    world: &World,
    order: &Value,
    result: &Value,
) -> Result<(String, Vec<Value>)> {
    if !group::core(&world.def, &world.state) {
        return Err(conflict("The room no longer uses Core Chase rules."));
    }
    let (mut group, _, _) = group::stored(g.db, g.room())?;
    let mut scene = chases(g, &group)?
        .into_iter()
        .find(|s| {
            s["id"] == order["id"]
                && s["result"].is_null()
                && s["actionTurn"] == order["actionTurn"]
                && s["turn"] == order["sceneTurn"]
        })
        .ok_or_else(|| conflict("The chase turn changed."))?;
    let s = &mut scene;
    if !s["rideRescueId"].is_null() {
        return Err(conflict(
            "Resolve the pending Ride rescue before keeping this roll.",
        ));
    }
    let id = &order["heroId"];
    let key = n(id).to_string();
    let special = order["special"].is_object();
    if special {
        if order["special"]["id"] != s["special"]["id"]
            || !list(&s["special"]["heroes"]).contains(id)
        {
            return Err(conflict(
                "The Special Action changed or this Hero already kept their reaction.",
            ));
        }
    } else if list(&s["rolled"]).contains(id)
        || order["difficulty"].is_string() && order["difficulty"] != s["reactionDifficulty"]
    {
        return Err(conflict(
            "The chase turn changed or this Hero already kept a roll.",
        ));
    }
    let mut heroes = present(g, world, s)?;
    if !heroes
        .iter()
        .any(|h| h.row["id"] == *id && h.row["owner_account_id"] == g.user.id)
    {
        return Err(conflict("The active chase Hero changed."));
    }
    let driver = list(&s["rides"])
        .iter()
        .position(|v| v["status"].is_null() && v["driverId"] == *id);
    if driver.map(|i| &s["rides"][i]["rideId"]) != order.get("driverRideId") {
        return Err(conflict("The driver changed. Roll again for this turn."));
    }
    let mut rows = vec![];
    let mut note = String::new();
    let previous = n(&s["speed"]);
    let rain = n(&order["rainPenalty"]);
    if rain != 0 {
        let remaining = n(&s["reactionPenalties"][&key]) - rain;
        if remaining > 0 {
            s["reactionPenalties"][&key] = json!(remaining)
        } else {
            remove(&mut s["reactionPenalties"], &key)
        }
    }
    if special {
        note = reaction(g, s, id, result, &mut heroes, &mut rows)?
    } else {
        if order["turn"] == "action" {
            let change = track::action(result);
            if change == "win" {
                track::fill(s, n(&s["need"]) - n(&s["filled"]));
                s["note"] = json!("The Heroes won the chase with a Jackpot.")
            } else {
                track::change(s, n(&change))
            }
        } else {
            let check = assess(result, text(&s["reactionDifficulty"]));
            if check["met"] != check["required"] {
                track::change(s, -1);
                if let Some(i) = driver {
                    (rows, note) = damage::hit(g, s, i, damage::Hit::Armor(1), &mut heroes)?
                }
            }
        }
        s["rolled"]
            .as_array_mut()
            .context("Chase roll roster")?
            .push(id.clone())
    }
    s["highSpeed"] = json!(s["highSpeed"] == true || n(&s["speed"]) >= 5);
    let award = special::awards(g, s, previous, &mut heroes, &mut rows)?.unwrap_or_default();
    command::prune(s);
    if s["result"].is_null() && s["rideRescueId"].is_null() {
        command::no_heroes(s, &present(g, world, s)?)
    }
    s["version"] = json!(n(&s["version"]) + 1);
    let outcome = if !s["result"].is_null() && s["note"] != note {
        text(&s["note"])
    } else {
        ""
    };
    let speed = format!("Chase Speed: {}", s["speed"]);
    let detail = [text(&s["name"]), &speed, &note, outcome, &award]
        .into_iter()
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
    save(g, &mut group, scene)?;
    Ok((detail, rows))
}
