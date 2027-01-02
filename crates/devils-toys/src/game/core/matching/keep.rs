//! Keep succeeds or fails as one action. A conflict leaves the original token
//! live, including any protection requests already made by other players.
use super::*;
mod decision;
mod summary;
use decision::Decision;
use protection::Plan;

#[derive(Default)]
struct Effects {
    loss: Value,
    hero: Value,
    allies: Vec<Value>,
    protection: Plan,
    cover: i64,
    attack: Value,
    after: Option<i64>,
    missed: bool,
    chase: Option<(String, Vec<Value>)>,
    time: Option<(String, Value)>,
    supporting: Option<String>,
}
impl Effects {
    fn apply(
        g: &mut Game,
        world: &World,
        gm: bool,
        r: &Value,
        b: &Value,
        decision: &Decision,
    ) -> Result<Self> {
        let (mut actor, loss) = decision.loss(g, world, r)?;
        let protection = Plan::new(g, world, r, &b["protect"])?;
        if protection.cost > 0
            && b["applyAttack"] == true
            && decision.counter.unwrap_or(0) <= protection.cost
        {
            return Err(conflict(
                "Protecting those Heroes leaves no successes for a counterattack.",
            ));
        }
        let mut e = Self {
            loss,
            protection,
            ..Self::default()
        };
        let a = &r["attack"];
        let field = if a.is_object() {
            Some(Field::new(g, world, g.user.id, n(&a["heroId"]))?)
        } else {
            None
        };
        if a["reactionDifficulty"].is_string()
            && ["applyDanger", "applyAttack", "punchReload"]
                .iter()
                .any(|k| b[*k] == true)
            && field.as_ref().and_then(|f| f.current(a)).is_none()
        {
            return Err(conflict(
                "The encounter changed. Keep the result without applying the Reaction Roll effects here.",
            ));
        }
        if let Some(h) = actor
            .as_mut()
            .filter(|_| e.loss["after"] != e.loss["before"])
        {
            h.sheet["gritLost"] = e.loss["after"].clone();
            if n(&e.loss["adrenalineGained"]) > 0 {
                h.sheet["adrenaline"] = e.loss["adrenalineAfter"].clone()
            }
            h.save(g)?;
            e.hero = h.row.clone()
        }
        if let Some(f) = field {
            if b["applyShootingGamble"] == true {
                let blast = if decision.gamble {
                    decision
                        .snake
                        .min(n(&e.loss["after"]) - n(&e.loss["before"]))
                } else {
                    0
                };
                e.allies = f.shoot(g, world, r, decision.snake, blast)?;
            }
            if b["coverMove"].is_object() {
                let kind = if b["applyAttack"] == true {
                    text(&a["defense"])
                } else {
                    decision.assessment["difficulty"]
                        .as_str()
                        .unwrap_or(text(&a["defense"]))
                };
                let budget = rules::combat::counter(&d::assess(&r["result"], kind));
                let mut order = b["coverMove"].clone();
                order["actionTurn"] = r["coverTurn"].clone();
                e.cover = f.move_cover(g, world, a, &order, Some(budget))?;
            }
            if b["applyAttack"] == true {
                let budget = decision
                    .counter
                    .map(|v| v - e.protection.cost)
                    .unwrap_or_else(|| d::value(&r["result"]) - e.cover);
                e.attack = f.attack(g, r, b, budget)?;
                if e.attack["jackpot"] != true {
                    e.after = Some(budget - n(&e.attack["hits"]) * d::cost(text(&a["defense"])))
                }
            }
            let (hero, missed) = f.feats(g, world, r, b, &e.attack)?;
            if hero.is_object() {
                e.hero = hero
            }
            e.missed = missed;
        }
        if r["chase"].is_object() {
            e.chase = Some(chase::roll::keep(g, world, &r["chase"], &r["result"])?)
        }
        e.time = timeout::roll::keep(g, world, r)?;
        if r["supportingId"].is_string() {
            e.supporting = supporting::keep(g, world, gm, r, b["supportingLoss"] == true)?
        }
        Ok(e)
    }
    fn notify(&self, g: &mut Game, r: &Value, b: &Value, message: &Value) -> Result<()> {
        let room = g.room();
        g.registry.rolls.close(room, &r["token"]);
        publish(g, r, &r["token"]);
        self.protection.apply(g);
        deliver(g, r, chat_frame(message));
        if self.hero.is_object() {
            characters::changed(g, &self.hero)?
        }
        for ally in &self.allies {
            if ally["loss"]["after"] != ally["loss"]["before"] {
                characters::changed(g, &ally["row"])?
            }
        }
        if self.attack["lost"].as_f64().is_some_and(|x| x != 0.)
            || self.protection.cost > 0
            || r["protectionRequest"].is_string()
            || self.cover > 0
        {
            send(g, ServerEvent::EncountersUpdated)
        }
        if let Some((_, rows)) = &self.chase {
            chase::notify(g, rows.clone())?
        }
        if let Some((_, row)) = &self.time
            && row.is_object()
        {
            characters::changed(g, row)?
        }
        if self.time.is_some() || b["supportingLoss"] == true {
            send(g, ServerEvent::GroupUpdated)
        }
        Ok(())
    }
}
pub(super) fn resolve(
    g: &mut Game,
    role: &str,
    mut r: Value,
    mut b: Value,
    automatic: bool,
) -> Result<Output> {
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let world = World::new(g)?;
    if r["attack"].is_object()
        && !g.feature(g.room(), devils_contracts::SystemRuleFeature::CombatRolls)?
    {
        decision::manual(&mut r, &mut b)
    }
    let decision = Decision::new(role, &r, &mut b)?;
    let gm = role == "gm";
    let effects = Effects::apply(g, &world, gm, &r, &b, &decision)?;
    let result = effects.record(&r, &b, &decision, automatic);
    let message = write(g, &r, "Kept roll", &result)?;
    tx.commit()?;
    effects.notify(g, &r, &b, &message)?;
    let mut response = json!({"message":message});
    if decision.assessment.is_object() {
        response["assessment"] = decision.assessment
    }
    if effects.loss.is_object() {
        response["loss"] = effects.loss
    }
    if gm && effects.attack.is_object() {
        response["attack"] = effects.attack
    }
    Ok(Output::ok(response))
}
pub(super) fn fallback(g: &Game, roll: &Value, error: &Value) -> Result<()> {
    let assessment = protected(roll, &assess(roll, &roll["difficulty"]));
    let mut kept = roll["result"].clone();
    merge(&mut kept, api::select(roll, &["pool", "turn", "gamble"]));
    kept["automatic"] = json!(true);
    if assessment.is_object() {
        kept["remaining"] = assessment["remaining"].clone();
        kept["assessment"] = assessment
    }
    if error.is_string() {
        kept["notes"] = error.clone()
    }
    let detail = format!(
        "{AUTO} · {}",
        error.as_str().unwrap_or(text(&roll["result"]["label"]))
    );
    let message = write(
        g,
        roll,
        "Kept roll",
        &json!({"total":0,"matchingPool":roll["result"],"detail":detail,"keptMatchingResult":kept}),
    )?;
    deliver(g, roll, chat_frame(&message));
    Ok(())
}
