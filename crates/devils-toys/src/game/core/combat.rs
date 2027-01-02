//! Combat snapshots are scoped to the active encounter, seat and Hero. After a
//! physical throw or a decision, reload the snapshot before spending anything.
use super::*;
use rules::combat as math;
mod cover;
mod damage;
mod maneuvers;
pub(super) use cover::relocate;

pub(super) fn active(g: &Game, world: &World, account: i64) -> Result<Option<Hero>> {
    if world.def["id"] != "outgunned" {
        return Ok(None);
    }
    let Some(row)=api::rows(g.db,"SELECT c.* FROM memberships m JOIN rooms r ON r.id=m.room_id
 JOIN characters c ON c.id=m.active_character_id AND c.system=r.system AND c.owner_account_id=m.account_id
 WHERE m.room_id=? AND m.account_id=? AND c.creation_json IS NULL",params![g.room(),account])?.pop() else{return Ok(None)};
    let link = links::read(g.db, n(&row["id"]))?.unwrap_or_default();
    if world.admission(&row, &link).is_some() {
        return Ok(None);
    }
    let hero = Hero::new(g, world, row)?;
    Ok((hero.core() && hero.definition().is_object()).then_some(hero))
}

pub(super) struct Field {
    hero: i64,
    targets: Vec<Value>,
}
impl Field {
    pub(super) fn new(g: &mut Game, world: &World, account: i64, hero: i64) -> Result<Self> {
        let mut targets = vec![];
        if group::core(&world.def, &world.state)
            && g.feature(g.room(), devils_contracts::SystemRuleFeature::CombatRolls)?
        {
            let rows=api::rows(g.db,
 "SELECT e.id AS encounterId, e.core_reaction_round AS reactionRound, t.id, t.name,
 t.hp_current AS hpCurrent,t.hp_max AS hpMax,t.statblock_json AS statblock
 FROM encounters e JOIN memberships m ON m.room_id=e.room_id AND m.account_id=? AND m.active_character_id=?
 JOIN encounter_combatants h ON h.encounter_id=e.id AND h.character_id=m.active_character_id AND h.included=1 AND h.side='party'
 JOIN characters c ON c.id=h.character_id AND c.owner_account_id=m.account_id
 JOIN encounter_combatants t ON t.encounter_id=e.id AND t.kind='npc' AND t.included=1 AND t.side='enemies'
 WHERE e.room_id=? AND e.active=1 ORDER BY t.sort_order,t.id",params![account,hero,g.room()])?;
            for mut row in rows {
                if !matches!((row["hpCurrent"].as_i64(),row["hpMax"].as_i64()),(Some(x),Some(max)) if x>=0&&x<=max)
                {
                    continue;
                }
                let fields: Value = serde_json::from_str(text(&row["statblock"]))?;
                if let Some(Value::Object(features)) = math::target(&fields) {
                    let obj = row.as_object_mut().unwrap();
                    obj.remove("statblock");
                    obj.extend(features);
                    targets.push(row);
                }
            }
        }
        Ok(Self { hero, targets })
    }
    pub(super) fn prepare(&self, id: i64, reaction: bool) -> Option<Value> {
        let target = self
            .targets
            .iter()
            .find(|t| t["id"] == id && (!reaction || t["attack"].is_string()))?;
        let mut attack = json!({"heroId":self.hero,"targetId":id,"targetName":target["name"],"encounterId":target["encounterId"],"defense":target["defense"]});
        if reaction {
            attack["reactionDifficulty"] = target["attack"].clone();
            if n(&target["reactionRound"]) > 0 {
                attack["reactionRound"] = target["reactionRound"].clone()
            }
        }
        Some(attack)
    }
    pub(super) fn current(&self, a: &Value) -> Option<&Value> {
        self.targets.iter().find(|t| {
            a["heroId"] == self.hero
                && t["id"] == a["targetId"]
                && a["encounterId"] == t["encounterId"]
                && (a["reactionDifficulty"].is_null() || a["reactionDifficulty"] == t["attack"])
        })
    }
    fn context(&self, g: &Game) -> Result<Option<Turn>> {
        let Some(first) = self.targets.first() else {
            return Ok(None);
        };
        let encounter = n(&first["encounterId"]);
        let round = n(&first["reactionRound"]);
        let query = |sql| -> Result<Value> {
            Ok(api::rows(g.db, sql, params![encounter, self.hero])?
                .pop()
                .unwrap_or_default())
        };
        let cover = saved_cover(g, encounter, self.hero)?;
        let aim =
            query("SELECT * FROM core_accurate_aims WHERE encounter_id=? AND character_id=?")?;
        let last = query(
            "SELECT action_turn FROM core_encounter_action_commits WHERE encounter_id=? AND character_id=?",
        )?;
        let number = round.abs();
        Ok(Some(Turn {
            encounter,
            number,
            available: round <= 0 && cover["full_turn"] != number && aim["action_turn"] != number,
            action: round <= 0,
            acted: last["action_turn"] == number,
            cover,
            aim,
        }))
    }
}
struct Turn {
    encounter: i64,
    number: i64,
    available: bool,
    action: bool,
    acted: bool,
    cover: Value,
    aim: Value,
}
fn saved_cover(g: &Game, encounter: i64, id: i64) -> Result<Value> {
    Ok(api::rows(g.db,"SELECT level,quick_turn,full_turn FROM core_combat_cover WHERE encounter_id=? AND character_id=?",params![encounter,id])?.pop().unwrap_or_else(||json!({"level":"none"})))
}
fn participants(g: &Game, world: &World, encounter: i64) -> Result<Vec<Hero>> {
    let ids = api::rows(
        g.db,
        "SELECT character_id FROM encounter_combatants WHERE encounter_id=? AND included=1 AND side='party' AND character_id IS NOT NULL",
        [encounter],
    )?;
    Ok(ready(g, world)?
        .into_iter()
        .filter(|h| ids.iter().any(|v| v["character_id"] == h.id()))
        .collect())
}

impl Hero {
    fn adrenaline(&self) -> Option<i64> {
        if self.uses("recovery-resource", "adrenaline") {
            self.count("adrenaline", 6)
        } else {
            None
        }
    }
    pub(in crate::game::core) fn grit_fields(&self) -> bool {
        let mut sheet = self.sheet.clone();
        if let Some(obj) = sheet.as_object_mut() {
            obj.remove("left-for-dead");
        }
        rules::party_member(&self.rules, &sheet)
            && fields(self.definition()).any(|v| v["key"] == "adrenaline" && v["meter"]["max"] == 6)
    }
    pub(in crate::game::core) fn options(&self) -> Option<Value> {
        let mut opts = math::options(self.definition(), &self.sheet);
        if list(&opts["attributes"]).is_empty() || list(&opts["skills"]).is_empty() {
            return None;
        }
        opts["id"] = json!(self.id());
        opts["name"] = self.row["name"].clone();
        if let Some(a) = self.adrenaline() {
            opts["adrenaline"] = json!(a)
        }
        opts["gear"] = if self.sheet["left-for-dead"] == true {
            json!([])
        } else {
            json!(rules::equipment::carried(self.definition(), &self.sheet))
        };
        Some(opts)
    }
    pub(in crate::game::core) fn weapons(&self, g: &Game, world: &World) -> Result<Vec<Value>> {
        rules::equipment::weapons(
            self.definition(),
            &self.sheet,
            &items::overlay(g, &world.def, &world.state)?["inventory"],
        )
    }
    pub(in crate::game::core) fn combat_feats(
        &self,
        g: &Game,
        a: &Value,
        result: &Value,
    ) -> Result<Option<Value>> {
        use rules::difficulty as d;
        if a["heroId"] != self.id()
            || self.sheet["left-for-dead"] == true
            || self.adrenaline().is_none()
        {
            return Ok(None);
        }
        let reaction = a["reactionDifficulty"].as_str();
        let budget = reaction
            .map(|kind| math::counter(&d::assess(result, kind)))
            .unwrap_or_else(|| d::value(result));
        let combo = rules::hero::has(&self.sheet, "combo")
            && budget >= d::cost(text(&a["defense"]))
            && !d::jackpot(result);
        let reload=reaction.is_some()&&rules::hero::has(&self.sheet,"punch-reload")&&!g.db.query_row("SELECT EXISTS(SELECT 1 FROM core_punch_reloads WHERE encounter_id=? AND character_id=?)",params![n(&a["encounterId"]),self.id()],|r|r.get::<_,bool>(0))?;
        Ok((combo || reload).then(|| json!({"combo":combo,"punchReload":reload})))
    }
}
