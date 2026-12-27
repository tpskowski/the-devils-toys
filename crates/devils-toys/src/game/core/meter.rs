//! The original meter endpoint labels the immediate response with the
//! login name. Message history uses the seat's current display name.
use super::*;
fn message(g: &Game, id: i64) -> Result<Value> {
    let mut m = chat::by_id(g, id)?;
    m.as_object_mut().unwrap().remove("detail");
    m["displayName"] = m["username"].clone();
    Ok(m)
}
pub(super) fn roll(g: &mut Game) -> Result<Output> {
    let b = g.body().clone();
    let key = text(&b["fieldKey"]);
    let request = text(&b["requestId"]);
    if !keys(&b, &["fieldKey", "expectedCount", "requestId"])
        || !short(&b["fieldKey"])
        || !uuid(&b["requestId"])
        || !b["expectedCount"]
            .as_i64()
            .is_some_and(|c| (0..=24).contains(&c))
    {
        return Err(bad("Invalid check request."));
    }
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let id = g.id("characterId");
    let row =
        accessible(g, id)?.ok_or_else(|| reject(403, "You cannot roll for that character."))?;
    if let Some(prev) = api::rows(
        g.db,
        "SELECT * FROM meter_checks WHERE request_id=?",
        [request],
    )?
    .pop()
    {
        if prev["account_id"] != g.user.id
            || prev["room_id"] != g.room()
            || prev["character_id"] != id
            || prev["field_key"] != key
        {
            return Err(conflict("That check request belongs to another action."));
        }
        return Ok(Output::ok(
            json!({"message":message(g,n(&prev["message_id"]))?,"repeated":true}),
        ));
    }
    let world = World::new(g)?;
    let mut hero = Hero::new(g, &world, row)?;
    let meter = fields(hero.definition())
        .find(|f| f["key"] == key)
        .map(|f| f["meter"].clone())
        .unwrap_or_default();
    let check = &meter["check"];
    if !check.is_object() || meter["presentation"] != "cylinder" {
        return Err(bad("That field has no configured check."));
    }
    let roulette = key == "lethalBullets" && hero.roulette();
    if roulette
        && g.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM core_roulette_outcomes WHERE check_id=?)",
            [request],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(conflict(
            "That Death Roulette check has already been recorded.",
        ));
    }
    if roulette && (hero.sheet["left-for-dead"] == true || pending(g, id)?) {
        return Err(conflict(
            "Resolve this Hero’s Death Roulette before rolling again.",
        ));
    }
    let max = n(&meter["max"]);
    let before = hero.sheet[key]
        .as_i64()
        .filter(|v| (0..=max).contains(v))
        .ok_or_else(|| bad("Correct the counter before rolling this check."))?;
    if b["expectedCount"] != before {
        return Err(conflict(
            "The bullet count changed. Review it before rolling again.",
        ));
    }
    let roll = bridge::random(n(&check["sides"]) as u64)? as i64 + 1;
    let passed = roll > before;
    let after = if passed || !roulette {
        max.min(before + 1)
    } else {
        before
    };
    let outcome = if passed {
        text(&check["successLabel"])
    } else if roulette {
        "Failed — awaiting rescue or the Director’s decision"
    } else {
        text(&check["failureLabel"])
    };
    let mut result = json!({"characterName":hero.row["name"],"label":check["label"],"roll":roll,"before":before,"after":after,"maximum":max,"passed":passed,"outcome":outcome});
    if let Some(v) = meter.get("spinSound") {
        result["spinSound"] = v.clone()
    }
    if let Some(v) = check.get(if passed {
        "successSound"
    } else {
        "failureSound"
    }) {
        result["resultSound"] = v.clone()
    }
    if after != before {
        hero.sheet[key] = json!(after);
        hero.save(g)?
    }
    let body = format!("{} — {}", text(&hero.row["name"]), text(&check["label"]));
    g.db.execute(
        "INSERT INTO messages(room_id,account_id,kind,body) VALUES(?,?,'roll',?)",
        params![g.room(), g.user.id, body],
    )?;
    let mid = g.db.last_insert_rowid();
    if roulette && !passed {
        g.db.execute("INSERT INTO core_roulette_outcomes(check_id,room_id,character_id,bullets) VALUES(?,?,?,?)",params![request,g.room(),id,before])?;
    }
    g.db.execute("INSERT INTO meter_checks(message_id,request_id,account_id,room_id,character_id,field_key,result_json) VALUES(?,?,?,?,?,?,?)",params![mid,request,g.user.id,g.room(),id,key,result.to_string()])?;
    let m = message(g, mid)?;
    tx.commit()?;
    broadcast(g, &m);
    characters::changed(g, &hero.row)?;
    Ok(Output::ok(json!({"message":m,"repeated":false})))
}
