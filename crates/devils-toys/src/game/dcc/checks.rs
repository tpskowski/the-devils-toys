use super::*;

pub(super) fn roll(g: &mut Game, pc: Pc, b: &Value) -> Result<Output> {
    let rules = pc.rules();
    let invalid = || bad("Check the character's score and roll options.");
    if !b.is_object() || !rules.is_object() {
        return Err(invalid());
    }
    let prepared = check::prepare(&pc.sheet, rules, b).ok_or_else(invalid)?;
    let key = text(&b["key"]);
    let encounter: Option<i64> =
        if key == "initiative" && pc.world.def["initiative"]["model"] == "individual" {
            g.db.query_row(
                "SELECT id FROM encounters WHERE room_id=? AND active=1",
                [g.room()],
                |r| r.get(0),
            )
            .optional()?
        } else {
            None
        };
    let mut roller = Roller::new(g, &json!([pc.guard()?, encounter]))?;
    let roll = roller.standard(g, text(&prepared["die"]))?;
    let face = n(&roll.value["total"]);
    let total = face + n(&prepared["bonus"]);
    let body = format!(
        "{} · {} · {} → {}",
        pc.name(),
        text(&prepared["label"]),
        text(&prepared["formula"]),
        check::result(&prepared, face, key == "luck")
    );
    let raw = text(&roll.value["detail"]);
    let rule = &prepared["rule"];
    let mut detail = format!("{} · {raw}", text(&prepared["formula"]));
    let skill = if check::thief(key) && rule.is_object() {
        let mut skill = json!({"character":pc.id,"skill":key,"total":total});
        if let Some(t) = prepared.get("target") {
            skill["dc"] = t.clone()
        }
        if face == 1
            && let Some(t) = rule.get("naturalOne")
        {
            skill["trigger"] = t.clone()
        }
        if let Some(t) = rule.get("failure") {
            skill["failure"] = t.clone()
        }
        let class = &rules["classes"][text(&pc.sheet["class"])];
        let fallback = rules::integer(&pc.sheet["level"])
            .filter(|&l| l > 0)
            .and_then(|l| class["rows"].get((l - 1) as usize))
            .map(|r| text(&r["luckDie"]));
        let die = pc.sheet["luckDie"]
            .as_str()
            .filter(|v| !v.is_empty())
            .or(fallback)
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let die = die.strip_prefix("1d").or_else(|| die.strip_prefix('d'));
        if let Some(side) = die
            .and_then(|v| v.parse::<i64>().ok())
            .filter(|v| devils_rules::tables::SIDES.contains(v))
            && die == Some(side.to_string().as_str())
            && (!rules["combat"].is_object()
                || list(&rules["combat"]["dice"]).iter().any(|d| d == side))
        {
            skill["luckDie"] = json!(format!("d{side}"))
        }
        detail = format!("{raw} · skill {:+}", n(&prepared["value"]));
        for (key, value) in [
            ("armor", n(&prepared["armor"])),
            ("extra", n(&b["adjustment"])),
        ] {
            if value != 0 {
                detail.push_str(&format!(" · {key} {value:+}"))
            }
        }
        Some(skill)
    } else {
        None
    };
    let events = animations(g, &roller, [&roll])?;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let id = Writer::new(g).save(&tx, &body, &detail, None, skill.as_ref())?;
    let changed = if let Some(id) = encounter {
        tx.execute("UPDATE encounter_combatants SET initiative=?,updated_at=CURRENT_TIMESTAMP WHERE encounter_id=? AND kind='character' AND character_id=? AND included=1 AND EXISTS (SELECT 1 FROM encounters WHERE id=? AND room_id=? AND active=1)",[total,id,pc.id,id,g.room()])?>0
    } else {
        false
    };
    tx.commit()?;
    if changed {
        g.send("room", g.room(), json!(ServerEvent::EncountersUpdated))
    }
    reply(g, &[id], events, false)
}
pub(super) fn luck(g: &mut Game) -> Result<Output> {
    let points = api::integer(&g.body()["points"], 1, 20)
        .map_err(|_| bad("Choose between 1 and 20 Luck points."))?;
    let source = g.id("messageId");
    let w = Writer::new(g);
    let previous:Option<String>=g.db.query_row("SELECT dcc_skill_json FROM messages WHERE id=? AND room_id=? AND account_id=? AND dcc_skill_json IS NOT NULL",[source,w.room,w.account],|r|r.get(0)).optional()?;
    let raw = previous.ok_or_else(|| missing("Skill check unavailable."))?;
    if g.role(w.room)?.is_none() {
        return Err(missing("Skill check unavailable."));
    }
    let mut skill: Value = serde_json::from_str(&raw)?;
    let conflict = || reject(409, "Luck cannot be burned again on this check.");
    if n(&skill["spent"]) != 0 || n(&skill["sourceId"]) != 0 || text(&skill["luckDie"]).is_empty() {
        return Err(conflict());
    }
    let pc = Pc::owned(g, n(&skill["character"]))?;
    let rules = pc.rules();
    let current = rules::integer(&pc.sheet["luck"])
        .filter(|&v| v >= points && check::skills(&pc.sheet, rules))
        .ok_or_else(|| bad("Check the character’s current Luck."))?;
    let formula = format!("{points}{}", text(&skill["luckDie"]));
    let mut roller = Roller::new(g, &json!([source, skill, pc.guard()?]))?;
    let roll = roller.standard(g, &formula)?;
    let events = animations(g, &roller, [&roll])?;
    let luck = current - points;
    let old = n(&skill["total"]);
    let total = old + n(&roll.value["total"]);
    skill["spent"] = json!(points);
    let mut revised = skill.clone();
    revised["sourceId"] = json!(source);
    revised["total"] = json!(total);
    skill["revisedTotal"] = json!(total);
    let patch = json!({"luck":luck,"startingLuck":rules::integer(&pc.sheet["startingLuck"]).unwrap_or(current),"luckModifier":rules::ability(&json!(luck),rules).map_or(json!(""),Value::from),"dccLastLuckBurn":source});
    let body = format!(
        "{} · {} · Burn Luck → {}",
        pc.name(),
        check::label(text(&skill["skill"])),
        check::thief_result(&revised)
    );
    let detail = format!(
        "{old} + {formula} {} = {total} · Luck {current} → {luck}",
        text(&roll.value["detail"])
    );
    let mut id = 0;
    pc.update(g,patch,|db|{
        if db.execute("UPDATE messages SET dcc_skill_json=? WHERE id=? AND room_id=? AND account_id=? AND dcc_skill_json=?",params![skill.to_string(),source,w.room,w.account,raw])?==0{return Err(conflict())}
        id=w.save(db,&body,&detail,None,Some(&revised))?;
        Ok(())
    })?;
    reply(g, &[id], events, false)
}
