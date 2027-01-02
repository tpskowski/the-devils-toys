use super::*;

fn open(g: &mut Game, world: &World, r: &Value) -> Result<bool> {
    let a = &r["attack"];
    if r["private"] == true || !r["gritHero"].is_object() || !a["reactionRound"].is_number() {
        return Ok(false);
    }
    let field = Field::new(g, world, n(&r["accountId"]), n(&a["heroId"]))?;
    Ok(field
        .current(a)
        .is_some_and(|t| t["reactionRound"] == a["reactionRound"]))
}
fn base(roll: &Value) -> Value {
    assess(roll, &roll["attack"]["reactionDifficulty"])
}
fn budget(roll: &Value) -> i64 {
    rules::combat::counter(&base(roll))
}
fn choices(g: &mut Game, world: &World, r: &Value) -> Result<Vec<Value>> {
    let value = budget(r);
    if value == 0 || !open(g, world, r)? {
        return Ok(vec![]);
    }
    let attack = &r["attack"];
    let time = now();
    let candidates = g
        .registry
        .rolls
        .all(g.room())
        .iter()
        .filter(|v| {
            v["token"] != r["token"]
                && v["protectionRequest"].is_string()
                && n(&v["expires"]) > time
                && v["attack"]["encounterId"] == attack["encounterId"]
                && v["attack"]["reactionRound"] == attack["reactionRound"]
        })
        .cloned()
        .collect::<Vec<_>>();
    let mut targets = vec![];
    for other in candidates {
        if !open(g, world, &other)? {
            continue;
        }
        let check = base(&other);
        let cost = d::requirement(text(&check["difficulty"]));
        let unmet = n(&check["required"]) - n(&check["met"]) - n(&other["protectionReceived"]);
        if unmet > 0 && cost <= value {
            targets.push(json!({"id":other["protectionRequest"],"name":other["gritHero"]["name"],"cost":cost,"unmet":unmet,"account":other["accountId"]}))
        }
    }
    Ok(targets)
}
pub(in crate::game::core) fn protect(g: &mut Game) -> Result<Output> {
    g.member()?;
    if !g.feature(g.room(), devils_contracts::SystemRuleFeature::CombatRolls)? {
        return Err(conflict("Automated combat rolls are off in this room."));
    }
    let body = validate(g, "protection", g.body())?;
    let mut r = pending(g).clone();
    if r["private"] == true
        || !r["attack"]["reactionRound"].is_number()
        || r["token"] != body["token"]
        || n(&r["expires"]) <= now()
    {
        return Err(conflict(
            "The Reaction Roll is no longer available for protection.",
        ));
    }
    let world = World::new(g)?;
    let active = open(g, &world, &r)?;
    let requested = r["protectionRequest"].is_string();
    let received = n(&r["protectionReceived"]);
    let check = protected(&r, &base(&r));
    let unmet = n(&check["required"]) - n(&check["met"]);
    let mut targets = choices(g, &world, &r)?;
    for v in &mut targets {
        strip(v, &["account"])
    }
    if body["request"] == true && (!active || unmet == 0) {
        return Err(conflict(
            "Only a failed Reaction Roll in the current Reaction Turn can ask for protection.",
        ));
    }
    let next = body["request"].as_bool().unwrap_or(requested);
    if next != requested {
        if next {
            r["protectionRequest"] = json!(Uuid::new_v4().to_string())
        } else {
            strip(&mut r, &["protectionRequest"])
        }
        g.registry.rolls.update(r.clone());
        publish(g, &r, &Value::Null);
        send(g, ServerEvent::EncountersUpdated)
    }
    Ok(Output::ok(
        json!({"open":active,"requested":next,"received":received,"unmet":unmet,"targets":targets}),
    ))
}
#[derive(Default)]
pub(super) struct Plan {
    pub cost: i64,
    grants: Vec<Value>,
}
impl Plan {
    pub fn new(g: &mut Game, world: &World, r: &Value, requests: &Value) -> Result<Self> {
        let mut plan = Self::default();
        if list(requests).is_empty() {
            return Ok(plan);
        }
        let mut targets = choices(g, world, r)?;
        for request in list(requests) {
            let i = targets
                .iter()
                .position(|v| v["id"] == request["id"] && n(&v["unmet"]) >= n(&request["count"]))
                .ok_or_else(|| {
                    conflict("That Hero’s protection request changed. Review the current choices.")
                })?;
            let mut grant = targets.remove(i);
            grant["count"] = request["count"].clone();
            plan.cost += n(&grant["count"]) * n(&grant["cost"]);
            plan.grants.push(grant)
        }
        if plan.cost > budget(r) {
            return Err(conflict(
                "This Reaction Roll has too few qualifying successes for that protection.",
            ));
        }
        Ok(plan)
    }
    pub fn note(&self) -> String {
        let names = self
            .grants
            .iter()
            .map(|v| format!("{} ({})", text(&v["name"]), v["count"]))
            .collect::<Vec<_>>();
        if names.is_empty() {
            String::new()
        } else {
            format!("Protected {}", names.join(", "))
        }
    }
    pub fn apply(&self, g: &mut Game) {
        // No await between planning and publication. Apply only after SQLite commits.
        for grant in &self.grants {
            let mut r = g.registry.rolls.get(g.room(), n(&grant["account"])).clone();
            r["protectionReceived"] = json!(n(&r["protectionReceived"]) + n(&grant["count"]));
            g.registry.rolls.update(r.clone());
            publish(g, &r, &Value::Null)
        }
    }
}
