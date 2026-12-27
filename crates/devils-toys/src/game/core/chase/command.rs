use super::*;
fn unique(values: &Value) -> Vec<Value> {
    let mut out = vec![];
    for id in list(values) {
        if !out.contains(id) {
            out.push(id.clone())
        }
    }
    out
}
fn start(g: &Game, world: &World, scenes: &[Value], b: &Value) -> Result<Value> {
    let setup = view::setup(g, world, scenes)?;
    let heroes = unique(&b["heroes"]);
    if heroes
        .iter()
        .any(|id| !list(&setup["heroes"]).iter().any(|v| v["id"] == *id))
    {
        return Err(conflict(
            "Choose active Core Heroes who are free to join this chase.",
        ));
    }
    let single = b["rideId"].is_number();
    if b["rides"].is_array() && single || single != b["driverId"].is_number() {
        return Err(conflict(
            "Choose a Ride and a participating driver for each crew.",
        ));
    }
    let mut rides = if single {
        vec![json!({"rideId":b["rideId"],"driverId":b["driverId"],"heroes":heroes})]
    } else {
        list(&b["rides"]).to_vec()
    };
    let mut ids = HashSet::new();
    let mut assigned = HashSet::new();
    if !rides.is_empty()
        && (rides.iter().any(|r| {
            !ids.insert(n(&r["rideId"]))
                || list(&r["heroes"])
                    .iter()
                    .any(|h| !heroes.contains(h) || !assigned.insert(n(h)))
        }) || assigned.len() != heroes.len())
    {
        return Err(conflict(
            "Assign each participating Hero to exactly one Ride.",
        ));
    }
    let mut speeds = vec![];
    for crew in &mut rides {
        let ride = list(&setup["rides"])
            .iter()
            .find(|v| {
                v["id"] == crew["rideId"] && list(&crew["heroes"]).contains(&crew["driverId"])
            })
            .ok_or_else(|| conflict("Choose an available Core Ride and a driver from its crew."))?;
        crew["name"] = ride["name"].clone();
        speeds.push(n(&ride["speed"]));
    }
    let modifier = n(&b["speedModifier"]);
    if rides.is_empty() && modifier < 0 {
        return Err(conflict(
            "A chase without a Ride starts at Speed 0 or 1 and has no driver.",
        ));
    }
    let hot = unique(&b["hotBoxes"])
        .into_iter()
        .filter(|v| n(v) <= n(&b["need"]))
        .collect::<Vec<_>>();
    let mut scene = json!({"id":uuid::Uuid::new_v4().to_string(),"version":0,"name":b["name"],"turn":"action","actionTurn":1,"need":b["need"],"revealNeed":b["revealNeed"],"filled":0,"speed":track::starting(&speeds,modifier),"highSpeed":false,"rides":rides,"heroes":heroes,"rolled":[],"hotBoxes":hot,"adrenaline":0,"minimumSpeed":false,"eraseAtZero":b["eraseAtZero"],"reactionDifficulty":"critical","actionSkips":{},"reactionPenalties":{},"fullThrottleAwarded":[]});
    if let Some(v) = b.get("countdown") {
        scene["countdown"] = v.clone()
    }
    Ok(scene)
}
pub(super) fn no_heroes(s: &mut Value, heroes: &[Hero]) {
    if s["result"].is_null()
        && !heroes
            .iter()
            .any(|h| list(&s["heroes"]).contains(&h.row["id"]) && h.sheet["gritLost"] != 12)
    {
        track::lose(s, "No Heroes with Grit remain in the chase.")
    }
}
fn move_crew(s: &mut Value, b: &Value, heroes: &[Hero], account: i64) -> Result<()> {
    let op = text(&b["type"]);
    if op == "leave" {
        let hero = actor(heroes, account)
            .map(|i| &heroes[i])
            .ok_or_else(|| reject(403, "Only a participating Hero can leave."))?;
        let aboard = list(&s["rides"])
            .iter()
            .position(|r| r["status"].is_null() && list(&r["heroes"]).contains(&hero.row["id"]));
        if let Some(i) = aboard
            && s["rides"][i]["driverId"] == hero.id()
        {
            damage::stop(
                s,
                i,
                "stopped",
                &format!("{} withdrew from the chase.", text(&s["rides"][i]["name"])),
            );
        } else {
            s["heroes"]
                .as_array_mut()
                .unwrap()
                .retain(|v| *v != hero.id());
            if let Some(i) = aboard {
                s["rides"][i]["heroes"]
                    .as_array_mut()
                    .unwrap()
                    .retain(|v| *v != hero.id());
            }
        }
        no_heroes(s, heroes);
        return Ok(());
    }
    let i =
        crew(s, &b["rideId"]).ok_or_else(|| conflict("That Ride is no longer in the chase."))?;
    if op == "stop-ride" {
        damage::stop(
            s,
            i,
            "stopped",
            &format!("{} stopped.", text(&s["rides"][i]["name"])),
        );
        no_heroes(s, heroes);
    } else {
        if s["special"]["rideId"] == b["rideId"] {
            return Err(conflict(
                "Resolve this Ride’s Special Action before changing the driver.",
            ));
        }
        if s["turn"] != "action" || !list(&s["rolled"]).is_empty() {
            return Err(conflict(
                "Change drivers before anyone rolls on an Action Turn.",
            ));
        }
        if !list(&s["rides"][i]["heroes"]).contains(&b["driverId"])
            || !heroes.iter().any(|h| h.id() == b["driverId"])
        {
            return Err(conflict("Choose an active Hero from that Ride."));
        }
        s["rides"][i]["driverId"] = b["driverId"].clone()
    }
    Ok(())
}
fn advance(s: &mut Value, b: &Value, heroes: &[Hero]) -> Result<()> {
    if !s["special"].is_null() {
        return Err(conflict(
            "Resolve the pending Special Action before ending this turn.",
        ));
    }
    let action = s["turn"] == "action";
    let rolled = list(&s["rolled"]);
    if b["type"] == "shortcut" {
        let left = n(&s["need"]) - n(&s["filled"]);
        if !action || !rolled.is_empty() || n(&s["speed"]) <= left {
            return Err(conflict(
                "An early win requires starting an Action Turn with Speed greater than the unfilled Need.",
            ));
        }
        track::fill(s, left);
        return Ok(());
    }
    if moving(s).any(|crew| !heroes.iter().any(|h| h.id() == crew["driverId"])) {
        return Err(conflict(
            "Each moving Ride needs an active driver. Change drivers or stop the Ride.",
        ));
    }
    no_heroes(s, heroes);
    if !s["result"].is_null() {
        return Ok(());
    }
    let foot = list(&s["rides"]).is_empty();
    if (!action || foot)
        && heroes.iter().any(|h| {
            (!foot || h.sheet["gritLost"] != 12)
                && !list(&s["rolled"]).contains(&h.row["id"])
                && !(action && s["actionSkips"][h.id().to_string()] == s["actionTurn"])
        })
    {
        return Err(conflict(
            "Each participating Hero must keep a roll or leave before this turn can end.",
        ));
    }
    if action {
        track::fill(s, n(&s["speed"]));
        if s["result"].is_null() && s["actionDeadline"] == s["actionTurn"] {
            track::lose(s, "Gone in 60 Seconds · The Action Turn deadline expired.")
        }
        s["reactionDifficulty"] = b
            .get("reactionDifficulty")
            .cloned()
            .unwrap_or_else(|| json!("critical"));
        if s["result"].is_null() {
            s["turn"] = json!("reaction")
        }
    } else {
        if s["minimumSpeed"] == true {
            let min = if let Some(v) = s["minimumTarget"].as_i64() {
                remove(s, "minimumRoll");
                v
            } else {
                let v = random::random(6)? as i64 + 1;
                s["minimumRoll"] = json!(v);
                v
            };
            if min > n(&s["speed"]) {
                track::lose(s, &format!("The Heroes fell below Minimum Speed {min}."))
            }
        }
        if s["result"].is_null() {
            s["turn"] = json!("action");
            s["actionTurn"] = json!(n(&s["actionTurn"]) + 1)
        }
    }
    if s["result"].is_null()
        && let Some(v) = s["countdown"].as_i64()
    {
        s["countdown"] = json!(v - 1);
        if v == 1 {
            track::lose(s, "The countdown ran out.")
        }
    }
    s["rolled"] = json!([]);
    Ok(())
}
pub(super) fn prune(s: &mut Value) {
    if s["special"].is_null() {
        return;
    }
    let participants = list(&s["heroes"]).to_vec();
    let current = s["special"]["heroes"].as_array_mut().unwrap();
    current.retain(|id| participants.contains(id));
    if current.is_empty() {
        remove(s, "special")
    }
}
pub(super) fn apply(g: &mut Game, world: &World, gm: bool, b: &Value) -> Result<Vec<Value>> {
    let (mut group, _, _) = group::stored(g.db, g.room())?;
    let scenes = chases(g, &group)?;
    let op = text(&b["type"]);
    if op == "start" {
        if !gm {
            return Err(reject(403, "The Director starts the chase."));
        }
        let scene = start(g, world, &scenes, b)?;
        save(g, &mut group, scene)?;
        return Ok(vec![]);
    }
    let mut s = scenes
        .into_iter()
        .find(|s| s["id"] == b["chaseId"] && s["version"] == b["version"] && s["result"].is_null())
        .ok_or_else(|| conflict("The chase changed. Review the current turn and try again."))?;
    if !gm
        && !matches!(
            op,
            "leave" | "driver-choice" | "save-ride" | "car-jump" | "crazy-stunt"
        )
    {
        return Err(reject(403, "The Director controls the chase turn."));
    }
    if !s["rideRescueId"].is_null() && !matches!(op, "save-ride" | "confirm-ride-loss") {
        return Err(conflict(
            "Resolve the pending Ride rescue before continuing the chase.",
        ));
    }
    let mut heroes = present(g, world, &s)?;
    let mut rows = vec![];
    match op {
        "save-ride" | "confirm-ride-loss" => rows = damage::decision(g, &mut s, &mut heroes, b)?,
        "car-jump" | "crazy-stunt" => rows = special::feat(g, &mut s, &mut heroes, b)?,
        "special" => special::apply(&mut s, &heroes, b)?,
        "driver-choice" => rows = special::choice(g, &mut s, &mut heroes, b)?,
        "resolve-special-manually" => {
            if s["special"].is_null() {
                return Err(conflict("There is no pending Special Action."));
            }
            let d = track::special(text(&s["special"]["action"]));
            s["note"] = json!(format!("{} resolved at the table.", text(&d["label"])));
            remove(&mut s, "special");
        }
        "leave" | "stop-ride" | "change-driver" => move_crew(&mut s, b, &heroes, g.user.id)?,
        "withdraw" => track::lose(&mut s, "The Heroes withdrew."),
        "countdown" => {
            if !s["countdown"].is_null() {
                return Err(conflict("The countdown is already running."));
            }
            s["countdown"] = b["turns"].clone()
        }
        "minimum-speed" => {
            let t = n(&s["actionTurn"]);
            if t < 3 || t == 3 && s["turn"] == "action" {
                return Err(conflict(
                    "Minimum Speed becomes available after the third Action Turn.",
                ));
            }
            s["minimumSpeed"] = json!(true)
        }
        "spend" => {
            let remaining = n(&s["adrenaline"]) - n(&b["cost"]);
            if remaining < 0 {
                return Err(conflict("The Director has insufficient chase Adrenaline."));
            }
            s["adrenaline"] = json!(remaining);
            s["note"] = b["label"].clone()
        }
        _ => advance(&mut s, b, &heroes)?,
    }
    prune(&mut s);
    if n(&s["speed"]) >= 5 {
        s["highSpeed"] = json!(true)
    }
    s["version"] = json!(n(&s["version"]) + 1);
    save(g, &mut group, s)?;
    Ok(rows)
}
