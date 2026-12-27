//! A funnel is a sequence of dice and named choices over the same
//! installed tables. A manual preview records the available choices and
//! resolves missing answers to their initial values. Random rolls get no
//! caller-provided seed in production.
use super::*;
use crate::tables::{Row, Table};
pub struct Draws<'a> {
    pub die: &'a mut dyn FnMut(i64) -> Result<i64>,
    pub answers: Option<&'a Value>,
    pub fields: Vec<Value>,
}
impl Draws<'_> {
    fn number(&mut self, label: &str, count: i64, sides: i64, average: bool) -> Result<i64> {
        ensure!(
            (1..=10000).contains(&count) && (1..=1_000_000).contains(&sides),
            "Invalid number of starting dice."
        );
        if let Some(answers) = self.answers {
            let key = format!("0:{label}");
            let max = count * sides;
            let initial = if average {
                (count * (sides + 1) + 1) / 2
            } else {
                count
            };
            let value = signed(&answers[&key])
                .filter(|n| (count..=max).contains(n))
                .unwrap_or(initial);
            self.fields.push(
                json!({"key":key,"level":0,"label":label,"min":count,"max":max,"value":value}),
            );
            Ok(value)
        } else {
            (0..count).try_fold(0, |total, _| Ok(total + (self.die)(sides)?))
        }
    }
    pub fn pick(&mut self, label: &str, pool: Vec<&str>) -> Result<String> {
        let Some(first) = pool.first() else {
            bail!("No options available for {label}.")
        };
        if let Some(answers) = self.answers {
            let key = format!("0:{label}");
            let mut seen = std::collections::HashSet::new();
            let options = pool
                .iter()
                .copied()
                .filter(|s| seen.insert(*s))
                .collect::<Vec<_>>();
            let value = answers[&key]
                .as_str()
                .filter(|v| options.contains(v))
                .map(str::trim)
                .unwrap_or(first);
            self.fields
                .push(json!({"key":key,"level":0,"label":label,"options":options,"value":value}));
            Ok(value.to_owned())
        } else {
            let choice = (self.die)(pool.len() as i64)?;
            Ok(pool
                .get(choice.saturating_sub(1) as usize)
                .context("Invalid draw")?
                .to_string())
        }
    }
    fn table<'a>(
        &mut self,
        tables: &[&'a Table],
        id: &Value,
        label: &str,
    ) -> Result<(&'a Row, i64)> {
        let sign = label == "Lucky sign";
        let Some(table) = tables.iter().find(|t| *id == t.id && !t.rows.is_empty()) else {
            if sign {
                bail!("Missing birth augur table.")
            }
            bail!("Missing character creation table: {}", text(id))
        };
        let manual = self.answers.is_some();
        let row = if manual {
            let name = self.pick(label, table.rows.iter().map(first).collect())?;
            table.rows.iter().find(|v| first(v) == name)
        } else {
            None
        };
        let selected = if let Some(r) = row {
            r.min
        } else {
            let d = table.dice.to_ascii_lowercase();
            let sides = d
                .strip_prefix("1d")
                .or_else(|| d.strip_prefix('d'))
                .filter(|n| !n.starts_with('0'))
                .and_then(|v| v.parse().ok())
                .filter(|v: &i64| *v > 0)
                .with_context(|| format!("Expected a single die for {}", table.name))?;
            (self.die)(sides)?
        };
        let result = if manual && !sign {
            row
        } else {
            table
                .rows
                .iter()
                .find(|r| (r.min..=r.max).contains(&selected))
        };
        Ok((
            result.with_context(|| {
                format!(
                    "Missing DCC creation table result: {} {}",
                    table.id,
                    if sign {
                        selected.to_string()
                    } else {
                        "undefined".into()
                    }
                )
            })?,
            selected,
        ))
    }
}
fn first(r: &Row) -> &str {
    r.cells.first().map(String::as_str).unwrap_or_default()
}
fn number(v: &Value) -> i64 {
    signed(v).unwrap_or(0)
}
fn pending(d: &Value, tables: &[&Table], sheet: &Value) -> Result<Value> {
    let c = &d["creation"];
    let race = occupation(d, &sheet["occupation"])
        .or_else(|| default_ancestry(d))
        .context("Missing ancestry")?;
    let eligible = integer(&sheet["intelligence"]).unwrap_or(0) >= number(&c["languageMinimum"]);
    let sign = tables
        .iter()
        .find(|t| t.id == c["augurTable"])
        .and_then(|t| t.rows.iter().find(|r| sheet["luckyRoll"] == first(r)));
    let lucky = sign.is_some_and(|row| {
        list(&c["augurs"]["languages"])
            .iter()
            .any(|v| (row.min..=row.max).contains(&number(v)))
    });
    let bonus = if lucky {
        integer(&sheet["birthAugurModifier"])
            .or_else(|| ability(&sheet["startingLuck"], d))
            .unwrap_or(0)
    } else {
        0
    };
    let extra = if eligible {
        (modifier(sheet, "intelligence", d).unwrap_or(0) + bonus).max(0)
    } else {
        0
    };
    Ok(
        json!({"race":race,"extra":extra,"native":if eligible{text(&c["ancestries"][race]["language"])}else{""}}),
    )
}
pub fn languages(
    d: &Value,
    tables: &[&Table],
    sheet: &Value,
    original: &str,
    alignment: &str,
    draws: &mut Draws,
) -> Result<String> {
    let c = &d["creation"];
    let next = pending(d, tables, sheet)?;
    let (native, race) = (text(&next["native"]), text(&next["race"]));
    let old = text(&c["ancestries"][original]["language"]);
    let mut known = text(&sheet["languages"])
        .split(',')
        .map(str::trim)
        .filter(|v| !v.is_empty() && (*v != old || *v == native))
        .map(str::to_owned)
        .collect::<Vec<_>>();
    if !native.is_empty() && !known.iter().any(|s| s == native) {
        known.push(native.to_owned())
    }
    let table = tables
        .iter()
        .find(|t| t.id == c["languageTables"][race] && !t.rows.is_empty())
        .with_context(|| format!("Missing starting language table for {race}"))?;
    for i in 0..number(&next["extra"]) {
        // Weight by row width, without allocating a copy per die face.
        let mut pool = vec![];
        let mut size = 0i64;
        for row in &table.rows {
            let item = if first(row) == "Alignment tongue" {
                text(&c["tongues"][alignment])
            } else {
                first(row)
            };
            if known.iter().any(|s| s == item) {
                continue;
            }
            let count = row
                .max
                .checked_sub(row.min)
                .and_then(|n| n.checked_add(1))
                .filter(|n| *n > 0)
                .context("Invalid language range")?;
            size = size.checked_add(count).context("Too many languages")?;
            pool.push((item, size));
        }
        if pool.is_empty() {
            break;
        }
        known.push(if draws.answers.is_some() {
            draws.pick(
                &format!("Bonus language {}", i + 1),
                pool.iter().map(|p| p.0).collect(),
            )?
        } else {
            let roll = (draws.die)(size)?;
            pool.into_iter()
                .find(|(_, end)| roll <= *end)
                .context("Invalid language draw")?
                .0
                .to_owned()
        });
    }
    Ok(known.join(", "))
}

pub fn roll(
    d: &Value,
    tables: &[&Table],
    alignment: Option<&str>,
    draws: &mut Draws,
) -> Result<Value> {
    let c = &d["creation"];
    let mut sheet = json!({});
    for v in list(&c["abilityOrder"]) {
        let key = text(v);
        let mut letters = key.chars();
        let label = format!(
            "{}{}",
            letters.next().context("Empty ability")?.to_uppercase(),
            letters.as_str()
        );
        let score = draws.number(
            &label,
            number(&c["abilityDice"][0]),
            number(&c["abilityDice"][1]),
            true,
        )?;
        sheet[key] = json!(score);
        sheet[format!("{key}Modifier")] =
            json!(ability(&sheet[key], d).context("Missing ability modifier")?);
    }
    let luck = number(&sheet["luckModifier"]);
    let (sign, augur) = draws.table(tables, &c["augurTable"], "Lucky sign")?;
    let bonus = |k: &str| {
        if list(&c["augurs"][k]).iter().any(|v| v == augur) {
            luck
        } else {
            0
        }
    };
    let start = |s: &Value, key: &str| {
        number(&s[format!("{}Modifier", text(&c["statAbilities"][key]))]) + bonus(key)
    };
    let (job, _) = draws.table(tables, &c["occupationTable"], "Occupation")?;
    let profession = first(job);
    let weapon = job.cells.get(1).context("Missing occupation weapon")?;
    let goods = job.cells.get(2).context("Missing trade good")?;
    let name = training(weapon);
    let mut occupation_name = profession.to_owned();
    let mut trade = goods.clone();
    let mut notes = vec![];
    let pool = |key: &str| list(&c[key]).iter().map(text).collect::<Vec<_>>();
    if c["cropOccupation"] == profession {
        occupation_name = format!(
            "{} {}",
            draws.pick("Crop", pool("crops"))?,
            profession.to_lowercase()
        );
    }
    if list(&c["livestock"]).iter().any(|v| v == goods) {
        notes.push(format!("If this is a duplicate farmer or herder in the party, replace the starting animal with a {}.",draws.pick("Alternate livestock",pool("animals"))?));
    }
    if c["cart"] == *goods {
        trade.push_str(&format!(
            " (contents: {})",
            draws.pick("Cart contents", pool("loads"))?
        ))
    }
    let mut weapons = inventory::occupation_label(weapon, &d["play"]["occupationDamage"]);
    if let Some(ammo) = list(&c["ammunition"])
        .iter()
        .find(|rule| name.to_lowercase().contains(text(&rule["contains"])))
    {
        let n = draws.number("Starting ammunition", 1, number(&ammo["sides"]), false)?;
        if let Some(label) = ammo["label"].as_str().filter(|v| !v.is_empty()) {
            weapons.push_str(&format!("\n{n} {label}"))
        } else {
            weapons.push_str(&format!(" × {n}"))
        }
    }
    let race = occupation(d, &json!(profession))
        .or_else(|| default_ancestry(d))
        .context("Missing ancestry")?;
    let traits = &c["ancestries"][race];
    if let Some(note) = traits["note"].as_str().filter(|s| !s.is_empty()) {
        notes.push(note.to_owned())
    }
    if number(&sheet["intelligence"]) < number(&c["literacyMinimum"]) {
        notes.push("Cannot read or write.".into())
    }
    let mut background = sheet.clone();
    background["occupation"] = json!(occupation_name);
    background["luckyRoll"] = json!(first(sign));
    background["birthAugurModifier"] = json!(luck);
    let pending = pending(d, tables, &background)?;
    let mut known = [text(&c["commonLanguage"]), text(&pending["native"])]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(", ");
    if let Some(alignment) = alignment {
        background["languages"] = json!(known);
        known = languages(
            d,
            tables,
            &background,
            text(&pending["race"]),
            alignment,
            draws,
        )?;
    }
    let hp = number(&c["minimumHpGain"])
        .max(draws.number("HP die", 1, number(&c["hpDie"]), false)? + start(&sheet, "hp"));
    let armor = number(&c["armor"][goods]);
    let mut equipment = first(
        draws
            .table(tables, &c["equipmentTable"], "Starting equipment")?
            .0,
    )
    .to_owned();
    let copper = draws.number(
        "Starting copper",
        number(&c["copperDice"][0]),
        number(&c["copperDice"][1]),
        false,
    )?;
    let unit = list(&c["changeCoins"])
        .last()
        .and_then(Value::as_str)
        .context("Missing coin unit")?;
    let mut treasure = format!("{copper} {unit}");
    if !goods.trim().is_empty() && treasure::copper(goods, c).is_some() {
        treasure.push_str(&format!(" + {goods}"))
    } else if armor == 0 {
        equipment.push('\n');
        equipment.push_str(&trade)
    }
    sheet["class"] = json!("zero");
    sheet["level"] = json!(0);
    sheet["xp"] = json!(0);
    sheet["alignment"] = json!(alignment.unwrap_or_default());
    if alignment.is_none() {
        sheet["dccPendingAlignment"] = pending
    }
    sheet["occupation"] = json!(occupation_name);
    sheet["trainedWeapon"] = json!(name);
    sheet["tradeGood"] = json!(trade);
    sheet["dccTradeGoodIssued"] = json!(true);
    sheet["occupationNotes"] = json!(notes.join("\n"));
    sheet["startingLuck"] = sheet["luck"].clone();
    sheet["birthAugurModifier"] = json!(luck);
    sheet["luckyRoll"] = json!(first(sign));
    sheet["hpCurrent"] = json!(hp);
    sheet["hpMax"] = json!(hp);
    sheet["languages"] = json!(known);
    sheet["speed"] = json!(format!(
        "{} ft",
        number(&traits["speed"]) + number(&c["speedLuckMultiplier"]) * bonus("speed")
    ));
    for key in ["reflexSave", "fortitudeSave", "willSave"] {
        sheet[key] = json!(start(&sheet, key))
    }
    sheet["armorClass"] = json!(number(&c["baseArmorClass"]) + armor + start(&sheet, "armorClass"));
    sheet["initiative"] = json!(start(&sheet, "initiative").to_string());
    if let Some(base) = c["baseCombat"].as_object() {
        for (k, v) in base {
            sheet[k] = v.clone()
        }
    }
    let fumble = &c["fumbleDice"];
    if let Some(value) = if fumble.is_array() {
        fumble.get(armor as usize)
    } else {
        fumble.get(armor.to_string())
    } {
        sheet["fumbleDie"] = value.clone()
    }
    for key in [
        "meleeAttack",
        "missileAttack",
        "meleeDamage",
        "missileDamage",
    ] {
        sheet[key] = json!(start(&sheet, key))
    }
    sheet["weapons"] = json!(weapons);
    sheet["armor"] = json!(if armor != 0 { goods.as_str() } else { "" });
    sheet["equipment"] = json!(equipment);
    sheet["treasure"] = json!(treasure);
    Ok(sheet)
}
pub fn prepare(sheet: &mut Value, d: &Value, level: i64) -> Result<()> {
    sheet["dccBuildLevel"] = json!(level);
    if level == 0 {
        return Ok(());
    }
    ensure!(
        d["classes"]
            .as_object()
            .is_some_and(|c| c.values().all(|v| v["startingGold"].is_object()
                && (level == 1 || v["startingGold"].get("levelTwoBonus").is_some()))),
        "Install starting gold rules for level {level} to build this character."
    );
    sheet["xp"] = d["xp"][0].clone();
    let c = &d["creation"]["levelOneStart"];
    for (key, flag, sep) in [
        ("treasure", "replaceStartingPurse", " + "),
        ("equipment", "omitRandomEquipment", "\n"),
    ] {
        if c[flag] == true {
            sheet[key] = json!(
                text(&sheet[key])
                    .split_once(sep)
                    .map(|(_, s)| s)
                    .unwrap_or_default()
            )
        }
    }
    Ok(())
}
