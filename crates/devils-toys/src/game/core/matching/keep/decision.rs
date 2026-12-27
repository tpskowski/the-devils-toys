use super::*;
pub(super) struct Decision {
    pub assessment: Value,
    pub counter: Option<i64>,
    pub danger: Value,
    pub damage_control: i64,
    pub danger_loss: Value,
    pub snake: i64,
    pub gamble: bool,
    apply_danger: bool,
}

pub(super) fn manual(roll: &mut Value, b: &mut Value) {
    // Disabling automated combat during a pending roll preserves the dice,
    // any originally disclosed difficulty, and manually selected danger.
    strip(roll, &["attack", "shootingGamble", "protectionRequest"]);
    roll["dangerous"] = roll["manualDangerous"].clone();
    strip(
        b,
        &[
            "applyAttack",
            "applyShootingGamble",
            "attackHitLimit",
            "combo",
            "coverMove",
            "protect",
            "punchReload",
        ],
    );
    if roll["manualDangerous"] != true {
        strip(b, &["applyDanger", "damageControl"])
    }
}
impl Decision {
    pub(super) fn new(role: &str, r: &Value, b: &mut Value) -> Result<Self> {
        if r["invisible"] == true && role != "gm" {
            return Err(reject(403, "Invisible rolls are reserved for the GM."));
        }
        if b["difficulty"].is_string()
            && [
                "chase",
                "treatment",
                "heroHealing",
                "repair",
                "supportingId",
            ]
            .iter()
            .any(|k| !r[*k].is_null())
        {
            return Err(bad("The workflow sets this roll’s difficulty."));
        }
        if b["applyAttack"] == true && r["attack"].is_null()
            || (b["attackHitLimit"].is_number() || b["combo"].is_number())
                && b["applyAttack"] != true
        {
            return Err(bad("Keep an encounter attack to apply hits to its target."));
        }
        if r["difficulty"].is_string()
            && b["difficulty"].is_string()
            && r["difficulty"] != b["difficulty"]
        {
            return Err(bad("The disclosed difficulty cannot change during a roll."));
        }
        let kind = r
            .get("difficulty")
            .filter(|v| v.is_string())
            .unwrap_or(&b["difficulty"]);
        let base = assess(r, kind);
        let assessment = protected(r, &base);
        let reaction = r["attack"]["reactionDifficulty"].is_string();
        let danger = if r["dangerous"] == true && assessment.is_object() {
            d::danger(&assessment)
        } else {
            Value::Null
        };
        let risk = &r["shootingGamble"];
        let snake = if r["gamble"] == true {
            n(&r["result"]["snakeEyes"])
        } else {
            0
        };
        let hero = r["gritHero"].is_object();
        if b["useDefaults"] == true && r["private"] != true {
            let eyes = n(&r["result"]["snakeEyes"]) > 0;
            let gamble = r["selfGamble"] == true && hero && eyes;
            b["applyGamble"] = json!(gamble);
            b["applyShootingGamble"] = json!(
                eyes && (!list(&risk["melee"]).is_empty()
                    || gamble && !list(&risk["nearby"]).is_empty())
            );
            b["applyDanger"] = json!(hero && danger.is_object() && danger["grit"] != 0);
            b["applyAttack"] =
                json!(r["attack"].is_object() && !reaction && !d::jackpot(&r["result"]));
        }
        if b["supportingLoss"] == true
            && (r["supportingId"].is_null()
                || !assessment.is_object()
                || assessment["met"] == assessment["required"])
        {
            return Err(bad(
                "Supporting Character Grit loss requires a failed Attribute roll.",
            ));
        }
        if b["coverMove"].is_object()
            && (r["attack"].is_null() || r["coverTurn"].is_null() || reaction)
        {
            return Err(bad(
                "Spend extra successes from a linked Action Roll to move into cover.",
            ));
        }
        if b["punchReload"] == true
            && (!reaction || !assessment.is_object() || assessment["met"] == assessment["required"])
        {
            return Err(bad("Punch Reload requires a failed enemy Reaction Roll."));
        }
        let counter = (reaction && base.is_object()).then(|| rules::combat::counter(&base));
        if b["applyAttack"] == true && counter == Some(0) {
            return Err(bad(
                "Counterattacks require a successful defense and remaining successes.",
            ));
        }
        let damage_control = n(&b["damageControl"]);
        if damage_control > n(&danger["maxDamageControl"]) {
            return Err(bad(
                "This result does not have enough smaller successes for that Damage Control.",
            ));
        }
        let danger_loss = if danger["grit"] == "all-remaining" {
            json!("all-remaining")
        } else {
            json!(n(&danger["grit"]) - damage_control)
        };
        let gamble = b["applyGamble"] == true || r["chase"].is_object() && r["gamble"] == true;
        let apply_danger = b["applyDanger"] == true || r["chase"].is_object() && danger.is_object();
        if gamble && (r["selfGamble"] != true || !hero)
            || apply_danger && (!danger.is_object() || !hero)
        {
            return Err(bad(
                "This roll has no applicable loss for a Core Hero’s standard Grit track.",
            ));
        }
        if b["applyShootingGamble"] == true
            && (!risk.is_object()
                || !r["attack"].is_object()
                || snake == 0
                || list(&risk["melee"]).is_empty()
                    && !(gamble && !list(&risk["nearby"]).is_empty()))
        {
            return Err(bad(
                "This roll has no applicable shooting Gamble loss for allies.",
            ));
        }
        Ok(Self {
            assessment,
            counter,
            danger,
            damage_control,
            danger_loss,
            snake,
            gamble,
            apply_danger,
        })
    }
    pub(super) fn loss(&self, g: &Game, world: &World, r: &Value) -> Result<(Option<Hero>, Value)> {
        if !(self.gamble && self.snake > 0 || self.apply_danger && self.danger_loss != 0) {
            return Ok((None, Value::Null));
        }
        let h=combat::active(g,world,g.user.id)?.filter(|h|h.grit_fields()&&h.id()==r["gritHero"]["id"]).ok_or_else(||conflict("The active Hero or Grit rules changed. Keep the result without applying Grit here."))?;
        let (Some(grit), Some(points)) = (h.count("gritLost", 12), h.count("adrenaline", 6)) else {
            return Err(conflict(
                "Correct the Hero’s Grit and Adrenaline before applying this loss.",
            ));
        };
        let dangerous = if !self.apply_danger {
            0
        } else if self.danger_loss == "all-remaining" {
            1.max(12 - grit)
        } else {
            n(&self.danger_loss)
        };
        let loss = d::grit(
            grit,
            points,
            dangerous + if self.gamble { self.snake } else { 0 },
        );
        Ok((Some(h), loss))
    }
}
