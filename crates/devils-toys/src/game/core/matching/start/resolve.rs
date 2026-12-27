use super::*;
use dice::{Roll, Roller};
struct Throw {
    roll: Roll,
    jammed: bool,
    cover: Value,
    progress: Value,
}
fn empty() -> Roll {
    Roll {
        value: json!({"expression":"","total":0,"rolls":[],"keptRolls":[],"droppedRolls":[],"modifier":0,"detail":"","dice":[]}),
        replay: Value::Null,
    }
}
fn outcome(v: &mut Value, label: &str) {
    v["matchingPool"] = pool::evaluate(&[]);
    v["matchingPool"]["label"] = json!(label)
}

impl Action {
    fn result(
        &mut self,
        g: &mut Game,
        world: &World,
        b: &Value,
        jam: &Value,
        roll: &mut Value,
    ) -> Result<Value> {
        let f = &b["matchingFollowUp"];
        let mut dice = self.kept.clone();
        dice.extend(list(&roll["rolls"]).iter().map(n));
        let result = if self.prior.is_object() {
            pool::resolve(&self.prior["result"], &dice, &f["move"], &f["riskFace"])
        } else {
            pool::evaluate(&dice)
        };
        let moves = pool::moves(&dice, &result, &f["move"], result["improved"] == true);
        roll["matchingPool"] = result.clone();
        let r = &mut self.entry;
        merge(
            r,
            json!({"result":result,"pool":dice,"moves":moves,"token":Uuid::new_v4().to_string(),"expires":now()+LIFETIME}),
        );
        let mut progress = result.clone();
        merge(
            &mut progress,
            api::select(r, &["pool", "moves", "gamble", "dangerous"]),
        );
        if r["difficulty"].is_string() {
            progress["assessment"] = assess(r, &r["difficulty"])
        }
        progress["nextToken"] = r["token"].clone();
        progress["expiresAt"] = r["expires"].clone();
        if let Some(name) = r["gritHero"].get("name") {
            if r["selfGamble"] == true {
                progress["gambleHero"] = name.clone()
            }
            if r["dangerous"] == true {
                progress["dangerHero"] = name.clone()
            }
        }
        if r["shootingGamble"].is_object() {
            let names = |key: &str| {
                list(&r["shootingGamble"][key])
                    .iter()
                    .map(|v| v["name"].clone())
                    .collect::<Vec<_>>()
            };
            progress["shootingGamble"] = json!({"melee":names("melee"),"nearby":if r["selfGamble"]==true{names("nearby")}else{vec![]}})
        }
        let a = &r["attack"];
        if a.is_object() {
            let h = combat::active(g, world, g.user.id)?;
            describe_attack(g, h.as_ref(), &mut progress, r)?;
            if a["reactionDifficulty"].is_string() {
                progress["encounterReaction"] = json!(true)
            } else if let Some(turn) = r["coverTurn"].as_i64()
                && !d::jackpot(&result)
            {
                let opts = Field::new(g, world, g.user.id, n(&a["heroId"]))?.cover(g, world)?;
                if opts["actionTurn"] == turn {
                    progress["coverMove"] =
                        json!({"actionTurn":turn,"budget":d::value(&result),"options":opts})
                }
            }
            if a["reactionRound"].is_number() && r["private"] != true && r["gritHero"].is_object() {
                progress["protection"] = json!(true)
            }
        }
        if r["chase"].is_object() {
            progress["chase"] = api::select(&r["chase"], &["turn", "actionTurn"]);
            if let Some(s) = r["chase"]["special"].get("label") {
                progress["chase"]["special"] = s.clone()
            }
        }
        for k in ["treatment", "heroHealing", "repair"] {
            if r[k].is_object() {
                progress[k] = api::select(&r[k], &["name"])
            }
        }
        if r["heroHealing"].is_object() {
            progress["heroHealing"]["condition"] = r["heroHealing"]["label"].clone()
        }
        if self.supporting.is_object() {
            progress["supporting"] = api::select(&self.supporting, &["name"])
        }
        roll["detail"] = json!(self.detail(b, roll, jam, &progress));
        Ok(progress)
    }
    fn throw(
        &mut self,
        g: &mut Game,
        world: &World,
        b: &Value,
        roller: &mut Roller,
    ) -> Result<Throw> {
        let cover = if self.gear.cover["jam"] == true {
            Some(roller.standard(g, "1d6")?)
        } else {
            None
        };
        let cover_value = cover.as_ref().map(|v| v.value.clone()).unwrap_or_default();
        let weapons = self.gear.jam();
        let jam = if weapons.is_empty() {
            None
        } else {
            Some(roller.standard(g, &format!("{}d6", weapons.len()))?)
        };
        let jam_value = jam.as_ref().map(|j| j.value.clone()).unwrap_or_default();
        let jammed = jam
            .as_ref()
            .is_some_and(|v| list(&v.value["rolls"]).contains(&json!(1)));
        let mut progress = Value::Null;
        let roll = if self.gear.cover_only()
            || self.gear.aim.is_object()
            || self.effects["automatic"] == true
        {
            let mut r = cover.unwrap_or_else(empty);
            if self.effects["automatic"] == true {
                r.value["detail"] = json!(format!(
                    "Automatic success in Total Cover against {}",
                    text(&self.entry["attack"]["targetName"])
                ));
                outcome(&mut r.value, "Automatic success")
            } else if self.gear.cover_only() && cover_value.is_object() {
                r.value["detail"] = json!(format!("Jam check {}", cover_value["total"]))
            }
            r
        } else if let Some(mut r) = jam.filter(|_| jammed) {
            let failed = weapons
                .iter()
                .enumerate()
                .filter(|(i, _)| r.value["rolls"][*i] == 1)
                .map(|(_, w)| *w)
                .collect::<Vec<_>>();
            let cost = if self.gear.shots.len() > 1 {
                "the committed mags"
            } else if failed[0]["ammo"]["shots"].is_number() {
                "one munition"
            } else {
                "the loaded mag"
            };
            let names = failed
                .iter()
                .map(|w| text(&w["label"]))
                .collect::<Vec<_>>()
                .join(", ");
            r.value["detail"] = json!(format!(
                "{} · {names} jammed · Lost the Action Roll and {cost}",
                text(&r.value["detail"])
            ));
            r
        } else {
            let expr = format!("{}d6", self.count);
            let mut r = roller.bundle(
                g,
                &json!([expr]),
                &self.prior["diceContinuation"]["fixed"],
                |mode| mode.standard(&expr, 0),
            )?;
            progress = self.result(g, world, b, &jam_value, &mut r.value)?;
            r
        };
        roller.finish(g)?;
        Ok(Throw {
            roll,
            jammed,
            cover: cover_value,
            progress,
        })
    }
    fn commit(
        &mut self,
        g: &Game,
        world: &World,
        b: &Value,
        throw: &mut Throw,
    ) -> Result<Option<Value>> {
        let gear = &self.gear;
        let a = &self.entry["attack"];
        let input = &b["matchingPool"]["hero"];
        let rolled = &mut throw.roll.value;
        if let Some(field) = &self.field {
            if gear.cover.is_object() {
                let jammed = throw.cover["total"] == 1;
                let note =
                    field.cover_fire(g, world, a, gear.cover["rapidFire"] == true, jammed)?;
                let mut notes = vec![text(&rolled["detail"]).to_owned()];
                if !gear.cover_only() && throw.cover.is_object() {
                    notes.push(format!("Covering Fire Jam check {}", throw.cover["total"]))
                }
                notes.push(note);
                rolled["detail"] = json!(
                    notes
                        .into_iter()
                        .filter(|v| !v.is_empty())
                        .collect::<Vec<_>>()
                        .join(" · ")
                );
                if gear.cover_only() {
                    outcome(rolled, if jammed { "Jammed" } else { "Used one mag" })
                }
            }
            if gear.aim.is_object() {
                field.aim(g, a, &gear.aim)?;
                rolled["detail"] = json!(format!(
                    "{} · +1 die against {} on the next Action Turn",
                    text(&gear.aim["label"]),
                    text(&a["targetName"])
                ));
                outcome(rolled, text(&a["targetName"]))
            }
            field.commit(g, a, &self.effects)?;
        }
        let write = self.effects["automatic"] != true
            && (!gear.shots.is_empty()
                || gear.cover.is_object()
                || gear.aim.is_object()
                || input["adrenaline"].is_object()
                || input["sacrifice"].is_object());
        if write && let Some(h) = &mut self.character {
            gear.apply(&mut h.sheet, input, throw.jammed);
            h.save(g)?;
            return Ok(Some(h.row.clone()));
        }
        Ok(None)
    }
    pub(super) fn execute(
        mut self,
        g: &mut Game,
        world: &World,
        b: &Value,
        request: Option<&str>,
        gm: bool,
        delegated: bool,
    ) -> Result<Output> {
        let mut roller = self.roller(g, b)?;
        let mut throw = self.throw(g, world, b, &mut roller)?;
        let label = self.label(b, throw.jammed);
        let animations = present::animation(
            g,
            &roller,
            &throw.roll,
            &label,
            &self.prior["diceContinuation"],
        )?;
        let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
        let changed = self.commit(g, world, b, &mut throw)?;
        let r = &mut self.entry;
        let private = r["private"] == true;
        let message = write(g, r, &label, &throw.roll.value)?;
        let mut response = json!({"roll":throw.roll.value,"message":message,"private":private});
        if throw.progress.is_object() {
            response["matchingProgress"] = throw.progress
        }
        if let Some(id) = request {
            g.db.execute("INSERT INTO core_roll_spends(room_id,account_id,request_id,request_json,response_json) VALUES(?,?,?,?,?)",params![g.room(),g.user.id,id,b.to_string(),response.to_string()])?;
        }
        let notice = if private && r["invisible"] != true {
            Some(chat::insert(g, "roll", "Rolled privately", None)?)
        } else {
            None
        };
        tx.commit()?;
        if let Some(m) = notice {
            broadcast(g, &m)
        }
        if !private {
            broadcast(g, &message)
        } else {
            let event = json!({"type":"message","message":message});
            if !gm {
                g.send("gm", g.room(), event.clone())
            }
            if delegated {
                g.send_to(g.user.id, g.room(), event)
            }
        }
        if let Some(row) = changed {
            characters::changed(g, &row)?
        }
        if self.gear.cover.is_object()
            || !list(&self.effects["grants"]).is_empty()
            || self.field.is_some() && r["attack"]["reactionDifficulty"].is_null()
        {
            send(g, "encounters-updated")
        }
        dice::animate(
            g,
            if !private {
                "room"
            } else if gm {
                "roller"
            } else {
                "roller-and-gms"
            },
            &animations,
        );
        if r["token"].is_string() {
            r["displayName"] = message["displayName"].clone();
            if !list(&r["moves"]).is_empty()
                && let Some(first) = animations.first()
                && let Some(next) = present::continuation(first, &r["result"])
            {
                r["diceContinuation"] = next
            }
            g.registry.rolls.start(r.clone());
            publish(g, r, &self.prior["token"])
        }
        response["diceAnimations"] = Value::Array(animations);
        Ok(Output::json(201, response))
    }
}
