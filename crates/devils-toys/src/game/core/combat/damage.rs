use super::*;
use rules::difficulty as d;
use std::collections::HashMap;
impl Field {
    fn allies(&self, g: &Game, world: &World, a: &Value) -> Result<Vec<Hero>> {
        Ok(participants(g, world, n(&a["encounterId"]))?
            .into_iter()
            .filter(|h| h.id() != self.hero)
            .collect())
    }
    pub(in crate::game::core) fn exposure(
        &self,
        g: &Game,
        world: &World,
        a: &Value,
        risk: &Value,
    ) -> Result<Value> {
        let allies = self.allies(g, world, a)?;
        let select = |ids: &[Value]| -> Result<Vec<Value>> {
            let v = allies
                .iter()
                .filter(|h| ids.contains(&h.row["id"]))
                .map(|h| json!({"name":h.row["name"],"id":h.id()}))
                .collect::<Vec<_>>();
            if v.len() != ids.len() {
                return Err(conflict(
                    "Choose each eligible ally only once in each list.",
                ));
            }
            Ok(v)
        };
        Ok(json!({"melee":select(list(&risk["melee"]))?,"nearby":select(list(&risk["nearby"]))?}))
    }
    pub(in crate::game::core) fn shoot(
        &self,
        g: &Game,
        world: &World,
        roll: &Value,
        snake: i64,
        blast: i64,
    ) -> Result<Vec<Value>> {
        let a = &roll["attack"];
        if self.current(a).is_none() {
            return Err(conflict(
                "The encounter changed before the shooting Gamble was kept.",
            ));
        }
        let exposure = &roll["shootingGamble"];
        let mut risks = list(&exposure["melee"])
            .iter()
            .map(|v| (n(&v["id"]), snake))
            .collect::<HashMap<_, _>>();
        if blast > 0 {
            for h in list(&exposure["nearby"]) {
                risks
                    .entry(n(&h["id"]))
                    .and_modify(|v| *v = (*v).max(blast))
                    .or_insert(blast);
            }
        }
        let allies = self
            .allies(g, world, a)?
            .into_iter()
            .filter(|h| risks.contains_key(&h.id()))
            .collect::<Vec<_>>();
        if allies.len() != risks.len() {
            return Err(conflict(
                "One of the exposed Heroes is no longer eligible for this shooting Gamble.",
            ));
        }
        let mut losses = vec![];
        for mut h in allies {
            let (Some(grit), Some(points)) = (h.count("gritLost", 12), h.count("adrenaline", 6))
            else {
                return Err(conflict(format!(
                    "Correct {}’s Grit and Adrenaline before applying the shooting Gamble.",
                    text(&h.row["name"])
                )));
            };
            let loss = d::grit(grit, points, risks[&h.id()]);
            if loss["after"] != grit {
                h.sheet["gritLost"] = loss["after"].clone();
                if n(&loss["adrenalineGained"]) > 0 {
                    h.sheet["adrenaline"] = loss["adrenalineAfter"].clone()
                }
                h.save(g)?;
            }
            losses.push(json!({"row":h.row,"loss":loss}));
        }
        Ok(losses)
    }
    pub(in crate::game::core) fn attack(
        &self,
        g: &Game,
        roll: &Value,
        b: &Value,
        budget: i64,
    ) -> Result<Value> {
        let a = &roll["attack"];
        let target=self.current(a).filter(|v|v["defense"]==a["defense"]).ok_or_else(||conflict("The attack’s Hero or target changed. Keep the result without applying the encounter attack."))?;
        let damage = |extra| {
            math::attack(
                &roll["result"],
                target,
                b["attackHitLimit"].as_i64().unwrap_or(27),
                budget,
                extra,
            )
        };
        let base = damage(0);
        let combo = n(&b["combo"]);
        if combo != 0 && base["after"] == target["hpCurrent"] {
            return Err(conflict("Combo requires a hit that marks enemy Grit."));
        }
        let mut result = if combo == 0 {
            base.clone()
        } else {
            damage(combo)
        };
        let after = result["after"].as_f64().unwrap_or_default();
        let lost = n(&target["hpCurrent"]) as f64 - after;
        if lost != 0. {
            g.db.execute(
                "UPDATE encounter_combatants SET hp_current=? WHERE id=?",
                params![after, n(&a["targetId"])],
            )?;
        }
        let adrenaline = n(&result["adrenaline"]);
        if adrenaline != 0 {
            g.db.execute(
                "UPDATE encounters SET core_adrenaline=core_adrenaline+? WHERE id=?",
                params![adrenaline, n(&a["encounterId"])],
            )?;
        }
        result["lost"] = if lost.fract() == 0. {
            json!(lost as i64)
        } else {
            json!(lost)
        };
        result["combo"] = json!(base["after"].as_f64().unwrap_or_default() as i64 - after as i64);
        Ok(result)
    }
    pub(in crate::game::core) fn feats(
        &self,
        g: &Game,
        world: &World,
        roll: &Value,
        b: &Value,
        damage: &Value,
    ) -> Result<(Value, bool)> {
        let a = &roll["attack"];
        let mut row = Value::Null;
        let combo = n(&b["combo"]);
        let reload = b["punchReload"] == true;
        if (combo != 0 || reload) && a.is_object() {
            let mut h = active(g, world, g.user.id)?
                .filter(|h| {
                    h.id() == self.hero
                        && h.sheet["left-for-dead"] != true
                        && (combo == 0 || rules::hero::has(&h.sheet, "combo"))
                        && (!reload || rules::hero::has(&h.sheet, "punch-reload"))
                })
                .ok_or_else(|| conflict("The active Hero cannot use this combat Feat."))?;
            let points = h
                .adrenaline()
                .filter(|p| *p >= combo && (!reload || *p != 6))
                .ok_or_else(|| {
                    conflict("The Hero’s current Adrenaline does not allow this combat Feat.")
                })?;
            if reload&&g.db.execute("INSERT OR IGNORE INTO core_punch_reloads(encounter_id,character_id) VALUES(?,?)",params![n(&a["encounterId"]),h.id()])?==0{return Err(conflict("This Hero has already used Punch Reload in this encounter."))}
            let change = i64::from(reload) - n(&damage["combo"]);
            if change != 0 {
                h.sheet["adrenaline"] = json!(points + change);
                h.save(g)?;
                row = h.row
            }
        }
        let shot = &roll["shotWeapon"];
        if a.is_object() && shot.is_object() {
            if !self
                .current(a)
                .is_some_and(|v| v["defense"] == a["defense"])
            {
                return Err(conflict("The target changed before the shot was kept."));
            }
            let assessment = d::assess(&roll["result"], text(&a["defense"]));
            if assessment["met"] != assessment["required"] {
                let mut h = active(g, world, g.user.id)?
                    .filter(|h| h.id() == self.hero)
                    .ok_or_else(|| conflict("The active Hero changed before the shot was kept."))?;
                let weapon = h
                    .weapons(g, world)?
                    .into_iter()
                    .find(|w| {
                        w["index"] == shot["index"]
                            && w["label"] == shot["label"]
                            && w["ammo"]["loaded"] == true
                    })
                    .ok_or_else(|| {
                        conflict("The weapon or loaded mag changed before the shot was kept.")
                    })?;
                rules::equipment::spend(&mut h.sheet, &weapon);
                h.save(g)?;
                return Ok((h.row, true));
            }
        }
        Ok((row, false))
    }
}
