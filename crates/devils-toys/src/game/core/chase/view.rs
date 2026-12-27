use super::*;
pub(super) fn setup(g: &Game, world: &World, scenes: &[Value]) -> Result<Value> {
    let busy = scenes
        .iter()
        .filter(|s| s["result"].is_null())
        .flat_map(|s| list(&s["heroes"]))
        .map(n)
        .collect::<HashSet<_>>();
    let unavailable = rides::unavailable(scenes);
    let heroes = ready(g, world)?
        .iter()
        .filter(|h| !busy.contains(&h.id()))
        .map(|h| api::select(&h.row, &["id", "name"]))
        .collect::<Vec<_>>();
    let assets = rides::all(g)?
        .iter()
        .filter(|r| r.sheet[rides::DESTROYED] != true && !unavailable.contains(&r.id()))
        .map(|r| json!({"id":r.id(),"name":r.row["name"],"armor":r.armor,"speed":r.speed}))
        .collect::<Vec<_>>();
    Ok(json!({"heroes":heroes,"rides":assets}))
}
fn scene(s: &Value, assets: &[Ride], roster: &[Hero], account: i64, director: bool) -> Value {
    let mut v = api::select(
        s,
        &[
            "id",
            "version",
            "name",
            "turn",
            "actionTurn",
            "speed",
            "filled",
            "countdown",
            "minimumSpeed",
            "minimumRoll",
            "minimumTarget",
            "actionDeadline",
            "result",
            "note",
        ],
    );
    if director || s["revealNeed"] == true {
        v["need"] = s["need"].clone()
    }
    if director {
        v["director"] = api::select(s, &["adrenaline", "hotBoxes", "reactionDifficulty"])
    }
    let mut rides = vec![];
    for crew in list(&s["rides"]) {
        let mut ride = api::select(crew, &["driverId", "heroes", "status", "name"]);
        ride["id"] = crew["rideId"].clone();
        if let Some(r) = assets.iter().find(|r| r.id() == crew["rideId"]) {
            ride["name"] = r.row["name"].clone();
            ride["armor"] = json!(r.armor);
        }
        rides.push(ride);
    }
    if rides.len() == 1 && rides[0]["armor"].is_number() {
        v["ride"] = api::select(&rides[0], &["name", "armor"])
    }
    let mut heroes = vec![];
    let mut own = None;
    for h in roster
        .iter()
        .filter(|h| list(&s["heroes"]).contains(&h.row["id"]))
    {
        let id = h.id();
        if h.row["owner_account_id"] == account {
            own = Some(h)
        }
        let crew = moving(s).find(|r| list(&r["heroes"]).contains(&h.row["id"]));
        let mut hero = json!({"id":id,"name":h.row["name"],"rolled":list(&s["rolled"]).contains(&h.row["id"]),"driver":crew.is_some_and(|r|r["driverId"]==id),"skipsAction":s["turn"]=="action"&&s["actionSkips"][id.to_string()]==s["actionTurn"]});
        if let Some(r) = crew {
            hero["rideId"] = r["rideId"].clone()
        }
        heroes.push(hero)
    }
    if let Some(h) = own {
        v["yourHeroId"] = json!(h.id());
        if let Some(index) = driving(s, h)
            && let Some(ride) = assets
                .iter()
                .find(|r| r.id() == s["rides"][index]["rideId"])
            && let Some(points) = h.count("adrenaline", 6)
        {
            let barrier = obstacle(s, index);
            v["driverFeats"] = json!({"adrenaline":points,"barrier":barrier,"carJump":ride.sheet["type.flying"]!=true&&(s["special"].is_null()||barrier)&&has(&h.sheet,"car-jump"),"crazyStunt":s["special"].is_null()&&has(&h.sheet,"crazy-stunt")});
        }
    }
    if let Some(special) = s.get("special") {
        let definition = track::special(text(&special["action"]));
        v["special"] = json!({"label":definition["label"],"rideId":special["rideId"],"heroes":special["heroes"],"driverChoice":special["action"]=="explosive-weapons"})
    }
    if let Some(ride) = rides.iter().find(|r| r["id"] == s["rideRescueId"]) {
        v["rideRescue"] = json!({"rideId":ride["id"],"name":ride["name"]});
        if let Some(points) = own.and_then(|h| h.count("spotlight", 3)).filter(|p| *p > 0) {
            v["rideRescue"]["spotlight"] = json!(points)
        }
    }
    v["rides"] = Value::Array(rides);
    v["heroes"] = Value::Array(heroes);
    v
}
pub(super) fn read(g: &Game, world: &World, gm: bool) -> Result<Output> {
    let scenes = chases(g, &group::stored(g.db, g.room())?.0)?;
    let mut out = json!({});
    if gm {
        out["setup"] = setup(g, world, &scenes)?
    }
    let assets = rides::all(g)?;
    let heroes = ready(g, world)?;
    let views = scenes
        .iter()
        .map(|s| scene(s, &assets, &heroes, g.user.id, gm))
        .collect::<Vec<_>>();
    if let Some(v) = primary(&views) {
        out["chase"] = v.clone()
    }
    out["chases"] = Value::Array(views);
    Ok(Output::ok(out))
}
