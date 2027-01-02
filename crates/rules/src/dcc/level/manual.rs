//! Resolve an answer only if it is still legal for this exact step. Repeated
//! calculations replace fields in place, retaining the order of the form.
use super::*;
use crate::tables::Table;
pub struct Manual<'a> {
    answers: &'a Value,
    level: i64,
    fields: Vec<Value>,
}
impl Manual<'_> {
    fn set(&mut self, v: Value) {
        if let Some(old) = self.fields.iter_mut().find(|x| x["key"] == v["key"]) {
            *old = v
        } else {
            self.fields.push(v)
        }
    }
    pub(super) fn number(&mut self, label: &str, min: i64, max: i64) -> Result<i64> {
        ensure!(max >= min, "Invalid dice range.");
        let key = format!("{}:{label}", self.level);
        let value = signed(&self.answers[&key])
            .filter(|n| (min..=max).contains(n))
            .unwrap_or(min);
        self.set(
            json!({"key":key,"level":self.level,"label":label,"min":min,"max":max,"value":value}),
        );
        Ok(value)
    }
    pub(super) fn pick(&mut self, label: &str, pool: &[String], custom: bool) -> Result<String> {
        let mut seen = HashSet::new();
        let options = pool
            .iter()
            .map(String::as_str)
            .filter(|s| seen.insert(*s))
            .collect::<Vec<_>>();
        let first = options
            .first()
            .with_context(|| format!("No options available for {label}."))?;
        let key = format!("{}:{label}", self.level);
        let value = self.answers[&key]
            .as_str()
            .filter(|s| options.contains(s) || custom && !s.trim().is_empty())
            .map(str::trim)
            .unwrap_or(first)
            .to_owned();
        let mut v =
            json!({"key":key,"level":self.level,"label":label,"options":options,"value":value});
        if custom {
            v["allowCustom"] = json!(true)
        }
        self.set(v);
        Ok(value)
    }
    fn gold(&mut self, rule: &Value) -> Result<i64> {
        ensure!(rule.is_object(), "Missing starting gold rules.");
        let mut amount = self.number(
            "Starting gold roll",
            n(&rule["count"]),
            n(&rule["count"]) * n(&rule["sides"]),
        )?;
        if self.level == 2 {
            let bonus = rule
                .get("levelTwoBonus")
                .context("Missing level 2 starting gold rules.")?;
            amount += if let Some(flat) = integer(bonus) {
                flat
            } else {
                let multiplier = n(&bonus["multiplier"]);
                let count = n(&bonus["count"]);
                self.number(
                    &format!("Bonus gold roll (×{multiplier})"),
                    count,
                    count * n(&bonus["sides"]),
                )? * multiplier
            };
        }
        Ok(amount)
    }
}
pub struct Builder<'a> {
    pub rules: &'a Value,
    pub tables: Vec<&'a Table>,
    pub classes: Option<Vec<String>>,
    pub weapons: Vec<String>,
    pub markdown: &'a str,
    pub legacy: &'a Value,
}
impl Builder<'_> {
    pub fn build(&self, target: i64, answers: &Value) -> Result<Value> {
        ensure!((0..=2).contains(&target), "Invalid starting level.");
        let r = self.rules;
        let c = &r["creation"];
        let mut draws = funnel::Draws {
            die: &mut |_| Ok(1),
            answers: Some(answers),
            fields: vec![],
        };
        let alignment = draws.pick(
            "Alignment",
            c["alignmentDescriptions"]
                .as_object()
                .context("Missing alignments.")?
                .keys()
                .map(String::as_str)
                .collect(),
        )?;
        let classes = r["classes"]
            .as_object()
            .into_iter()
            .flat_map(|v| v.keys())
            .filter(|k| self.classes.as_ref().is_none_or(|v| v.contains(*k)))
            .collect::<Vec<_>>();
        ensure!(
            target == 0 || !classes.is_empty(),
            "Enable a character class in this room to build above level 0."
        );
        let ancestry = |occupation_value: &Value| {
            occupation(r, occupation_value)
                .or_else(|| default_ancestry(r))
                .unwrap_or_default()
        };
        let mut tables = self.tables.clone();
        let mut filtered;
        if target != 0
            && self.classes.is_some()
            && let Some(t) = tables.iter_mut().find(|t| t.id == c["occupationTable"])
        {
            filtered = (*t).clone();
            filtered.rows.retain(|row| {
                let race = ancestry(&json!(row.cells.first()));
                classes
                    .iter()
                    .any(|k| r["classes"][*k]["promotion"]["ancestry"] == race)
            });
            *t = &filtered
        }
        let mut sheet = funnel::roll(r, &tables, Some(&alignment), &mut draws)?;
        sheet["dccBuildLevel"] = json!(target);
        let race = ancestry(&sheet["occupation"]);
        let mut m = Manual {
            answers,
            level: 0,
            fields: draws.fields,
        };
        let start = &c["levelOneStart"];
        for (flag, item, sep, k) in [
            (
                "omitRandomEquipment",
                "equipment",
                "\n",
                "0:Starting equipment",
            ),
            (
                "replaceStartingPurse",
                "treasure",
                " + ",
                "0:Starting copper",
            ),
        ] {
            if target > 0 && start[flag] == true {
                sheet[item] = json!(
                    text(&sheet[item])
                        .split(sep)
                        .skip(1)
                        .collect::<Vec<_>>()
                        .join(sep)
                );
                m.fields.retain(|f| f["key"] != k)
            }
        }
        let mut mercurial = vec![];
        for level in 1..=target {
            m.level = level;
            let cls = if level == 1 {
                let names = classes
                    .iter()
                    .filter(|k| r["classes"][k.as_str()]["promotion"]["ancestry"] == race)
                    .map(|s| s.to_string())
                    .collect::<Vec<_>>();
                m.pick("Class", &names, false)?
            } else {
                string(&sheet["class"])
            };
            let d = &r["classes"][&cls];
            let p = &d["promotion"];
            sheet["xp"] = r["xp"][(level - 1) as usize].clone();
            let mut choices = json!({"class":cls,"alignment":alignment,"ancestry":race,"seed":"","hpRoll":m.number("Class HP die",1,n(&d["hitDie"]))?});
            if level == 1 && p["luckyWeapon"] == true {
                choices["luckyWeapon"] = json!(m.pick("Lucky weapon", &self.weapons, false)?)
            }
            if level == 1 && d["rows"][0]["divineSpells"].is_array() {
                choices["deity"] =
                    json!(m.pick("Deity", &strings(&r["deities"][&alignment]["names"]), false)?)
            }
            let mut checks = vec![];
            let calculate = |m: &mut Manual, b: &Value, checks: &[Value]| {
                let input = Input {
                    rules: r,
                    sheet: &sheet,
                    choices: b,
                    gm: false,
                    checks: &json!(checks),
                    markdown: self.markdown,
                    legacy: self.legacy,
                };
                advance(&input, &mut |_, _| Ok(1), Some(m))
            };
            let mut result = calculate(&mut m, &choices, &checks)?;
            if level == 1 && p["luckySpell"] == true && !list(&result["spells"]).is_empty() {
                let mut options = vec!["None".to_owned()];
                options.extend(strings(&result["spells"]));
                let pick = m.pick("Lucky spell", &options, false)?;
                if pick != "None" {
                    choices["luckySpell"] = json!(pick);
                    result = calculate(&mut m, &choices, &checks)?
                }
            }
            while level > 1 && n(&result["wizard"]["remaining"]) > 0 {
                let wizard = &result["wizard"];
                let groups = list(&wizard["options"]);
                let mut names = vec!["Skip study".to_owned()];
                names.extend(groups.iter().flat_map(strings));
                if names.len() == 1 {
                    break;
                }
                let attempt = checks.len() + 1;
                let name = m.pick(&format!("Study spell {attempt}"), &names, false)?;
                let Some(rank) = groups
                    .iter()
                    .position(|group| list(group).iter().any(|v| v == &name))
                else {
                    break;
                };
                let die = m.number(&format!("Study check {attempt}"), 1, 20)?;
                checks.push(
                    json!({"name":name,"rank":rank+1,"die":die,"modifier":wizard["modifier"]}),
                );
                result = calculate(&mut m, &choices, &checks)?
            }
            for mut row in list(&result["mercurial"]).iter().cloned() {
                row["level"] = json!(level);
                mercurial.push(row)
            }
            sheet.as_object_mut().context("Invalid sheet.")?.extend(
                result["patch"]
                    .as_object()
                    .context("Missing advancement.")?
                    .clone(),
            );
            if level == target {
                let gold = m.gold(&d["startingGold"])?;
                sheet["treasure"] = json!(
                    [
                        format!("{gold} {}", text(&start["goldUnit"])),
                        string(&sheet["treasure"])
                    ]
                    .into_iter()
                    .filter(|v| !v.is_empty())
                    .collect::<Vec<_>>()
                    .join(" + ")
                )
            }
        }
        Ok(json!({"fields":m.fields,"sheet":sheet,"mercurial":mercurial}))
    }
}
