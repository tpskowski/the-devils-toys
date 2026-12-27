use super::*;

pub(super) fn apply(g: &mut Game) -> Result<Output> {
    let b = g.body().clone();
    let a = &b["action"];
    let kind = text(&a["type"]);
    let valid = match kind {
        "exchange" | "extreme" => keys(a, &["type"]),
        "clear-condition" => keys(a, &["type", "key"]) && short(&a["key"]),
        _ => false,
    };
    if !valid
        || !keys(&b, &["action", "requestId", "expectedSpotlight"])
        || !uuid(&b["requestId"])
        || !b["expectedSpotlight"]
            .as_i64()
            .is_some_and(|c| (0..=3).contains(&c))
    {
        return Err(bad("Choose a Spotlight action and a valid request."));
    }
    let id = g.id("characterId");
    let request = text(&b["requestId"]);
    let expected = n(&b["expectedSpotlight"]);
    let mut action = json!({"type":kind});
    if kind == "clear-condition" {
        action["key"] = a["key"].clone()
    }
    let payload =
        json!({"characterId":id,"expectedSpotlight":expected,"action":action}).to_string();
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let row = accessible(g, id)?
        .filter(|r| r["owner_account_id"] == g.user.id)
        .ok_or_else(|| reject(403, "Only the Hero’s player can use their Spotlight."))?;
    if row["system"] != "outgunned" || !row["creation_json"].is_null() {
        return Err(bad("This action requires a finished Core Hero."));
    }
    if let Some(receipt)=api::rows(g.db,"SELECT request_json,result_json FROM core_spotlight_actions WHERE room_id=? AND account_id=? AND request_id=?",params![g.room(),g.user.id,request])?.pop(){
 if receipt["request_json"]!=payload{return Err(conflict("This request was already used for another action."))}
 return Ok(Output::ok(serde_json::from_str(text(&receipt["result_json"]))?))
 }
    let world = World::new(g)?;
    let mut hero = Hero::new(g, &world, row)?;
    if !hero.core() {
        return Err(bad("This action requires a Core Hero."));
    }
    if hero.count("spotlight", 3) != Some(expected) {
        return Err(conflict(
            "Spotlight changed. Review the sheet and try again.",
        ));
    }
    let mut coin = None;
    let mut detail = None;
    let label = if kind == "exchange" {
        if hero.count("adrenaline", 6) != Some(6)
            || expected == 3
            || !hero.uses("recovery-resource", "adrenaline")
        {
            return Err(conflict(
                "The exchange needs six Adrenaline and room for one more Spotlight.",
            ));
        }
        hero.sheet["adrenaline"] = json!(0);
        hero.sheet["spotlight"] = json!(expected + 1);
        "exchanged 6 Adrenaline for 1 Spotlight".to_owned()
    } else {
        if expected == 0 {
            return Err(conflict("This Hero has no Spotlight to spend."));
        }
        let action = if kind == "clear-condition" {
            let key = text(&a["key"]);
            let label = rules::conditions(hero.definition())
                .find(|f| f["key"] == key && hero.sheet[key] == true)
                .map(|f| text(&f["label"]).to_owned())
                .ok_or_else(|| conflict("Choose a marked Condition that Spotlight can clear."))?;
            hero.sheet[key] = json!(false);
            format!("spent a Spotlight to clear {label}")
        } else {
            "spent a Spotlight for an Extreme Success".to_owned()
        };
        if heat_status(g)?["locked"] != true {
            coin = Some(if bridge::random(2)? == 0 {
                "Heads"
            } else {
                "Tails"
            })
        }
        hero.sheet["spotlight"] = json!(expected - i64::from(coin != Some("Tails")));
        detail = Some(match coin {
            Some("Tails") => "Tails · Regained 1 Spotlight",
            Some(v) => v,
            None => "Showdown · Spotlight spent",
        });
        action
    };
    hero.save(g)?;
    let body = format!("{} {label}.", text(&hero.row["name"]));
    let message = chat::insert(g, "roll", &body, detail)?;
    let mut result = json!({"message":message});
    if let Some(v) = coin {
        result["coin"] = json!(v)
    }
    g.db.execute("INSERT INTO core_spotlight_actions(room_id,account_id,request_id,request_json,result_json) VALUES(?,?,?,?,?)",params![g.room(),g.user.id,request,payload,result.to_string()])?;
    tx.commit()?;
    broadcast(g, &message);
    characters::changed(g, &hero.row)?;
    Ok(Output::json(201, result))
}
