use super::*;
use hmac::{Hmac, Mac};
use std::collections::{BTreeMap, HashMap};
type Rolls = BTreeMap<String, i64>;
type Mac256 = Hmac<Sha256>;
static SECRET: LazyLock<Vec<u8>> =
    LazyLock::new(|| random::random_bytes(32).expect("OS random source required"));
fn invalid(e: anyhow::Error) -> anyhow::Error {
    bad(e.to_string())
}
fn changed() -> anyhow::Error {
    reject(
        409,
        "The sheet or rules changed. Close and review the current character.",
    )
}

struct Stream {
    seed: String,
    counter: u64,
    key: &'static [u8],
}
impl Stream {
    fn draw(&mut self, sides: i64) -> Result<i64> {
        anyhow::ensure!(
            (1..=u32::MAX as i64).contains(&sides),
            "Invalid promotion die."
        );
        loop {
            let mut mac = Mac256::new_from_slice(self.key)?;
            mac.update(format!("{}:{}", self.seed, self.counter).as_bytes());
            self.counter += 1;
            let digest = mac.finalize().into_bytes();
            let value = u32::from_be_bytes(digest[..4].try_into()?) as i64;
            if value < (1i64 << 32) / sides * sides {
                return Ok(value % sides + 1);
            }
        }
    }
}
struct Review<'a> {
    pc: &'a Pc,
    body: &'a Value,
    level: Option<i64>,
    class: &'a Value,
    checks: Value,
    saved: Rolls,
    markdown: String,
}
impl Review<'_> {
    fn mac(&self, g: &Game) -> Result<Mac256> {
        let mut h = Mac256::new_from_slice(&SECRET)?;
        h.update(&serde_json::to_vec(&(
            g.room(),
            self.pc.id,
            g.user.id,
            &self.pc.role,
            &self.pc.sheet,
            self.pc.rules(),
            &self.body["choices"],
            &self.checks,
            &self.saved,
            &self.pc.row["rule_context_json"],
            &self.pc.world.state,
        ))?);
        Ok(h)
    }
    fn calculate(&self, pending: Option<&mut Vec<(String, i64)>>) -> Result<(Value, Stream)> {
        let b = &self.body["choices"];
        let mut series = Stream {
            key: &SECRET,
            seed: format!("{}:{}", self.pc.id, text(&b["seed"])),
            counter: 0,
        };
        let mut keyed = HashMap::new();
        let mut pending = pending;
        let mut index = HashMap::new();
        let mut draw = |key: &str, sides: i64| {
            if key.is_empty() {
                return series.draw(sides);
            }
            if key.starts_with("mercurial:") || key.starts_with("mercurial-extra:") {
                let i = index.entry(key.to_owned()).or_insert(0);
                let id = serde_json::to_string(&(key, sides, *i))?;
                *i += 1;
                if let Some(value) = self.saved.get(&id) {
                    return Ok(*value);
                }
                if let Some(v) = &mut pending {
                    v.push((id, sides));
                    return Ok((sides + 1) / 2);
                }
            }
            let generator = keyed.entry(key.to_owned()).or_insert_with(|| Stream {
                key: b"dcc-wizard",
                seed: json!([self.pc.row["system"], self.pc.id, self.level, key]).to_string(),
                counter: 0,
            });
            generator.draw(sides)
        };
        let input = advancement::Input {
            rules: self.pc.rules(),
            sheet: &self.pc.sheet,
            choices: b,
            gm: self.pc.role == "gm",
            checks: &self.checks,
            markdown: &self.markdown,
            legacy: &LEGACY,
        };
        let value = advancement::advance(&input, &mut draw, None).map_err(invalid)?;
        Ok((value, series))
    }
    fn resolved(&self, g: &Game, patch: &Value) -> Result<Value> {
        let mut sheet = self.pc.sheet.clone();
        sheet
            .as_object_mut()
            .context("Invalid sheet.")?
            .extend(patch.as_object().context("Invalid patch.")?.clone());
        let resolved = self.pc.world.rules(
            &self.pc.row,
            &sheet,
            &links::read(g.db, self.pc.id)?.unwrap_or_default(),
            None,
        )?;
        if !list(&resolved["missingModules"]).is_empty() {
            return Err(reject(409, "This class is unavailable in the room."));
        }
        Ok(resolved)
    }
    fn study(
        &mut self,
        g: &Game,
        mut wizard: Value,
        roller: &mut Roller,
        attempt: &Value,
    ) -> Result<Output> {
        let Some(level) = self
            .level
            .filter(|n| *n > 0 && wizard.is_object() && self.body["confirm"].is_null())
        else {
            return Err(bad("Study requires an advancing caster with spell study."));
        };
        let name = text(&attempt["name"]);
        let rank = n(&attempt["rank"]);
        if list(&self.checks)
            .iter()
            .any(|v| v["name"] == name && v["rank"] == rank)
        {
            return Ok(Output::ok(wizard));
        }
        if n(&wizard["remaining"]) == 0
            || !list(&wizard["options"][(rank - 1) as usize]).contains(&attempt["name"])
        {
            return Err(bad(
                "Choose an available spell within the character’s spell capacity.",
            ));
        }
        let sides = self.pc.rules()["play"]["spells"]["studySides"]
            .as_i64()
            .unwrap_or(20);
        let roll = roller.standard(g, &format!("1d{sides}"))?;
        roller.finish(g)?;
        let die = n(&roll.value["total"]);
        let modifier = n(&wizard["modifier"]);
        self.checks
            .as_array_mut()
            .context("Invalid study checks.")?
            .push(json!({"name":name,"rank":rank,"die":die,"modifier":modifier}));
        wizard = self.calculate(None)?.0["wizard"].take();
        let events = roller
            .animation(g, &roll, Some(&format!("Learning check · {name}")))?
            .into_iter()
            .collect::<Vec<_>>();
        g.db.execute("INSERT INTO dcc_wizard_studies(character_id,current_level,name,rank,die,modifier) VALUES(?,?,?,?,?,?)",params![self.pc.id,level,name,rank,die,modifier])?;
        dice::animate(g, "roller", &events);
        wizard["diceAnimations"] = Value::Array(events);
        Ok(Output::ok(wizard))
    }
    fn extras(
        &self,
        g: &Game,
        preview: &mut Value,
        patch: &mut Value,
        stream: &mut Stream,
    ) -> Result<()> {
        if let Some(v) = patch["luckyWeapon"].as_str() {
            let name = weapons(g, &self.pc.world)?
                .into_iter()
                .find(|name| name.to_lowercase() == v.to_lowercase())
                .ok_or_else(|| {
                    bad("Choose a lucky weapon from the weapon types available in this room.")
                })?;
            patch["luckyWeapon"] = json!(name);
        }
        let target = &self.pc.sheet["dccBuildLevel"];
        if target == 2 && preview["level"] == 1 {
            patch["xp"] = self.pc.rules()["xp"][1].clone()
        }
        if target != &preview["level"] {
            return Ok(());
        }
        let dice = &self.class["startingGold"];
        if !dice.is_object() {
            return Err(bad("This class has no starting gold rule."));
        }
        let mut sum = |d: &Value| -> Result<(i64, String)> {
            let (count, sides) = (n(&d["count"]), n(&d["sides"]));
            let total =
                (0..count).try_fold(0i64, |v, _| -> Result<i64> { Ok(v + stream.draw(sides)?) })?;
            Ok((total, format!("{count}d{sides}")))
        };
        let (mut gold, mut expr) = sum(dice)?;
        if target == 2 {
            let bonus = dice
                .get("levelTwoBonus")
                .ok_or_else(|| bad("This class has no level 2 starting gold rule."))?;
            if let Some(flat) = bonus.as_i64() {
                gold += flat;
                expr.push_str(&format!(" + {flat}"))
            } else {
                let (amount, dice) = sum(bonus)?;
                let multiplier = n(&bonus["multiplier"]);
                gold += amount * multiplier;
                expr.push_str(&format!(" + ({dice} × {multiplier})"))
            }
        }
        let unit = text(&self.pc.rules()["creation"]["levelOneStart"]["goldUnit"]);
        let mut purse = format!("{gold} {unit}");
        if let Some(existing) = self.pc.sheet["treasure"].as_str().filter(|s| !s.is_empty()) {
            purse.push_str(" + ");
            purse.push_str(existing)
        }
        patch["treasure"] = json!(purse);
        preview["notes"]
            .as_array_mut()
            .context("Invalid notes.")?
            .push(json!(format!("Starting gold: {expr} = {gold} {unit}.")));
        Ok(())
    }
}
pub(super) fn apply(
    g: &mut Game,
    pc: &Pc,
    body: &Value,
    class: &Value,
    level: Option<i64>,
) -> Result<Output> {
    let choices = &body["choices"];
    let checks = if advancement::arcane(class) && level.is_some_and(|v| v != 0) {
        api::rows(
            g.db,
            "SELECT name,rank,die,modifier FROM dcc_wizard_studies WHERE character_id=? AND current_level=? ORDER BY rowid",
            [pc.id, level.unwrap_or_default()],
        )?
    } else {
        vec![]
    };
    let mut statement=g.db.prepare_cached("SELECT die_key,value FROM dcc_mercurial_dice WHERE character_id=? AND current_level=? ORDER BY die_key")?;
    let results = statement
        .query_map([pc.id, level.unwrap_or(-1)], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?
        .collect::<rusqlite::Result<Rolls>>()?;
    drop(statement);
    let mut review = Review {
        pc,
        body,
        level,
        class,
        checks: Value::Array(checks),
        saved: results,
        markdown: String::new(),
    };
    let confirm = body["confirm"].as_str();
    if let Some(tag) = confirm {
        review
            .mac(g)?
            .verify_slice(&hex::decode(tag).map_err(|_| changed())?)
            .map_err(|_| changed())?
    }
    if let Some(l) = level
        && let Some(value) = saved(g, pc.id, l, n(&class["hitDie"]))?
        && choices["hpRoll"] != value
    {
        return Err(bad("Use the recorded HP roll for this level."));
    }
    if let Some(v) = pc.sheet.get("dccBuildLevel")
        && (!matches!(v.as_i64(), Some(1 | 2)) || !level.is_some_and(|l| l < n(v)))
    {
        return Err(bad("Finish character creation before advancing."));
    }
    if level.is_some_and(|l| l > 0 && class["rows"][l as usize]["divineSpells"].is_array()) {
        review.markdown = library::markdown(
            g,
            &pc.world.def,
            &pc.world.state["contentModuleIds"],
            false,
            true,
        )?;
    }
    let guard = json!(hex::encode(review.mac(g)?.finalize().into_bytes()));
    if let Some(prior) = g.data["prepared"].get(0)
        && prior["key"][0][5] != guard
    {
        return Err(reject(
            409,
            "The character changed while rolling. Reopen the level-up review.",
        ));
    }
    let mut roller = Roller::new(g, &guard)?;
    let mut events = vec![];
    let mut fresh = vec![];
    let throwing =
        body["rollMercurial"] == true && confirm.is_none() && !body["studySpell"].is_object();
    let (mut preview, mut stream) = loop {
        let mut pending = vec![];
        let proposal = review.calculate(throwing.then_some(&mut pending))?;
        if pending.is_empty() {
            break proposal;
        }
        for (key, value) in batch(g, &mut roller, &pending, &mut events)? {
            review.saved.insert(key.clone(), value);
            fresh.push((key, value))
        }
    };
    let mut patch = preview
        .as_object_mut()
        .context("Invalid review.")?
        .remove("patch")
        .context("Missing patch.")?;
    if let Some(attempt) = body.get("studySpell") {
        review.resolved(g, &patch)?;
        return review.study(g, preview["wizard"].take(), &mut roller, attempt);
    }
    roller.finish(g)?;
    review.extras(g, &mut preview, &mut patch, &mut stream)?;
    let resolved = review.resolved(g, &patch)?;
    if confirm.is_none() {
        let mut changes = vec![];
        for (k, after) in patch.as_object().context("Invalid patch.")? {
            if pc.sheet.get(k) == Some(after) {
                continue;
            }
            let label = sheets::fields(&resolved["sheetDefinition"])
                .find(|v| v["key"] == *k)
                .and_then(|f| f["label"].as_str())
                .unwrap_or(if k == "weaponTraining" {
                    "Trained weapons"
                } else {
                    k
                });
            changes.push(json!({"key":k,"label":label,"before":pc.sheet[k],"after":after}))
        }
        preview["changes"] = Value::Array(changes);
        preview["fingerprint"] = json!(hex::encode(review.mac(g)?.finalize().into_bytes()));
        if !fresh.is_empty() {
            let tx = Transaction::new_unchecked(g.db, Immediate)?;
            for (key, value) in fresh {
                if tx.execute("INSERT OR IGNORE INTO dcc_mercurial_dice(character_id,current_level,die_key,value) VALUES(?,?,?,?)",params![pc.id,level,key,value])?==0{return Err(changed())}
            }
            tx.commit()?;
        }
        dice::animate(g, "roller", &events);
        preview["diceAnimations"] = Value::Array(events);
        return Ok(Output::ok(preview));
    }
    if preview["wizard"]["unresolvedPatron"] == true {
        return Err(bad("Choose the spell granted by your patron."));
    }
    patch["dccLastAdvancement"] = json!({"id":uuid::Uuid::new_v4().to_string(),"level":preview["level"],"hpRoll":preview["hpRoll"],"hpGain":preview["hpGain"],"choices":choices});
    Ok(Output::ok(pc.update(g, patch, |_| Ok(()))?))
}
