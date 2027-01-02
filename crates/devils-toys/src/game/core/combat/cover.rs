use super::*;

impl Field {
    pub(in crate::game::core) fn cover(&self, g: &Game, world: &World) -> Result<Value> {
        let Some(turn) = self.context(g)? else {
            return Ok(Value::Null);
        };
        let mut allies = vec![];
        for h in participants(g, world, turn.encounter)?
            .into_iter()
            .filter(|h| h.id() != self.hero)
        {
            let cover = saved_cover(g, turn.encounter, h.id())?;
            allies.push(json!({"id":h.id(),"name":h.row["name"],"level":cover["level"]}))
        }
        let quick = turn.available && turn.cover["quick_turn"] != turn.number;
        let mut result = json!({"level":turn.cover["level"],"quickAvailable":quick,"fullAvailable":quick&&!turn.acted,"fullSpent":turn.cover["full_turn"]==turn.number,"allies":allies});
        if turn.action {
            result["actionTurn"] = json!(turn.number)
        }
        Ok(result)
    }
    pub(in crate::game::core) fn move_cover(
        &self,
        g: &Game,
        world: &World,
        attack: &Value,
        order: &Value,
        budget: Option<i64>,
    ) -> Result<i64> {
        let options = self.cover(g, world)?;
        let Some(turn) = order["actionTurn"]
            .as_i64()
            .filter(|t| options["actionTurn"] == *t && self.current(attack).is_some())
        else {
            return Err(conflict("The active encounter or Action Turn changed."));
        };
        let ids = list(&order["recipients"]);
        let level = text(&order["level"]);
        let mut people = list(&options["allies"]).to_vec();
        people.push(json!({"id":self.hero,"level":options["level"]}));
        let chosen = people
            .iter()
            .filter(|p| ids.contains(&p["id"]))
            .collect::<Vec<_>>();
        if chosen.len() != ids.len()
            || !(1..=2).contains(&ids.len())
            || ids.len() == 2 && (!ids.contains(&attack["heroId"]) || level == "none")
            || chosen.iter().any(|p| {
                p["level"] == level
                    || p["level"] == "total" && level == "partial"
                    || level == "none" && p["id"] != self.hero
            })
        {
            return Err(conflict(
                "Choose eligible Heroes and a different cover position.",
            ));
        }
        let encounter = n(&attack["encounterId"]);
        let cost = math::cover_cost(level, ids.len());
        if let Some(b) = budget {
            if b < cost {
                return Err(conflict(
                    "This roll has too few extra successes for that cover move.",
                ));
            }
        } else {
            let (permission, field) = if level == "total" {
                ("fullAvailable", "full_turn")
            } else {
                ("quickAvailable", "quick_turn")
            };
            if ids.len() != 1 || options[permission] != true {
                return Err(conflict(
                    "This Hero no longer has the required free action for that cover move.",
                ));
            }
            g.db.execute(&format!("INSERT INTO core_combat_cover (encounter_id, character_id, {field}) VALUES (?, ?, ?)
 ON CONFLICT(encounter_id, character_id) DO UPDATE SET {field}=excluded.{field}"),params![encounter,self.hero,turn])?;
        }
        for id in ids {
            g.db.execute(
                "INSERT INTO core_combat_cover (encounter_id, character_id, level) VALUES (?, ?, ?)
 ON CONFLICT(encounter_id, character_id) DO UPDATE SET level=excluded.level",
                params![encounter, n(id), level],
            )?;
        }
        Ok(if budget.is_some() { cost } else { 0 })
    }
}

pub(in crate::game::core) fn relocate(g: &mut Game) -> Result<Output> {
    g.member()?;
    let order = validate(g, "cover", g.body())?;
    let world = World::new(g)?;
    let invalid = || conflict("Choose your active Core Hero and an encounter target.");
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let hero = active(g, &world, g.user.id)?
        .filter(|h| h.sheet["left-for-dead"] != true)
        .ok_or_else(invalid)?;
    let field = Field::new(g, &world, g.user.id, hero.id())?;
    let attack = field
        .prepare(n(&order["targetId"]), false)
        .ok_or_else(invalid)?;
    let id = n(&order["recipientId"]);
    let level = text(&order["level"]);
    field.move_cover(
        g,
        &world,
        &attack,
        &json!({"actionTurn":order["actionTurn"],"level":level,"recipients":[id]}),
        None,
    )?;
    let name: String =
        g.db.query_row("SELECT name FROM characters WHERE id=?", [id], |r| r.get(0))?;
    let label = math::cover_label(level);
    let action = if level == "total" {
        "Full Turn"
    } else {
        "Quick Action"
    };
    let message = chat::insert(
        g,
        "roll",
        &format!("Combat Cover → {label}"),
        Some(&format!("{name} · {label} · {action}")),
    )?;
    let cover = field.cover(g, &world)?;
    tx.commit()?;
    broadcast(g, &message);
    send(g, ServerEvent::EncountersUpdated);
    Ok(Output::ok(json!({"message":message,"cover":cover})))
}
