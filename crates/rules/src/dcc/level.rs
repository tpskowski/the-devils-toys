//! A promotion is a pure proposal until the reviewed changes are confirmed.
//! A starting class, later advancements, and the manual builder share it.
use super::*;
use std::collections::HashSet;
mod caster;
pub mod manual;
mod wizard;
use manual::Manual;
pub type Draw<'a> = dyn FnMut(&str, i64) -> Result<i64> + 'a;

pub fn current(sheet: &Value) -> Option<i64> {
    let level = &sheet["level"];
    if (level.is_null() || level.as_str().is_some_and(|s| s.trim().is_empty()))
        && (!truthy(&sheet["class"]) || sheet["class"] == "zero")
    {
        Some(0)
    } else {
        integer(level)
    }
}
fn n(v: &Value) -> i64 {
    integer(v).unwrap_or(0)
}
fn string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => v.to_string(),
    }
}
fn blank(v: &Value) -> bool {
    v.is_null() || v == ""
}
fn equal(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}
fn strings(v: &Value) -> Vec<String> {
    list(v).iter().map(string).collect()
}
pub fn arcane(cls: &Value) -> bool {
    truthy(&cls["promotion"]["castingAbility"])
        && list(&cls["rows"])
            .iter()
            .any(|v| v.get("spellCapacity").is_some())
}
pub struct Input<'a> {
    pub rules: &'a Value,
    pub sheet: &'a Value,
    pub choices: &'a Value,
    pub gm: bool,
    pub checks: &'a Value,
    pub markdown: &'a str,
    pub legacy: &'a Value,
}
struct Edit<'a> {
    input: &'a Input<'a>,
    class: &'a Value,
    creation: &'a Value,
    promotion: &'a Value,
    prior: &'a Value,
    row: &'a Value,
    level: usize,
    next: i64,
    alignment: &'a str,
    patch: Value,
    notes: Vec<String>,
    spells: Vec<String>,
    study: Vec<Vec<String>>,
    wizard: Option<Value>,
    mercurial: Vec<Value>,
    divine: Vec<Vec<String>>,
}
impl<'a> Edit<'a> {
    fn begin(input: &'a Input) -> Result<Self> {
        let (r, s, b) = (input.rules, input.sheet, input.choices);
        let (cls, alignment) = (text(&b["class"]), text(&b["alignment"]));
        let class = r["classes"].get(cls).context("Unknown class.")?;
        let c = &r["creation"];
        let p = &class["promotion"];
        let xp_table = list(&r["xp"]);
        let max = xp_table.len() as i64 - 1;
        let level = current(s)
            .or_else(|| {
                if blank(&s["level"]) {
                    integer(&b["currentLevel"])
                } else {
                    None
                }
            })
            .filter(|n| (0..=max).contains(n))
            .with_context(|| format!("Enter the current level (0–{max}) before advancing."))?
            as usize;
        if level == 0 {
            ensure!(
                blank(&s["class"]) || s["class"] == "zero" || !blank(&s["level"]),
                "A class sheet needs its current class level (1–{max})."
            );
            let race = occupation(r, &s["occupation"])
                .or_else(|| b["ancestry"].as_str())
                .unwrap_or_default();
            ensure!(
                !race.is_empty() && race == p["ancestry"],
                "Choose the class allowed by the funnel occupation or confirm the ancestry."
            )
        } else {
            ensure!(
                s["class"] == cls,
                "Advance in the character’s current class."
            )
        }
        let xp = if blank(&s["xp"]) {
            0
        } else {
            integer(&s["xp"])
                .filter(|v| *v >= 0)
                .context("Correct the XP total on the sheet.")?
        };
        let survivor =
            input.gm && c["survivorPromotion"] == true && level == 0 && xp < n(&xp_table[0]);
        ensure!(
            b["survivor"] != true || survivor,
            "Only the judge can promote a first-adventure survivor below the threshold."
        );
        ensure!(
            survivor || xp >= n(&xp_table[level]),
            "The next XP threshold has not been reached."
        );
        let saved = text(&s["alignment"]);
        if c["alignmentDescriptions"]
            .as_object()
            .is_some_and(|m| m.keys().any(|k| equal(saved, k)))
        {
            ensure!(
                equal(saved, alignment),
                "Use the character’s recorded alignment."
            );
        }
        let row = class["rows"]
            .get(level)
            .context("Missing class progression.")?;
        let prior = level
            .checked_sub(1)
            .and_then(|i| class["rows"].get(i))
            .unwrap_or(&Value::Null);
        let count = |v: &Value| {
            text(v)
                .split('+')
                .map(|t| {
                    t.split('d')
                        .next()
                        .unwrap_or_default()
                        .trim()
                        .parse::<i64>()
                        .unwrap_or_default()
                        .clamp(0, 2)
                })
                .sum::<i64>()
        };
        let gained = count(
            prior
                .get("actionDice")
                .unwrap_or(&c["baseCombat"]["actionDice"]),
        ) < 2
            && count(&row["actionDice"]) >= 2;
        let mut notes = strings(&p["notes"]);
        if !gained {
            notes.retain(|v| {
                !matches!(
                    v.as_str(),
                    "Secondary action die is for spell checks."
                        | "Use additional action dice for attacks or spells."
                )
            })
        }
        notes.extend(strings(
            &p[if level == 0 {
                "firstLevelNotes"
            } else {
                "laterNotes"
            }],
        ));
        let next = level as i64 + 1;
        let mut patch = json!({"class":cls,"level":next,"alignment":alignment});
        if survivor {
            patch["xp"] = xp_table[0].clone()
        }
        Ok(Self {
            input,
            class,
            creation: c,
            promotion: p,
            prior,
            row,
            level,
            next,
            alignment,
            patch,
            notes,
            spells: vec![],
            study: vec![],
            wizard: None,
            mercurial: vec![],
            divine: vec![],
        })
    }
    fn ability(&self, k: &str) -> Result<i64> {
        modifier(self.input.sheet, k, self.input.rules)
            .with_context(|| format!("Enter the {k} score or modifier on the sheet."))
    }
    fn birth(&self, k: &str) -> Result<i64> {
        let s = self.input.sheet;
        let value = text(&s["luckyRoll"]).to_lowercase();
        if !list(&self.creation["augurNames"][k])
            .iter()
            .any(|v| value.contains(text(v)))
        {
            return Ok(0);
        }
        integer(&s["birthAugurModifier"])
            .or_else(|| ability(&s["startingLuck"], self.input.rules))
            .context("Enter the original birth augur modifier on the sheet.")
    }
    fn stat(&self, key: &str) -> Result<i64> {
        self.creation["statAbilities"][key]
            .as_str()
            .map_or(Ok(0), |k| self.ability(k))
    }
    fn keep(&mut self, key: &str, standard: &str) {
        let mut label = String::new();
        for c in key.chars() {
            if c.is_ascii_uppercase() {
                label.push(' ')
            }
            label.push(c.to_ascii_lowercase())
        }
        self.notes.push(format!(
            "Kept handwritten {label} (“{}”). Class value: {standard}.",
            string(&self.input.sheet[key])
        ));
    }
    fn bonus(
        &mut self,
        key: &str,
        after: i64,
        before: i64,
        base: impl FnOnce(&Self) -> Result<i64>,
    ) -> Result<()> {
        let existing = &self.input.sheet[key];
        if blank(existing) {
            self.patch[key] = json!(base(self)? + after)
        } else if let Some(v) = integer(existing) {
            self.patch[key] = json!(v + after - before)
        } else {
            self.keep(key, &after.to_string())
        }
        Ok(())
    }
    fn standard(&mut self, key: &str, after: &Value, before: &Value) {
        let v = &self.input.sheet[key];
        if blank(v) || equal(&string(v), &string(before)) || equal(&string(v), &string(after)) {
            self.patch[key] = after.clone()
        } else {
            self.keep(key, &string(after))
        }
    }
    fn features(&mut self) -> Result<()> {
        let (r, s, b) = (self.input.rules, self.input.sheet, self.input.choices);
        let (p, row, prior, c) = (self.promotion, self.row, self.prior, self.creation);
        let (level, next) = (self.level, self.next);
        for k in ["reflexSave", "fortitudeSave", "willSave"] {
            self.bonus(
                k,
                n(&row[k]),
                n(&prior[k]),
                |v| Ok(v.stat(k)? + v.birth(k)?),
            )?
        }
        for k in ["criticalDie", "criticalTable", "actionDice"] {
            self.standard(k, &row[k], prior.get(k).unwrap_or(&c["baseCombat"][k]))
        }
        if text(&row["attack"]).contains('d') {
            let strip = |v: &Value| Value::String(text(v).chars().skip(1).collect());
            self.standard("deedDie", &strip(&row["attack"]), &strip(&prior["attack"]));
            let before = if integer(&s["attack"]) == Some(0) {
                &s["attack"]
            } else {
                &json!("+0")
            };
            self.standard(
                "attack",
                &row["attack"],
                prior.get("attack").unwrap_or(before),
            );
        } else {
            for k in ["attack", "meleeAttack", "missileAttack"] {
                self.bonus(k, n(&row["attack"]), n(&prior["attack"]), |v| {
                    if k == "attack" {
                        Ok(0)
                    } else {
                        Ok(v.stat(k)? + v.birth(k)?)
                    }
                })?
            }
        }
        let titles = &self.class["titles"][self.alignment];
        if let Some(title) = titles.get(level) {
            if blank(&s["title"]) || level > 0 && equal(text(&s["title"]), text(&titles[level - 1]))
            {
                self.patch["title"] = title.clone()
            } else {
                self.notes.push(format!(
                    "Suggested title: {}. Your title is retained.",
                    text(title)
                ))
            }
        } else if truthy(&b["title"]) {
            self.patch["title"] = b["title"].clone()
        }
        if truthy(&row["criticalThreatRange"]) {
            self.standard(
                "criticalThreatRange",
                &row["criticalThreatRange"],
                &prior["criticalThreatRange"],
            )
        }
        if p["initiativePerLevel"] == true {
            self.bonus("initiative", next, level as i64, |v| {
                Ok(v.stat("initiative")? + v.birth("initiative")?)
            })?;
            self.bonus("initiativeBonus", next, level as i64, |_| Ok(0))?
        }
        if level == 0 && p["luckyWeapon"] == true {
            let weapon = text(&b["luckyWeapon"]).trim();
            ensure!(
                !weapon.is_empty(),
                "Choose a specific lucky weapon, such as a longsword."
            );
            self.patch["luckyWeapon"] = json!(weapon);
            self.patch["fixedLuck"] = json!(self.ability("luck")?);
        }
        if level == 0 && truthy(&p["shieldBash"]) {
            self.standard("shieldBashActionDie", &p["shieldBash"], &Value::Null)
        }
        if p["nightlyLuck"] == true {
            self.bonus("nightlyLuck", next, level as i64, |_| Ok(0))?
        }
        if row.get("stealth").is_some() {
            self.bonus("stealth", n(&row["stealth"]), n(&prior["stealth"]), |_| {
                Ok(0)
            })?
        }
        if truthy(&row["luckDie"]) {
            self.standard("luckDie", &row["luckDie"], &prior["luckDie"]);
            self.bonus("scrollCheckModifier", 0, 0, |v| {
                Ok(v.ability("intelligence")?
                    + v.birth("castSpellFromScroll")?
                    + v.birth("spellCheck")?)
            })?;
            for (key, values) in r["skills"][self.alignment]
                .as_object()
                .into_iter()
                .flatten()
            {
                let before = level
                    .checked_sub(1)
                    .map(|l| &values[l])
                    .unwrap_or(&Value::Null);
                if values[level].is_string() {
                    self.standard(key, &values[level], before)
                } else {
                    self.bonus(key, n(&values[level]), n(before), |v| {
                        let ability = c["skillAbilities"][key]
                            .as_str()
                            .map_or(Ok(0), |k| v.ability(k))?;
                        Ok(ability + v.birth(key)?)
                    })?
                }
            }
        }
        Ok(())
    }
}

impl Edit<'_> {
    fn languages(&mut self, dice: &mut Dice) -> Result<()> {
        let (p, c, s) = (self.promotion, self.creation, self.input.sheet);
        if self.level != 0 || (!truthy(&p["language"]) && !truthy(&p["languageRolls"])) {
            return Ok(());
        }
        let original = text(&s["languages"]).trim();
        let mut known = original
            .split([',', ';', '\n'])
            .map(|v| v.trim().to_lowercase())
            .filter(|v| !v.is_empty())
            .collect::<HashSet<_>>();
        let mut names = vec![];
        if !original.is_empty() {
            names.push(original.to_string())
        }
        let mut add = |known: &mut HashSet<String>, v: &str| {
            if !v.is_empty() && known.insert(v.to_lowercase()) {
                names.push(v.to_owned())
            }
        };
        add(&mut known, text(&p["language"]));
        if truthy(&p["languageRolls"]) {
            let intelligence = integer(&s["intelligence"])
                .context("Enter Intelligence to determine promotion languages.")?;
            if intelligence >= n(&c["languageMinimum"]) {
                let count = if p["languageRolls"] == "modifier" {
                    self.ability("intelligence")?.max(0)
                } else {
                    1
                };
                add(&mut known, text(&c["commonLanguage"]));
                add(
                    &mut known,
                    text(&c["ancestries"][text(&p["ancestry"])]["language"]),
                );
                let weights = &self.input.rules["languages"][text(&self.input.choices["class"])];
                for i in 1..=count {
                    let mut pool = vec![];
                    for (key, weight) in weights.as_object().into_iter().flatten() {
                        let name = if key == "Alignment tongue" {
                            text(&c["tongues"][self.alignment])
                        } else {
                            key
                        };
                        if !known.contains(&name.to_lowercase()) {
                            let size = usize::try_from(n(weight))?;
                            ensure!(size <= 1_000_000 - pool.len(), "Invalid language weights.");
                            pool.extend(std::iter::repeat_n(name.to_owned(), size))
                        }
                    }
                    if pool.is_empty() {
                        break;
                    }
                    let pick = dice.choose(&format!("Class language {i}"), &pool, "")?;
                    add(&mut known, &pick);
                }
            } else {
                self.notes.push(string(&c["notes"]["lowIntelligence"]))
            }
        }
        if names.len() > usize::from(!original.is_empty()) {
            self.patch["languages"] = json!(names.join(", "))
        }
        Ok(())
    }
}
struct Dice<'a, 'b> {
    draw: &'a mut Draw<'a>,
    manual: Option<&'a mut Manual<'b>>,
}
impl Dice<'_, '_> {
    fn choose(&mut self, label: &str, pool: &[String], key: &str) -> Result<String> {
        if let Some(m) = &mut self.manual {
            return m.pick(label, pool, false);
        }
        let n = (self.draw)(key, pool.len() as i64)?;
        pool.get(n.saturating_sub(1) as usize)
            .cloned()
            .context("Invalid random choice.")
    }
    fn number(&mut self, label: &str, key: &str, sides: i64) -> Result<i64> {
        if let Some(m) = &mut self.manual {
            m.number(label, 1, sides)
        } else {
            (self.draw)(key, sides)
        }
    }
}
pub fn advance<'a>(
    input: &Input,
    draw: &'a mut Draw<'a>,
    manual: Option<&'a mut Manual>,
) -> Result<Value> {
    let mut edit = Edit::begin(input)?;
    let (s, b) = (input.sheet, input.choices);
    let sides = n(&edit.class["hitDie"]);
    let app = draw("", sides)?;
    let roll = b
        .get("hpRoll")
        .map_or(Some(app), integer)
        .filter(|v| (1..=sides).contains(v))
        .with_context(|| format!("Enter a physical HP roll from 1 to {sides}."))?;
    let (hp, max) = integer(&s["hpCurrent"])
        .zip(integer(&s["hpMax"]))
        .context("Enter current and maximum HP on the sheet before advancing.")?;
    let stamina = edit.stat("hp")?;
    let augur = edit.birth("hp")?;
    let gain = n(&edit.creation["minimumHpGain"]).max(roll + stamina + augur);
    edit.patch["hpCurrent"] = json!(hp + gain);
    edit.patch["hpMax"] = json!(max + gain);
    edit.features()?;
    let mut dice = Dice { draw, manual };
    edit.languages(&mut dice)?;
    if truthy(&edit.promotion["castingAbility"]) {
        edit.casting(&mut dice)?
    }
    let mut review = json!({"patch":edit.patch,"notes":edit.notes,"spells":edit.spells,"study":edit.study,"mercurial":edit.mercurial,"divineRolls":edit.divine,"level":edit.next,"hpRoll":roll,"hpGain":gain,"stamina":stamina,"augur":augur});
    if let Some(wizard) = edit.wizard {
        review["wizard"] = wizard
    }
    Ok(review)
}
pub(super) fn evaluate(r: &Value, s: &Value, b: &Value, settings: &Value) -> Result<Value> {
    let input = Input {
        rules: r,
        sheet: s,
        choices: b,
        gm: settings["gm"] == true,
        checks: &settings["checks"],
        markdown: text(&settings["markdown"]),
        legacy: &settings["legacy"],
    };
    let mut index = 0;
    let mut draw = |_: &str, sides: i64| {
        ensure!(sides >= 1, "Invalid die");
        let v = n(&settings["draws"][index]).rem_euclid(sides) + 1;
        index += 1;
        Ok(v)
    };
    advance(&input, &mut draw, None)
}
