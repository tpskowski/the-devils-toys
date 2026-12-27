use super::*;

fn other(b: &Value) -> bool {
    ["expression", "customDie", "attack", "save", "check"]
        .iter()
        .any(|k| !b[*k].is_null() && b[*k] != "")
}
pub(super) fn follow(g: &Game, b: &Value, delegated: bool) -> Result<Value> {
    let f = &b["matchingFollowUp"];
    let r = pending(g);
    let valid = n(&r["expires"]) > now();
    if valid && waiting(r) {
        return Err(conflict(
            "Keep the pending Reaction Roll or withdraw its request before rolling again.",
        ));
    }
    if !f.is_object() {
        return Ok(Value::Null);
    }
    if !valid || r["token"] != f["token"] || delegated && r["privateToRoller"] == true {
        return Err(conflict(
            if g.data["prepared"].is_array() && r["privateToRoller"] != true {
                "This roll was already continued."
            } else {
                "This roll is no longer available to continue."
            },
        ));
    }
    let risk = if f["move"] == "reroll" {
        list(&r["result"]["successes"])
            .iter()
            .any(|v| v["face"] == f["riskFace"])
    } else {
        f["riskFace"].is_null()
    };
    if !list(&r["moves"]).contains(&f["move"])
        || !risk
        || b["matchingPool"].is_object()
        || b.get("count").is_some()
        || other(b)
    {
        return Err(bad(
            "Choose an available roll option and, for a Re-roll, a success to risk.",
        ));
    }
    Ok(r.clone())
}

pub(super) fn source(
    g: &Game,
    world: &World,
    gm: bool,
    request: &Value,
    entry: &mut Value,
) -> Result<Value> {
    if let Some(id) = request["supporting"].get("id") {
        entry["supportingId"] = id.clone()
    }
    if !entry["supportingId"].is_string() {
        return Ok(Value::Null);
    }
    if !gm || !group::core(&world.def, &world.state) {
        return Err(reject(
            403,
            "Only the Director can roll for a Core Supporting Character.",
        ));
    }
    if request["supporting"].is_object()
        && ([
            "hero",
            "targetId",
            "chaseId",
            "treatment",
            "heroHealing",
            "repair",
        ]
        .iter()
        .any(|k| !request[*k].is_null())
            || request["gamble"] == true
            || request["dangerous"] == true)
    {
        return Err(bad("A Supporting Character rolls a single Attribute."));
    }
    supporting::source(g,&entry["supportingId"])?.filter(|v|v["introduced"]==true||entry["private"]==true).ok_or_else(||conflict(if g.data["prepared"].is_array(){"This Supporting Character roll is no longer available."}else{"Choose an active Supporting Character and use a private roll if they are unintroduced."}))
}
pub(super) fn order(b: &Value, hidden: bool, supported: bool) -> Result<Option<&str>> {
    let m = &b["matchingPool"];
    if !m.is_object() {
        return Ok(None);
    }
    let h = &m["hero"];
    let target = m["targetId"].is_number();
    let chase = m["chaseId"].is_string();
    let time = ["treatment", "heroHealing", "repair"]
        .iter()
        .filter(|k| m[**k].is_object())
        .count();
    if time > 0
        && (!h.is_object()
            || m["turn"] != "action"
            || m["difficulty"].is_string()
            || m["dangerous"] == true
            || hidden
            || chase
            || target
            || time > 1)
    {
        return Err(bad(
            "Choose one public Time-Out Action Roll with its prescribed Attribute, Skill, and difficulty.",
        ));
    }
    if !chase && (!m["chaseActionTurn"].is_null() || !m["chaseSpecialId"].is_null()) {
        return Err(bad("Choose the chase for this turn."));
    }
    if target && !h.is_object() {
        return Err(bad("Choose your active Core Hero for an encounter roll."));
    }
    if target && m["turn"] == "reaction" && m["difficulty"].is_string() {
        return Err(bad(
            "An encounter Reaction Roll uses the enemy’s Attack rating.",
        ));
    }
    if chase && (!h.is_object() || target || m["difficulty"].is_string() || hidden) {
        return Err(bad(
            "A chase roll uses the active Hero, the current chase turn, and standard visibility.",
        ));
    }
    let id = equipment(m, h)?;
    let named = h.is_object() || m["supporting"].is_object();
    let count = if named {
        b.get("count").is_none()
    } else {
        (2..=9).contains(&n(&b["count"]))
    };
    if !supported || !count || other(b) {
        return Err(bad(
            "Matching rolls require a supported room and a pool of 2–9 d6.",
        ));
    }
    Ok(id)
}
fn equipment<'a>(m: &Value, h: &'a Value) -> Result<Option<&'a str>> {
    let jam = &h["jamWeapon"];
    let shot = h.get("shot").unwrap_or(jam);
    let second = &shot["second"];
    let cover = &h["coveringFire"];
    let aim = &h["aimWeapon"];
    let sacrifice = &h["sacrifice"];
    let adrenaline = &h["adrenaline"];
    let reaction = m["targetId"].is_number() && m["turn"] == "reaction";
    let valid = m["targetId"].is_number() && !reaction && h["skill"] == "shoot";
    let range = &shot["range"];
    let full = &shot["fullAutoRange"];
    let carefree = shot["carefree"].is_string();
    if m["shootingRisk"].is_object() && !shot.is_object() {
        return Err(bad(
            "Choose a shooting weapon before assigning risk to allies.",
        ));
    }
    if jam.is_object() && h["shot"].is_object()
        || second.is_object() && (full.is_null() || second["index"] == shot["index"])
    {
        return Err(bad(
            "Choose one weapon, or two different weapons for Full Auto.",
        ));
    }
    if range.is_string() && carefree
        || full.is_string() && (range.is_string() && full != range || carefree && full != "medium")
    {
        return Err(bad("Use one range for the whole shot."));
    }
    if shot["carefree"] == "two-handed" && (second.is_object() || cover.is_object()) {
        return Err(bad(
            "A two-handed weapon uses both hands in Carefree Bullets.",
        ));
    }
    if cover.is_object()
        && (range.is_string() && cover["range"] != *range || carefree && cover["range"] != "medium")
    {
        return Err(bad("Use the same range for the shot and Covering Fire."));
    }
    if cover["carefree"] == true && (cover["range"] != "medium" || shot.is_object() && !carefree) {
        return Err(bad("Use Carefree Bullets consistently for this action."));
    }
    let resource = adrenaline.is_object() || sacrifice.is_object();
    if aim.is_object() && (!valid || shot.is_object() || cover.is_object() || resource) {
        return Err(bad(
            "Taking aim uses the Action Turn without an attack, Covering Fire, or dice resources.",
        ));
    }
    let mut ids = [adrenaline, sacrifice, shot, cover, aim]
        .into_iter()
        .filter_map(|v| v["requestId"].as_str())
        .chain(h["reactionRequestId"].as_str());
    let id = ids.next();
    if ids.any(|value| Some(value) != id) {
        return Err(bad("Use one request ID for the roll’s resources."));
    }
    if shot.is_object()
        && (!valid
            || sacrifice["index"] == shot["index"]
            || second.is_object() && sacrifice["index"] == second["index"])
    {
        return Err(bad(
            "Choose an encounter target and use Shoot with the selected weapon.",
        ));
    }
    if cover.is_object()
        && (!valid
            || full.is_string()
            || sacrifice["index"] == cover["index"]
            || shot["index"] == cover["index"]
            || !shot.is_object() && resource)
    {
        return Err(bad(
            "Covering Fire uses one weapon, and an accompanying regular shot uses a different weapon.",
        ));
    }
    if h["reactionRequestId"].is_string() && !reaction {
        return Err(bad(
            "This request must be a linked encounter Reaction Roll.",
        ));
    }
    Ok(id)
}

pub(super) fn replay(g: &Game, id: Option<&str>, body: &Value) -> Result<Option<Output>> {
    let Some(id) = id else { return Ok(None) };
    let row:Option<(String,String)>=g.db.query_row("SELECT request_json,response_json FROM core_roll_spends WHERE room_id=? AND account_id=? AND request_id=?",params![g.room(),g.user.id,id],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let Some((request, response)) = row else {
        return Ok(None);
    };
    if request != serde_json::to_string(body)? {
        return Err(conflict(
            "That resource request was already used for another roll.",
        ));
    }
    let receipt: Value = serde_json::from_str(&response)?;
    if receipt["cleared"] == true {
        return Err(conflict(
            "The resources were already spent and the roll history has been cleared.",
        ));
    }
    Ok(Some(Output::ok(receipt)))
}
