use super::*;
const INVALID: &str = "The enemy is no longer available to this Hero in an active Core encounter.";
impl Field {
    fn grants(&self, g: &Game, encounter: i64) -> Result<Vec<i64>> {
        Ok(api::rows(
            g.db,
            "SELECT id FROM core_covering_fire WHERE encounter_id=? AND character_id=? ORDER BY id",
            params![encounter, self.hero],
        )?
        .iter()
        .map(|r| n(&r["id"]))
        .collect())
    }
    pub(in crate::game::core) fn describe(
        &self,
        g: &Game,
        world: &World,
        response: &mut Value,
        alive: bool,
    ) -> Result<()> {
        let mut targets = vec![];
        let mut reactions = vec![];
        for t in &self.targets {
            targets.push(json!({"id":t["id"],"name":t["name"],"attackDice":t["attackDice"]}));
            if t["attack"].is_string() {
                reactions
                    .push(json!({"id":t["id"],"name":t["name"],"attackDifficulty":t["attack"]}))
            }
        }
        response["targets"] = json!(targets);
        response["reactionTargets"] = json!(reactions);
        let Some(t) = self.context(g)?.filter(|_| alive) else {
            return Ok(());
        };
        let live = self.targets.iter().any(|v| n(&v["hpCurrent"]) > 0);
        let hero = &mut response["hero"];
        hero["combatCover"] = self.cover(g, world)?;
        hero["coveringFire"] =
            json!({"available":t.action&&live,"reactionDice":self.grants(g,t.encounter)?.len()});
        let until = t.aim["action_turn"].as_i64().map(|r| r + 1);
        let mut aim = json!({"available":t.available&&!t.acted&&live,"ready":t.action&&until==Some(t.number)});
        if until.is_some_and(|end| end >= t.number)
            && let Some(target) = self
                .targets
                .iter()
                .find(|v| v["id"] == t.aim["target_id"] && n(&v["hpCurrent"]) > 0)
        {
            aim["target"] = json!({"id":target["id"],"name":target["name"]});
            aim["weapon"] = json!({"index":t.aim["weapon_index"],"label":t.aim["weapon_label"]});
        }
        hero["aim"] = aim;
        Ok(())
    }

    pub(in crate::game::core) fn effects(
        &self,
        g: &Game,
        a: &Value,
        weapons: &[Value],
        aiming: bool,
    ) -> Result<Value> {
        let target = self.current(a).ok_or_else(|| conflict(INVALID))?;
        let t = self.context(g)?.ok_or_else(|| conflict(INVALID))?;
        let level = text(&t.cover["level"]);
        let reaction = a["reactionDifficulty"].is_string();
        if !reaction && t.cover["full_turn"] == t.number {
            return Err(conflict(
                "This Hero spent the Action Turn moving into Total Cover.",
            ));
        }
        let modifier = if reaction && target["piercing"] == true && level == "partial" {
            0
        } else {
            math::cover_modifier(level, reaction)
        };
        let automatic = reaction && level == "total";
        let mut effects = json!({"modifier":modifier,"automatic":automatic});
        if !reaction && t.action {
            effects["actionTurn"] = json!(t.number)
        }
        if reaction && !automatic {
            let grants = self.grants(g, t.encounter)?;
            effects["grants"] = json!(grants);
            effects["dice"] = json!(if target["relentless"] == true {
                0
            } else {
                grants.len()
            });
        } else if !reaction
            && !aiming
            && let Some(turn) = t.aim["action_turn"].as_i64()
        {
            if t.number == turn || (!t.action && t.number <= turn + 1) {
                return Err(conflict("Wait for the next Action Turn after taking aim."));
            }
            effects["aim"] = t.aim["id"].clone();
            let bonus = t.number == turn + 1
                && t.aim["target_id"] == a["targetId"]
                && n(&target["hpCurrent"]) > 0
                && weapons.iter().any(|w| {
                    w["accurate"] == true
                        && w["index"] == t.aim["weapon_index"]
                        && w["label"] == t.aim["weapon_label"]
                });
            effects["bonus"] = json!(i64::from(bonus))
        }
        Ok(effects)
    }

    pub(in crate::game::core) fn aim(&self, g: &Game, a: &Value, weapon: &Value) -> Result<()> {
        let Some(t) = self.context(g)?.filter(|t| {
            t.action
                && a["reactionDifficulty"].is_null()
                && self.current(a).is_some_and(|v| n(&v["hpCurrent"]) > 0)
        }) else {
            return Err(conflict(
                "Choose an active enemy during the Action Turn to take aim.",
            ));
        };
        if t.aim["action_turn"] == t.number {
            return Err(conflict(
                "This Hero already used this Action Turn to take aim.",
            ));
        }
        if t.acted || !t.available {
            return Err(conflict("This Hero already acted in this Action Turn."));
        }
        g.db.execute("INSERT OR REPLACE INTO core_accurate_aims(encounter_id,character_id,target_id,weapon_index,weapon_label,action_turn) VALUES(?,?,?,?,?,?)",params![t.encounter,self.hero,n(&a["targetId"]),n(&weapon["index"]),text(&weapon["label"]),t.number])?;
        Ok(())
    }

    pub(in crate::game::core) fn commit(&self, g: &Game, a: &Value, effects: &Value) -> Result<()> {
        if let Some(id) = effects["aim"].as_i64()
            && g.db
                .execute("DELETE FROM core_accurate_aims WHERE id=?", [id])?
                == 0
        {
            return Err(conflict("This Hero’s aim was already used. Roll again."));
        }
        // Each grant has its own id. A late grant should survive the roll.
        for grant in list(&effects["grants"]) {
            if g.db.execute(
                "DELETE FROM core_covering_fire WHERE id=? AND encounter_id=? AND character_id=?",
                params![n(grant), n(&a["encounterId"]), self.hero],
            )? == 0
            {
                return Err(conflict(
                    "Covering Fire changed before the Reaction Roll. Roll again to use the current bonus.",
                ));
            }
        }
        if let Some(turn) = effects["actionTurn"].as_i64() {
            g.db.execute("INSERT INTO core_encounter_action_commits(encounter_id,character_id,action_turn) VALUES(?,?,?) ON CONFLICT(encounter_id,character_id) DO UPDATE SET action_turn=excluded.action_turn",params![n(&a["encounterId"]),self.hero,turn])?;
        }
        Ok(())
    }
    pub(in crate::game::core) fn cover_fire(
        &self,
        g: &Game,
        world: &World,
        a: &Value,
        rapid: bool,
        jammed: bool,
    ) -> Result<String> {
        let target = self
            .current(a)
            .filter(|v| {
                n(&v["reactionRound"]) <= 0
                    && n(&v["hpCurrent"]) > 0
                    && a["reactionDifficulty"].is_null()
            })
            .ok_or_else(|| {
                conflict("Choose an active enemy during the Action Turn for Covering Fire.")
            })?;
        if jammed {
            return Ok("Covering Fire jammed · Used one mag".into());
        }
        if target["relentless"] == true {
            return Ok(
                "Covering Fire · Used one mag · No Reaction bonus against this enemy".into(),
            );
        }
        let encounter = n(&a["encounterId"]);
        let mut names = vec![];
        for h in participants(g, world, encounter)?
            .into_iter()
            .filter(|v| rapid || v.id() != self.hero)
        {
            g.db.execute(
                "INSERT INTO core_covering_fire(encounter_id,character_id) VALUES(?,?)",
                params![encounter, h.id()],
            )?;
            names.push(text(&h.row["name"]).to_string());
        }
        let mut label = String::from("Covering Fire · Used one mag");
        if !names.is_empty() {
            label.push_str(&format!(
                " · +1 to the next Reaction Roll for {}",
                names.join(", ")
            ))
        }
        Ok(label)
    }
}
