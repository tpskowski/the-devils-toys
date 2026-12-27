use super::*;
struct Context<'a> {
    actor: Writer,
    origin: Option<i64>,
    draft: Option<String>,
    index: i64,
    option: i64,
    target: &'a str,
}
impl Context<'_> {
    fn prior(&self, db: &Connection, option: i64) -> Result<Option<Value>> {
        if let Some(id) = self.origin {
            return Ok(api::rows(db,"SELECT mercurial_result_json,detail FROM messages WHERE mercurial_message_id=? AND mercurial_effect_index=? AND mercurial_option=? AND mercurial_target=?",params![id,self.index,option,self.target])?.pop());
        }
        let Some(draft) = &self.draft else {
            return Ok(None);
        };
        Ok(api::rows(db,"SELECT mercurial_result_json,detail FROM messages WHERE room_id=? AND account_id=? AND mercurial_draft=? AND mercurial_effect_index=? AND mercurial_option=? AND mercurial_target=? AND mercurial_result_json IS NOT NULL",params![self.actor.room,self.actor.account,draft,self.index,option,self.target])?.pop())
    }
    fn replay(&self, db: &Connection) -> Result<Option<Output>> {
        let Some(row) = self.prior(db, self.option)? else {
            return Ok(None);
        };
        let mut result = json!({"completed":true});
        if self.draft.is_some()
            && let Some(v) = row["mercurial_result_json"].as_str()
        {
            result["result"] = serde_json::from_str(v)?
        }
        Ok(Some(Output::ok(result)))
    }
    fn steps(
        &self,
        db: &Connection,
        spell: &Spell,
        score: i64,
        title: &str,
    ) -> Result<Vec<String>> {
        let Some(id) = self.origin else {
            return Ok(vec![]);
        };
        let row=api::rows(db,"SELECT dcc_cast_json,body,detail FROM messages WHERE id=? AND room_id=? AND account_id=? AND kind='roll'",[id,self.actor.room,self.actor.account])?.pop().unwrap_or_default();
        let cast = row["dcc_cast_json"]
            .as_str()
            .map(serde_json::from_str::<Value>)
            .transpose()?
            .unwrap_or_default();
        let reminder = text(&row["detail"])
            .lines()
            .find_map(|s| s.strip_prefix("Mercurial magic: "))
            .and_then(|s| s.split(" · ").nth(self.index as usize))
            .and_then(|s| s.split('.').next());
        let matches = if cast.is_object() {
            cast["characterId"] == spell.pc.id
                && cast["spell"] == spell.name()
                && cast["effects"][self.index as usize] == score
        } else {
            text(&row["body"]).split(" → ").next().unwrap_or_default()
                == format!("{} casts {}", spell.pc.name(), spell.name())
        };
        if !matches || reminder != Some(title) {
            return Err(reject(409, "This chat result does not match the spell."));
        }
        Ok(api::strings(&cast["rolledSteps"]))
    }
    fn store(&self, tx: &Connection, body: &str, detail: &str, res: &Value) -> Result<i64> {
        let tracked = self.origin.is_some() || self.draft.is_some();
        tx.execute("INSERT INTO messages(room_id,account_id,kind,body,detail,mercurial_message_id,mercurial_effect_index,mercurial_option,mercurial_draft,mercurial_target,mercurial_result_json) VALUES (?,?,'roll',?,?,?,?,?,?,?,?)",
          params![self.actor.room,self.actor.account,body,detail,self.origin,tracked.then_some(self.index),if tracked{self.option}else{0},self.draft,self.target,res.to_string()])?;
        Ok(tx.last_insert_rowid())
    }
}
pub(super) fn apply(g: &mut Game, s: &Spell) -> Result<Output> {
    let (b, magic) = (s.b, s.magic);
    let index = n(&b["index"]);
    let option = n(&b["option"]);
    let unavailable = || bad("No such roll for this spell.");
    let score = s.stats["effects"][index as usize]
        .as_i64()
        .ok_or_else(unavailable)?;
    let actions = &magic["actions"][score.to_string()];
    if text(&actions[option as usize]["label"]).is_empty() {
        return Err(unavailable());
    }
    let desc = spells::mercurial(&s.md, score)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| reject(422, "Mercurial magic table unavailable."))?;
    let heading = desc.split('.').next().unwrap_or_default();
    if b["expectedEffect"]
        .as_str()
        .is_some_and(|v| !v.is_empty() && v != heading)
    {
        return Err(reject(
            409,
            "The spell’s mercurial effect has changed since this casting.",
        ));
    }
    let needs_target = list(actions).iter().any(|a| !text(&a["target"]).is_empty());
    let creature = text(&b["creature"]);
    if needs_target && creature.is_empty() {
        return Err(bad("Enter the affected creature’s name."));
    }
    let target = if needs_target {
        creature.to_lowercase()
    } else {
        String::new()
    };
    let origin = b["sourceId"].as_i64();
    let draft = if origin.is_none() { s.draft() } else { None };
    let context = Context {
        actor: Writer::new(g),
        origin,
        draft,
        index,
        option,
        target: &target,
    };
    let steps = context.steps(g.db, s, score, heading)?;
    if steps.contains(&spells::step(index, option, &target)) {
        return Ok(Output::ok(json!({"completed":true})));
    }
    if let Some(output) = context.replay(g.db)? {
        return Ok(output);
    }
    if score == magic["loss"] && option == 1 {
        let trigger = context.prior(g.db, 0)?;
        let blocked = if let Some(row) = trigger {
            match row["mercurial_result_json"].as_str() {
                Some(raw) => serde_json::from_str::<Value>(raw)?["spellLost"] == false,
                None => text(&row["detail"]).ends_with("\nNo spell lost."),
            }
        } else {
            !steps.contains(&spells::step(index, 0, ""))
        };
        if b["lacksSpell"] != true || blocked {
            return Err(reject(
                409,
                "Damage requires triggered spell loss and a caster without an eligible spell.",
            ));
        }
    }
    let key = format!("{index}-{score}");
    let state = s.known["mercurialState"]
        .get(&key)
        .cloned()
        .unwrap_or_else(|| json!({}));
    let due = n(&state["karmaDue"]);
    if score == magic["karma"] && due != 0 && due != if option != 0 { -1 } else { 1 } {
        return Err(bad("Reverse the previous karmic modifier on this casting."));
    }
    if score == magic["dispel"] && state["dispelled"] == true
        || score == magic["persistentCondition"] && n(&state["condition"]) != 0
    {
        return Err(reject(
            409,
            "This effect has already been resolved for this spell.",
        ));
    }
    let rule = spells::Effect {
        score,
        option: option as usize,
        text: &desc,
        rank: n(&s.entry()["rank"]),
        sheet: &s.pc.sheet,
        state: &state,
        target: n(&b["targetBonus"]),
        expression: text(&b["expression"]),
    };
    let mut roller = s.roller(g, true)?;
    let mut rolls = vec![];
    let legacy = !s.pc.rules()["play"]["spells"].is_object();
    let result = rule.run(magic, legacy, |expr| {
        let roll = roller.standard(g, expr)?;
        let value = n(&roll.value["total"]);
        rolls.push(roll);
        Ok(value)
    })?;
    roller.finish(g)?;
    let label = format!("{} · {heading}", s.name());
    let mut events = vec![];
    for roll in &rolls {
        if let Some(a) = roller.animation(g, roll, Some(&label))? {
            events.push(a)
        }
    }
    let total = rolls.last().map_or(0, |r| n(&r.value["total"]));
    let body = format!("{label} → {total} · Mercurial magic");
    let mut lines = api::strings(&result["lines"]);
    if !target.is_empty() {
        lines.insert(0, format!("Target: {creature}"))
    }
    let mut patch = json!({});
    if result["next"] != state {
        s.set_spells(&mut patch)?;
        let slot = &mut patch["spells"][s.index];
        if !slot["mercurialState"].is_object() {
            slot["mercurialState"] = json!({})
        }
        slot["mercurialState"][key] = result["next"].clone()
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if let Some(output) = context.replay(&tx)? {
        return Ok(output);
    }
    let changed = s.save(&tx, &patch)?;
    let id = context.store(&tx, &body, &lines.join("\n"), &result)?;
    tx.commit()?;
    s.publish(g, id, changed, &events)?;
    Ok(Output::ok(json!({"result":result,"diceAnimations":events})))
}
