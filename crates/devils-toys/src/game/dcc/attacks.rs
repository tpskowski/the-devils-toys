use super::*;
type Round = (i64, i64, Option<i64>);
fn round(db: &Connection, room: i64, pc: i64, tracked: bool) -> Result<Option<Round>> {
    if !tracked {
        return Ok(None);
    }
    Ok(db.query_row("SELECT e.id,e.dcc_round,d.result FROM encounters e
      JOIN encounter_combatants c ON c.encounter_id=e.id AND c.included=1 AND c.kind='character'
      LEFT JOIN dcc_round_deeds d ON d.encounter_id=e.id AND d.character_id=c.character_id AND d.round=e.dcc_round
      WHERE e.room_id=? AND e.active=1 AND c.character_id=?",[room,pc],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?)
}
/// The bonus die is part of the same throw as the action. Its flat
/// modifier contributes to damage as well as to the total.
fn pool(roller: &mut Roller, g: &Game, hand: &Value, deed: &str) -> Result<Roll> {
    let action = format!("1d{}", n(&hand["sides"]));
    if deed.is_empty() {
        return roller.standard(g, &action);
    }
    roller.bundle(g,&json!(["attack",action,deed]),&Value::Null,|mode|{
        let hit=mode.standard(&action,0)?;
        let extra=mode.standard(deed,list(&hit["dice"]).len())?;
        let mut dice=list(&hit["dice"]).to_vec();
        for mut d in list(&extra["dice"]).iter().cloned(){d["group"]=json!(n(&d["group"])+1);dice.push(d)}
        let mut rolls=list(&hit["rolls"]).to_vec();
        rolls.extend_from_slice(list(&extra["rolls"]));
        Ok(json!({"expression":format!("{} + {}",text(&hit["expression"]),text(&extra["expression"])),"dice":dice,
            "rolls":rolls,"keptRolls":rolls,"droppedRolls":[],"modifier":extra["modifier"],"total":n(&hit["total"])+n(&extra["total"]),
            "detail":format!("{} + {}",text(&hit["detail"]),text(&extra["detail"]))}))
    })
}
pub(super) fn roll(g: &mut Game, pc: Pc, b: &Value) -> Result<Output> {
    let rules = pc.rules();
    if !rules["combat"].is_object() || !b.is_object() {
        return Err(bad(combat::INVALID));
    }
    let mut stock = Value::Null;
    if rules["inventory"].is_object() && !rules::inventory::valid(&pc.sheet["dccInventory"]) {
        stock = items::overlay(g, &pc.world.def, &pc.world.state)?["equipment"].take()
    }
    let plan = combat::Attack::prepare(&pc.sheet, rules, &stock, b).map_err(|e| {
        let msg = e.to_string();
        if msg == combat::MISSING_WEAPON {
            reject(409, msg)
        } else {
            bad(msg)
        }
    })?;
    let w = Writer::new(g);
    let tracked = plan.reuse || plan.limited.is_some();
    let active = round(g.db, w.room, pc.id, tracked)?;
    let limit = active
        .zip(plan.limited)
        .map(|((id, step, _), key)| (id, pc.id, step, key));
    let exhausted = || reject(409, "This attack has already been used this round.");
    if let Some(params)=limit&&g.db.query_row("SELECT EXISTS(SELECT 1 FROM encounter_action_uses WHERE encounter_id=? AND character_id=? AND round=? AND action=?)",params,|r|r.get::<_,bool>(0))?{return Err(exhausted())}
    let previous = if let Some((_, _, value)) = active.filter(|_| plan.reuse) {
        value
    } else if b["sameRound"] == true {
        if !plan.reuse {
            return Err(bad("This attack has no round bonus die."));
        }
        Some(g.db.query_row("SELECT json_extract(dcc_attack_json,'$.deed.total') FROM messages WHERE room_id=? AND account_id=? AND json_extract(dcc_attack_json,'$.deed.character')=? AND json_extract(dcc_attack_json,'$.deed.reused') IS NOT 1 ORDER BY id DESC LIMIT 1",[w.room,w.account,pc.id],|r|r.get::<_,i64>(0)).optional()?.ok_or_else(||reject(409,"Roll the first attack of the round before reusing its bonus."))?)
    } else {
        None
    };
    let changed = || {
        reject(
            409,
            "The combat round or bonus roll changed. Roll the attack again.",
        )
    };
    let guard = json!([active, previous, pc.guard()?]);
    if let Some(p) = g.data["prepared"].get(0)
        && p["key"][0][5] != guard
    {
        return Err(changed());
    }
    let mut roller = Roller::new(g, &guard)?;
    let mut rolls = vec![];
    for hand in plan.hands() {
        let deed = if previous.is_some() || !rolls.is_empty() {
            ""
        } else {
            plan.deed
        };
        rolls.push(pool(&mut roller, g, hand, deed)?)
    }
    let events = animations(g, &roller, &rolls)?;
    let faces = rolls
        .iter()
        .map(|r| n(&r.value["rolls"][0]))
        .collect::<Vec<_>>();
    let bonus = previous.unwrap_or_else(|| n(&rolls[0].value["total"]) - faces[0]);
    let records = plan.records(
        pc.name(),
        pc.id,
        &faces,
        bonus,
        previous.is_some(),
        active.map(|r| r.1),
    )?;
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if active != round(&tx, w.room, pc.id, tracked)? {
        return Err(changed());
    }
    if let Some(params)=limit&&tx.execute("INSERT OR IGNORE INTO encounter_action_uses(encounter_id,character_id,round,action) VALUES(?,?,?,?)",params)?==0{return Err(exhausted())}
    if let Some((id, step, None)) = active.filter(|_| plan.reuse) {
        tx.execute(
            "INSERT INTO dcc_round_deeds(encounter_id,character_id,round,result) VALUES(?,?,?,?)",
            [id, pc.id, step, bonus],
        )?;
    }
    let mut ids = vec![];
    for r in records {
        ids.push(w.save(
            &tx,
            text(&r["body"]),
            text(&r["detail"]),
            Some(&r["record"]),
            None,
        )?)
    }
    tx.commit()?;
    reply(g, &ids, events, true)
}
