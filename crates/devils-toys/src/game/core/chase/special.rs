use super::*;
use damage::Hit;
pub(super) fn apply(s: &mut Value, heroes: &[Hero], b: &Value) -> Result<()> {
    let action = text(&b["action"]);
    let definition = track::special(action);
    let label = text(&definition["label"]);
    let left = n(&s["adrenaline"]) - n(&definition["cost"]);
    if left < 0 {
        return Err(conflict("The Director has insufficient chase Adrenaline."));
    }
    let mut crews = moving(s);
    let crew = if b["rideId"].is_number() {
        Some(
            crews
                .find(|c| c["rideId"] == b["rideId"])
                .ok_or_else(|| conflict("Choose a Ride still taking part in this chase."))?
                .clone(),
        )
    } else {
        let first = crews.next().cloned();
        if crews.next().is_none() { first } else { None }
    };
    drop(crews);
    let eligible = heroes
        .iter()
        .filter(|h| !list(&s["rides"]).is_empty() || h.sheet["gritLost"] != 12)
        .collect::<Vec<_>>();
    if eligible.is_empty() {
        return Err(conflict(
            "No Heroes can be affected by this Special Action.",
        ));
    }
    let aboard = eligible
        .iter()
        .copied()
        .filter(|h| {
            crew.as_ref()
                .is_some_and(|r| list(&r["heroes"]).contains(&h.row["id"]))
        })
        .collect::<Vec<_>>();
    let note = match action {
        "bump" => {
            let mut candidates = if crew.is_some() { aboard } else { eligible };
            if candidates.is_empty() {
                return Err(conflict("Choose a Ride with an active crew."));
            }
            while candidates.len() > 1 {
                let mut lowest = 6;
                let mut tied = vec![];
                for h in candidates {
                    let roll = random::random(6)?;
                    if roll < lowest {
                        lowest = roll;
                        tied.clear()
                    }
                    if roll == lowest {
                        tied.push(h)
                    }
                }
                candidates = tied;
            }
            let h = candidates[0];
            let next = n(&s["actionTurn"]) + 1;
            s["actionSkips"][h.id().to_string()] = json!(next);
            format!(
                "{label} · {} skips Action Turn {next}.",
                text(&h.row["name"])
            )
        }
        "fiery-rain" => {
            for h in eligible {
                let key = h.id().to_string();
                let penalty = n(&s["reactionPenalties"][&key]);
                s["reactionPenalties"][key] = json!(penalty + 1)
            }
            format!("{label} · Each Hero takes −1 on their next Reaction Roll.")
        }
        "faster" => {
            if !s["minimumTarget"].is_null() {
                return Err(conflict(
                    "This chase already has the fixed Minimum Speed of 4.",
                ));
            }
            s["minimumSpeed"] = json!(true);
            s["minimumTarget"] = json!(4);
            remove(s, "minimumRoll");
            format!("{label} · Minimum Speed 4.")
        }
        "sixty-seconds" => {
            if !s["actionDeadline"].is_null() {
                return Err(conflict("This Action Turn deadline is already in effect."));
            }
            let deadline = n(&s["actionTurn"]) + 1;
            s["actionDeadline"] = json!(deadline);
            format!("{label} · Win by the end of Action Turn {deadline}.")
        }
        _ => {
            if !s["special"].is_null() {
                return Err(conflict("Resolve the current Special Action first."));
            }
            let crew =
                crew.ok_or_else(|| conflict("Choose the Ride affected by this Special Action."))?;
            let repair = definition["target"] == "repair";
            let who = if repair {
                &b["heroId"]
            } else {
                &crew["driverId"]
            };
            let ids = aboard
                .iter()
                .filter(|h| definition["target"] == "crew" || h.row["id"] == *who)
                .map(|h| h.id())
                .collect::<Vec<_>>();
            if ids.is_empty() {
                return Err(conflict(if repair {
                    "Choose a Hero aboard that Ride to make the repair roll."
                } else {
                    "The target Ride needs an active crew."
                }));
            }
            s["special"] = json!({"id":uuid::Uuid::new_v4().to_string(),"action":action,"rideId":crew["rideId"],"heroes":ids});
            format!("{label} · {}", text(&crew["name"]))
        }
    };
    s["note"] = json!(note);
    s["adrenaline"] = json!(left);
    Ok(())
}
pub(super) fn choice(
    g: &Game,
    s: &mut Value,
    heroes: &mut [Hero],
    b: &Value,
) -> Result<Vec<Value>> {
    if s["special"]["action"] != "explosive-weapons" {
        return Err(conflict("There is no pending driver choice."));
    }
    let i = crew(s, &s["special"]["rideId"])
        .filter(|&i| {
            heroes.iter().any(|h| {
                h.row["owner_account_id"] == g.user.id && h.id() == s["rides"][i]["driverId"]
            })
        })
        .ok_or_else(|| reject(403, "Only the affected Ride’s active driver can choose."))?;
    remove(s, "special");
    if b["choice"] == "brake" {
        s["speed"] = json!(1.min(n(&s["speed"])));
        s["note"] = json!(format!(
            "Explosive Weapons · {} braked.",
            text(&s["rides"][i]["name"])
        ));
        return Ok(vec![]);
    }
    let (rows, note) = damage::hit(g, s, i, Hit::Explosive, heroes)?;
    s["note"] = json!(format!("Explosive Weapons · {note}"));
    Ok(rows)
}
pub(super) fn awards(
    g: &Game,
    s: &mut Value,
    previous: i64,
    heroes: &mut [Hero],
    rows: &mut Vec<Value>,
) -> Result<Option<String>> {
    if previous >= 6 || s["speed"] != 6 {
        return Ok(None);
    }
    let mut notes = vec![];
    for h in heroes {
        if !moving(s).any(|crew| crew["driverId"] == h.id())
            || list(&s["fullThrottleAwarded"]).contains(&h.row["id"])
            || !has(&h.sheet, "full-throttle")
        {
            continue;
        }
        let Some(points) = h.count("adrenaline", 6) else {
            continue;
        };
        s["fullThrottleAwarded"]
            .as_array_mut()
            .unwrap()
            .push(json!(h.id()));
        if points == 6 {
            continue;
        }
        h.sheet["adrenaline"] = json!(points + 1);
        h.save(g)?;
        rows.push(h.row.clone());
        notes.push(format!("{} gained 1 Adrenaline", text(&h.row["name"])));
    }
    Ok((!notes.is_empty()).then(|| format!("Full Throttle! · {}.", notes.join(", "))))
}
pub(super) fn feat(g: &Game, s: &mut Value, heroes: &mut [Hero], b: &Value) -> Result<Vec<Value>> {
    let kind = text(&b["type"]);
    let h = heroes
        .iter_mut()
        .find(|h| h.row["owner_account_id"] == g.user.id && has(&h.sheet, kind))
        .ok_or_else(|| reject(403, "The participating driver needs this Feat."))?;
    let i = driving(s, h)
        .ok_or_else(|| conflict("Use this Feat before the driver rolls on their Action Turn."))?;
    if !s["special"].is_null() && !(kind == "car-jump" && b["goal"] == "barrier" && obstacle(s, i))
    {
        return Err(conflict("Resolve the pending Special Action first."));
    }
    let mut ride =
        damage::ride(g, s, i)?.ok_or_else(|| conflict("The driver’s Ride is unavailable."))?;
    if kind == "car-jump" && ride.sheet["type.flying"] == true {
        return Err(conflict("Car Jump requires a land or water Ride."));
    }
    let points = h
        .count("adrenaline", 6)
        .filter(|v| b["expectedAdrenaline"] == *v)
        .ok_or_else(|| conflict("Review the driver’s Adrenaline before spending it."))?;
    h.sheet["adrenaline"] = json!(points - 1);
    h.save(g)?;
    let mut rows = vec![h.row.clone()];
    s["rolled"].as_array_mut().unwrap().push(json!(h.id()));
    if kind == "crazy-stunt" {
        let tails = random::random(2)? == 1;
        let before = n(&s["filled"]);
        track::fill(s, if tails { 5 } else { 1 });
        let filled = n(&s["filled"]) - before;
        ride.sheet[rides::DESTROYED] = json!(true);
        damage::store(g, &ride)?;
        let outcome = if s["result"] == "won" {
            " The Heroes won the chase."
        } else {
            ""
        };
        let coin = if tails { "Tails" } else { "Heads" };
        damage::stop(
            s,
            i,
            "destroyed",
            &format!(
                "Crazy Stunt · {} was destroyed. {coin} · Filled {filled} Need.{outcome}",
                text(&ride.row["name"])
            ),
        );
        return Ok(rows);
    }
    let previous = n(&s["speed"]);
    let result = if b["goal"] == "speed" {
        track::change(s, 2);
        format!("Speed {previous} → {}.", n(&s["speed"]))
    } else {
        if obstacle(s, i) {
            remove(s, "special")
        }
        "Passed the barrier.".to_owned()
    };
    let award = awards(g, s, previous, heroes, &mut rows)?;
    let (hit, note) = damage::hit(g, s, i, Hit::Armor(1), heroes)?;
    rows.extend(hit);
    let mut notes = vec!["Car Jump".to_owned(), result, note];
    notes.extend(award);
    s["note"] = json!(notes.join(" · "));
    Ok(rows)
}
