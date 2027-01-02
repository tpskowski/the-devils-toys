use super::*;

fn loss_notes(r: &Value, loss: &Value, d: &Decision) -> Vec<String> {
    let mut notes = vec![];
    if r["supportingId"].is_string() {
        notes.push(text(&r["sourceLabel"]).to_string())
    }
    let received = n(&r["protectionReceived"]);
    if received > 0 {
        notes.push(format!(
            "Protection covered {received} requirement{}",
            if received == 1 { "" } else { "s" }
        ))
    }
    if d.danger.is_object() {
        notes.push(if d.danger_loss == "all-remaining" {
            "Dangerous Roll: lose all remaining Grit".into()
        } else {
            format!("Dangerous Roll: {} Grit loss", d.danger_loss)
        })
    } else if r["dangerous"] == true {
        notes.push("Dangerous Roll: difficulty undisclosed".into())
    }
    if d.damage_control > 0 {
        notes.push(format!(
            "Damage Control prevented {} Grit loss",
            d.damage_control
        ))
    }
    let name = text(&r["gritHero"]["name"]);
    let marked = n(&loss["after"]) - n(&loss["before"]);
    if marked > 0 {
        notes.push(format!("{name} marked {marked} Grit"))
    }
    if loss["crossedBadBox"] == true {
        notes.push("Bad Box: Director assigns a Condition".into())
    }
    if loss["crossedHotBox"] == true {
        notes.push(format!(
            "Hot Box: gained {} Adrenaline",
            loss["adrenalineGained"]
        ))
    }
    if loss["rouletteRequired"] == true {
        notes.push(format!(
            "{name} had no Grit remaining: resolve Death Roulette"
        ))
    }
    notes
}
fn ally_note(v: &Value) -> String {
    let loss = &v["loss"];
    let detail = if loss["rouletteRequired"] == true {
        "had no Grit remaining, resolve Death Roulette".to_string()
    } else {
        format!("marked {} Grit", n(&loss["after"]) - n(&loss["before"]))
    };
    let mut out = format!("{} {detail}", text(&v["row"]["name"]));
    if loss["crossedBadBox"] == true {
        out.push_str(" (Bad Box)")
    }
    if loss["crossedHotBox"] == true {
        out.push_str(&format!(
            " (Hot Box, +{} Adrenaline)",
            loss["adrenalineGained"]
        ))
    }
    out
}
impl Effects {
    fn notes(&self, r: &Value, b: &Value, d: &Decision) -> String {
        let mut notes = loss_notes(r, &self.loss, d);
        let a = &r["attack"];
        if a.is_object() {
            let phrase = match (
                a["reactionDifficulty"].is_string(),
                b["applyAttack"] == true,
            ) {
                (true, true) => "Counterattack recorded against",
                (true, false) => "Reaction to",
                _ if self.attack["jackpot"] == true => "Jackpot against",
                (false, true) => "Attack recorded against",
                (false, false) => "Attack for table resolution against",
            };
            notes.push(format!("{phrase} {}", text(&a["targetName"])))
        }
        if let Some((note, _)) = &self.chase {
            notes.push(note.clone())
        }
        let combo = n(&self.attack["combo"]);
        if combo > 0 {
            notes.push(format!(
                "Combo spent {combo} Adrenaline for {combo} extra Grit"
            ))
        }
        if b["punchReload"] == true {
            notes.push("Punch Reload gained 1 Adrenaline".into())
        }
        if self.missed {
            notes.push("Missed shot used the loaded mag".into())
        }
        if !self.allies.is_empty() {
            notes.push("Shooting Gamble".into());
            notes.extend(self.allies.iter().map(ally_note))
        }
        if let Some(level) = b["coverMove"]["level"].as_str() {
            notes.push(if level == "none" {
                "Extra successes spent to leave cover".into()
            } else {
                format!(
                    "Extra successes spent on {}",
                    rules::combat::cover_label(level)
                )
            })
        }
        if let Some((note, _)) = &self.time {
            notes.push(note.clone())
        }
        if let Some(note) = &self.supporting {
            notes.push(note.clone())
        }
        notes.push(self.protection.note());
        notes.retain(|s| !s.is_empty());
        notes.join(" · ")
    }
    pub(super) fn record(
        &self,
        r: &Value,
        b: &Value,
        decision: &Decision,
        automatic: bool,
    ) -> Value {
        let assessment = &decision.assessment;
        let unspent = self.after.or_else(|| {
            assessment["remainingValue"]
                .as_i64()
                .map(|n| n - self.protection.cost - self.cover)
        });
        let remaining = unspent
            .filter(|_| !r["repair"].is_object())
            .map(|v| d::labels((v - decision.damage_control).max(0)));
        let result = &r["result"];
        let mut kept = result.clone();
        merge(&mut kept, api::select(r, &["pool", "turn", "gamble"]));
        kept["automatic"] = json!(automatic);
        let mut detail: Vec<String> = vec![];
        if automatic {
            detail.push(AUTO.into())
        }
        if let Some(kind) = assessment["difficulty"].as_str() {
            detail.push(format!("Difficulty: {}", d::label(kind)));
            kept["assessment"] = assessment.clone();
        }
        detail.push(text(&result["label"]).to_string());
        if let Some(left) = remaining {
            if !left.is_empty() {
                let label = if self.attack.is_object()
                    || n(&assessment["met"]) > 0
                    || decision.damage_control > 0
                {
                    "Remaining"
                } else {
                    "Smaller successes"
                };
                detail.push(format!("{label}: {}", left.join(" + ")))
            }
            kept["remaining"] = json!(left)
        }
        if r["gamble"] == true {
            detail.push(format!("Gamble: {} Snake Eyes", decision.snake))
        }
        let notes = self.notes(r, b, decision);
        kept["notes"] = json!(notes);
        if !notes.is_empty() {
            detail.push(notes)
        }
        let label = assessment.get("label").unwrap_or(&result["label"]);
        json!({"total":0,"detail":detail.join(" · "),"matchingPool":{"label":label},"keptMatchingResult":kept})
    }
}
