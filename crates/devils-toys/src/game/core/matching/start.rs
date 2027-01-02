//! Split a matching roll into selection, throws and one commit. Each time
//! physics yields, rebuild and compare the plan using the current seat,
//! sheet, turn and target. The client cannot supply prepared faces.
use super::*;
use devils_rules::dice::matching as pool;
use equipment::Gear;
use sha2::{Digest, Sha256};
mod check;
mod equipment;
mod present;
mod resolve;

#[derive(Default)]
struct Action {
    entry: Value,
    prior: Value,
    character: Option<Hero>,
    pool: Value,
    gear: Gear,
    field: Option<Field>,
    effects: Value,
    enemy: i64,
    count: i64,
    kept: Vec<i64>,
    supporting: Value,
}
impl Action {
    fn new(g: &Game, b: &Value, prior: Value, gm: bool) -> Result<Self> {
        let m = &b["matchingPool"];
        if prior.is_object()
            && ["invisible", "private"]
                .iter()
                .any(|key| b[*key] == true && prior[*key] != true)
        {
            return Err(bad("Follow-ups inherit the original roll's visibility."));
        }
        let invisible = prior.get("invisible").unwrap_or(&b["invisible"]) == true;
        if invisible && !gm {
            return Err(reject(403, "Invisible rolls are reserved for the GM."));
        }
        let private = invisible || prior.get("private").unwrap_or(&b["private"]) == true;
        let mut entry = api::select(
            &prior,
            &[
                "turn",
                "manualDangerous",
                "sourceLabel",
                "gritHero",
                "difficulty",
                "attack",
                "coverTurn",
                "shotWeapon",
                "chase",
                "treatment",
                "heroHealing",
                "repair",
                "supportingId",
                "shootingGamble",
            ],
        );
        if m.is_object() {
            merge(&mut entry, api::select(m, &["turn", "difficulty"]))
        }
        merge(
            &mut entry,
            json!({"roomId":g.room(),"accountId":g.user.id,"private":private,"invisible":invisible,"privateToRoller":private&&(invisible||gm)}),
        );
        Ok(Self {
            entry,
            prior,
            ..Default::default()
        })
    }
    fn linked(&mut self, g: &mut Game, world: &World, hero: &Hero, m: &Value) -> Result<()> {
        let reaction = m["turn"] == "reaction";
        let field = Field::new(g, world, g.user.id, hero.id())?;
        let a = field.prepare(n(&m["targetId"]), reaction).ok_or_else(|| {
            conflict(if g.data["prepared"].is_array() {
                "The encounter target changed before the action resolved."
            } else {
                "The enemy is no longer available to this Hero in an active Core encounter."
            })
        })?;
        let gear = &self.gear;
        let effects = field.effects(g, &a, &gear.shots, gear.aim.is_object())?;
        let explosive = gear.shots.iter().any(|w| w["explosive"] == true);
        if !reaction && !gear.cover_only() && !gear.aim.is_object() && !explosive {
            let kind = if m["hero"]["skill"] == "shoot" {
                "ranged"
            } else {
                "melee"
            };
            self.enemy = field.current(&a).map_or(0, |t| n(&t["attackDice"][kind]))
        }
        let risk = &m["shootingRisk"];
        if !list(&risk["nearby"]).is_empty() && !explosive {
            return Err(bad("Only an Explosive weapon can expose nearby Heroes."));
        }
        if !list(&risk["nearby"]).is_empty() || !list(&risk["melee"]).is_empty() {
            self.entry["shootingGamble"] = field.exposure(g, world, &a, risk)?
        }
        if let Some(turn) = effects.get("actionTurn") {
            self.entry["coverTurn"] = turn.clone()
        }
        if let Some(w) = gear
            .shots
            .first()
            .filter(|v| !gear.full && v["ammo"].get("loaded").is_some())
        {
            self.entry["shotWeapon"] = api::select(w, &["index", "label"])
        }
        self.entry["attack"] = a;
        self.field = Some(field);
        self.effects = effects;
        Ok(())
    }
    fn hero(&mut self, g: &mut Game, world: &World, m: &Value) -> Result<()> {
        let input = &m["hero"];
        let (hero, options) = combat::active(g, world, g.user.id)?
            .filter(|h| h.id() == input["id"])
            .and_then(|h| h.options().map(|o| (h, o)))
            .ok_or_else(|| conflict("The active Core Hero has changed. Reopen the dice roller."))?;
        self.gear = Gear::new(g, world, &hero, &options, input)?;
        if m["chaseId"].is_string() {
            self.entry["chase"] = chase::roll::prepare(g, world, m)?
        }
        timeout::roll::prepare(g, world, m, &mut self.entry)?;
        if m["targetId"].is_number() {
            self.linked(g, world, &hero, m)?
        }
        let modifiers = [
            &input["modifier"],
            &self.entry["chase"]["modifier"],
            &self.entry["heroHealing"]["modifier"],
            &self.effects["dice"],
            &self.effects["bonus"],
            &self.effects["modifier"],
        ];
        let modifier = modifiers.into_iter().map(n).sum::<i64>()
            + i64::from(input["sacrifice"].is_object())
            + if self.gear.full {
                self.gear.shots.len() as i64
            } else {
                0
            }
            + self.gear.modifier
            + self.enemy;
        self.pool = rules::combat::pool(
            &options,
            text(&input["attribute"]),
            text(&input["skill"]),
            modifier,
            input["reckless"] == true,
            n(&input["adrenaline"]["dice"]),
            (
                input["adrenaline"]["clearDistracted"] == true,
                self.entry["chase"]["ignoresNervous"] == true,
            ),
        )
        .ok_or_else(|| bad("Choose an Attribute and Skill from your active Hero."))?;
        if hero.grit_fields() {
            self.entry["gritHero"] = api::select(&hero.row, &["id", "name"])
        }
        self.character = Some(hero);
        Ok(())
    }
    fn plan(&mut self, g: &mut Game, world: &World, b: &Value) -> Result<()> {
        let m = &b["matchingPool"];
        let h = &m["hero"];
        if h.is_object() {
            self.hero(g, world, m)?
        }
        let r = &mut self.entry;
        let self_gamble = self.prior["selfGamble"] == true
            || m["gamble"] == true
            || h["reckless"] == true
            || r["chase"]["gamble"] == true
            || self.gear.gamble;
        let manual = self.prior.get("manualDangerous").unwrap_or(&m["dangerous"]) == true;
        r["selfGamble"] = json!(self_gamble);
        r["gamble"] = json!(self_gamble || !list(&r["shootingGamble"]["melee"]).is_empty());
        r["manualDangerous"] = json!(manual);
        r["dangerous"] = json!(
            manual
                || r["attack"]["reactionDifficulty"].is_string()
                || r["chase"]["difficulty"].is_string()
        );
        let kind = [
            &r["attack"]["reactionDifficulty"],
            &r["chase"]["difficulty"],
            &r["heroHealing"]["difficulty"],
            &r["repair"]["difficulty"],
        ]
        .into_iter()
        .find(|v| v.is_string())
        .cloned();
        if let Some(kind) = kind {
            r["difficulty"] = kind
        } else if r["treatment"].is_object() {
            r["difficulty"] = json!("critical")
        }
        self.count = if self.prior.is_object() {
            let original = list(&self.prior["pool"]).iter().map(n).collect::<Vec<_>>();
            self.kept = pool::keep(&original, &self.prior["result"]);
            (original.len() - self.kept.len()) as i64
        } else if self.pool.is_object() {
            r["sourceLabel"] = json!(format!(
                "{} + {}",
                text(&self.pool["attribute"]["label"]),
                text(&self.pool["skill"]["label"])
            ));
            n(&self.pool["count"])
        } else if let Some(attr) = m["supporting"]["attribute"].as_str() {
            let mut name = attr.to_string();
            name[..1].make_ascii_uppercase();
            r["sourceLabel"] = json!(format!("{} · {name}", text(&self.supporting["name"])));
            n(&self.supporting["attributes"][attr])
        } else {
            n(&b["count"])
        };
        Ok(())
    }
    fn roller(&self, g: &mut Game, b: &Value) -> Result<dice::Roller> {
        let digest = Sha256::digest(serde_json::to_vec(&(
            b,
            &self.entry,
            &self.prior["token"],
            &self.pool,
            &self.effects,
            &self.supporting,
            &self.gear.shots,
            &self.gear.cover,
            &self.gear.aim,
            self.character.as_ref().map(|h| &h.row["sheet_json"]),
            self.enemy,
        ))?);
        dice::Roller::new(g, &json!(digest[..]))
    }
}
pub(in crate::game) fn begin(g: &mut Game, caller: &str, b: &Value) -> Result<Output> {
    let delegated = roller(
        g,
        caller,
        &b["matchingFollowUp"]["rollerId"],
        "continue this roll",
    )?;
    let role = g
        .role(g.room())?
        .ok_or_else(|| missing("Roller not found."))?;
    let gm = role == "gm";
    let prior = check::follow(g, b, delegated)?;
    let mut action = Action::new(g, b, prior, gm)?;
    let world = World::new(g)?;
    let supported = world.def["dice"]["matchingPool"] == "directors-cut";
    if !supported && action.prior.is_object() {
        return Err(bad("This room no longer supports matching rolls."));
    }
    let m = &b["matchingPool"];
    if (m["targetId"].is_number() || action.entry["attack"].is_object())
        && !g.feature(g.room(), devils_contracts::SystemRuleFeature::CombatRolls)?
    {
        if m["targetId"].is_number() {
            return Err(conflict(
                "Automated combat rolls are off in this room. Roll without an encounter target.",
            ));
        }
        strip(&mut action.entry, &["attack", "shootingGamble"])
    }
    action.supporting = check::source(g, &world, gm, m, &mut action.entry)?;
    let request = check::order(b, action.entry["private"] == true, supported)?;
    if let Some(replay) = check::replay(g, request, b)? {
        return Ok(replay);
    }
    if m.is_object() && pending(g).is_object() {
        return Err(conflict("Keep the pending roll before rolling again."));
    }
    action.plan(g, &world, b)?;
    action.execute(g, &world, b, request, gm, delegated)
}
