use super::*;
use crate::dcc::spells::{books, entries, key};
fn ordinal(rank: usize) -> &'static str {
    ["1st", "2nd", "3rd", "4th", "5th"]
        .get(rank.wrapping_sub(1))
        .copied()
        .unwrap_or("undefined")
}
struct Book {
    names: Vec<String>,
    sources: Vec<String>,
    entries: Vec<Value>,
    unresolved: bool,
    divine: bool,
    picker: bool,
}
impl Book {
    fn new(existing: &Value, divine: bool, picker: bool) -> Self {
        let entries = list(existing).to_vec();
        let names = entries
            .iter()
            .map(|v| {
                if v.is_string() {
                    string(v)
                } else {
                    string(&v["title"])
                }
            })
            .collect::<Vec<_>>();
        let sources = entries
            .iter()
            .zip(&names)
            .map(|(v, n)| v["spellSource"].as_str().unwrap_or(n).to_owned())
            .collect();
        Self {
            entries,
            names,
            sources,
            divine,
            picker,
            unresolved: false,
        }
    }
    fn has(&self, name: &str) -> bool {
        self.names.iter().any(|n| equal(n, name))
    }
    fn credit(&self, bond: &str, invoke: &str, free: bool) -> i64 {
        if free {
            i64::from(self.has(bond)) + i64::from(self.has(invoke))
        } else {
            i64::from(!self.divine && self.has(bond) && self.has(invoke))
        }
    }
    fn add(&mut self, edit: &mut Edit, dice: &mut Dice, title: &str, rank: usize) -> Result<()> {
        static PATRON: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"(?i)^patron spell(?:\s*\(level [0-9]+\))?$").unwrap());
        if self.sources.iter().any(|name| equal(name, title)) {
            return Ok(());
        }
        let c = edit.creation;
        let rules = edit.input.rules;
        let tables = rules["play"].get("spells").unwrap_or(edit.input.legacy);
        let reverse = tables["reverseForms"][title].as_str();
        let mut learned = title.to_string();
        if self.picker {
            let form = edit.input.choices["learnedForms"][title]
                .as_str()
                .map(str::trim);
            let dependent = text(&c["dependentSpell"]);
            if title == dependent || title == format!("{dependent} (level {rank})") {
                learned = if let Some(m) = &mut dice.manual {
                    let names = list(&tables["patrons"])
                        .iter()
                        .filter_map(|p| {
                            p["spells"][rank - 1]
                                .as_str()
                                .filter(|s| !s.is_empty())
                                .map(str::to_owned)
                        })
                        .collect::<Vec<_>>();
                    m.pick(&format!("Patron grant (level {rank})"), &names, true)?
                } else {
                    form.unwrap_or_default().to_owned()
                };
                ensure!(
                    !PATRON.is_match(&learned),
                    "Choose a specific patron spell."
                );
                if learned.is_empty() {
                    self.unresolved = true;
                    learned = title.to_owned()
                }
            } else if let Some(other) = reverse {
                learned = if let Some(m) = &mut dice.manual {
                    m.pick(
                        &format!("Learned form of {title}"),
                        &[title.to_owned(), other.to_owned()],
                        false,
                    )?
                } else {
                    form.unwrap_or(title).to_owned()
                };
                ensure!(
                    learned == title || learned == other,
                    "Choose a listed form of {title}."
                );
            }
            ensure!(
                !self.has(&learned),
                "The character already knows {learned}."
            );
        }
        let mut note = string(&c["spellNotes"]["divine"]);
        if !self.divine {
            let sides = n(&c["mercurial"]["sides"]);
            let key = if self.picker {
                format!("mercurial:{rank}:{title}")
            } else {
                String::new()
            };
            let roll = dice.number(&format!("Mercurial magic: {title}"), &key, sides)?;
            let adjustment = n(&c["mercurial"]["luckMultiplier"])
                .checked_mul(edit.ability("luck")?)
                .context("Invalid mercurial modifier.")?;
            let total = roll
                .checked_add(adjustment)
                .context("Invalid mercurial total.")?;
            let mut result = json!({"name":learned,"source":title,"roll":roll,"adjustment":adjustment,"total":total});
            note = text(&c["spellNotes"]["arcane"]).replacen(
                "1st-level",
                &format!("{}-level", ordinal(rank)),
                1,
            ) + &format!(" {total}");
            if integer(&tables["extraThreshold"]).is_some_and(|t| total >= t) {
                let mut extra = Extra {
                    tables,
                    rank,
                    title,
                    adjustment,
                    sides,
                    values: vec![],
                };
                extra.follow(dice, total, "")?;
                let summary = extra
                    .values
                    .iter()
                    .map(|v| v["total"].to_string())
                    .collect::<Vec<_>>()
                    .join(", ");
                note.push_str(&format!(". Mercurial effects: {summary}."));
                result["extra"] = Value::Array(extra.values);
            }
            edit.mercurial.push(result);
        }
        if reverse == Some(&learned) {
            note.push_str(&format!(". Learned in reverse ({title})."))
        }
        let mut entry = json!({"title":learned,"text":note});
        if learned != title {
            entry["spellSource"] = json!(title)
        }
        self.entries.push(entry);
        self.sources.push(title.to_owned());
        self.names.push(learned);
        Ok(())
    }
}
struct Extra<'a> {
    tables: &'a Value,
    rank: usize,
    title: &'a str,
    adjustment: i64,
    sides: i64,
    values: Vec<Value>,
}
impl Extra<'_> {
    fn follow(&mut self, dice: &mut Dice, parent: i64, path: &str) -> Result<()> {
        let t = self.tables;
        let (count, sides) = if parent >= n(&t["extraHigh"]) {
            (n(&t["extraDice"][0]), n(&t["extraDice"][1]))
        } else {
            (1, self.sides)
        };
        let children = n(&t["extraRolls"]);
        ensure!(
            (1..=20).contains(&count) && (1..=2).contains(&children),
            "Invalid mercurial rules."
        );
        for child in 1..=children {
            let branch = format!("{path}{child}");
            let key = format!("mercurial-extra:{}:{}:{branch}", self.rank, self.title);
            let mut values = vec![];
            let mut total = self.adjustment;
            for i in 0..count {
                let label = format!("Mercurial extra: {} {branch} d{sides}.{i}", self.title);
                let v = dice.number(&label, &key, sides)?;
                total = total.checked_add(v).context("Invalid mercurial total.")?;
                values.push(v)
            }
            if total >= n(&t["extraThreshold"]) && branch.len() < 6 {
                self.follow(dice, total, &branch)?
            } else {
                self.values.push(json!({"dice":values,"total":total}))
            }
        }
        Ok(())
    }
}
impl Edit<'_> {
    pub(super) fn casting(&mut self, dice: &mut Dice) -> Result<()> {
        let (r, s, b) = (self.input.rules, self.input.sheet, self.input.choices);
        let (c, row, p, prior, level, next) = (
            self.creation,
            self.row,
            self.promotion,
            self.prior,
            self.level,
            self.next,
        );
        let stat = text(&p["castingAbility"]);
        let limits = integer(&s[stat])
            .filter(|v| *v >= 3)
            .and_then(|v| r["magic"].get((v - 3) as usize))
            .with_context(|| format!("Enter a {stat} score from 3 to 18 to use Table 1-1."))?;
        let divine = row["divineSpells"].is_array();
        let limit = n(&limits["maximum"]);
        let max = limit
            .min(if divine {
                list(&row["divineSpells"])
                    .iter()
                    .filter(|v| truthy(v))
                    .count() as i64
            } else {
                n(&row["maxSpellLevel"])
            })
            .max(0) as usize;
        let capacity = |row: &Value| {
            if limit == 0 {
                0
            } else {
                (n(&row["spellCapacity"]) + n(&limits["extra"])).max(1)
            }
        };
        self.bonus("casterLevel", next, level as i64, |_| Ok(0))?;
        let caster = integer(&self.patch["casterLevel"]).unwrap_or(next);
        self.bonus(
            if divine {
                "spellCheck"
            } else {
                "baseSpellCheck"
            },
            next,
            level as i64,
            |v| Ok(v.ability(stat)? + v.birth("spellCheck")? + caster - next),
        )?;
        self.patch["maxSpellLevel"] = json!(max);
        let starting;
        let mut gains = vec![];
        if divine {
            let slots = |row: &Value| {
                list(&row["divineSpells"])
                    .iter()
                    .enumerate()
                    .map(|(i, v)| if i < limit as usize { n(v) } else { 0 })
                    .collect::<Vec<_>>()
            };
            let mut after = slots(row);
            let before = slots(prior);
            let display = |values: &[i64]| {
                values
                    .iter()
                    .map(i64::to_string)
                    .collect::<Vec<_>>()
                    .join(" / ")
            };
            starting = after.first().copied().unwrap_or_default();
            if level != 0 {
                gains = after
                    .iter()
                    .enumerate()
                    .map(|(i, n)| (n - before.get(i).copied().unwrap_or(0)).max(0))
                    .collect()
            }
            if level != 0 && !blank(&s["divineSpells"]) {
                let saved = string(&s["divineSpells"])
                    .split('/')
                    .map(|v| integer(&json!(v)))
                    .collect::<Option<Vec<_>>>();
                if let Some(old) = saved.filter(|v| v.len() == after.len()) {
                    for (i, value) in after.iter_mut().enumerate().take(limit as usize) {
                        *value = (old[i] + *value - before.get(i).copied().unwrap_or(0)).max(0)
                    }
                    self.patch["divineSpells"] = json!(display(&after))
                } else {
                    self.keep("divineSpells", &display(&after))
                }
            } else {
                self.patch["divineSpells"] = json!(display(&after))
            }
            let faith = &r["deities"][self.alignment];
            if level == 0 {
                ensure!(
                    truthy(&b["deity"]) && list(&faith["names"]).contains(&b["deity"]),
                    "Choose a deity matching your alignment."
                );
                self.patch["deity"] = b["deity"].clone();
                self.patch["weaponTraining"] = faith["weapons"].clone();
                if blank(&s["disapprovalRange"]) {
                    self.patch["disapprovalRange"] = json!("1")
                }
            }
            self.notes.push(format!(
                "{} {}",
                text(&c["notes"]["divine"]),
                text(&faith["weapons"])
            ))
        } else {
            starting = capacity(row);
            self.bonus(
                "spellCapacity",
                starting,
                if level == 0 { 0 } else { capacity(prior) },
                |_| Ok(0),
            )?;
            if limit == 0 {
                self.patch["spellCapacity"] = json!(0)
            }
        }
        let picker = arcane(self.class);
        let existing = &s["spells"];
        if !existing.is_null() && !existing.is_array() {
            ensure!(
                level != 0 && !picker && !gains.iter().any(|v| *v > 0),
                "Review the handwritten spell list in the pencil editor before advancing."
            );
            return Ok(());
        }
        let mut book = Book::new(existing, divine, picker);
        let (bond, invoke) = (text(&c["pairedSpells"][0]), text(&c["pairedSpells"][1]));
        let free = p["freePatronPair"] == true;
        if level == 0 && free {
            book.add(self, dice, bond, 1)?;
            book.add(self, dice, invoke, 1)?
        }
        let available = integer(&self.patch["spellCapacity"]).unwrap_or(starting);
        if picker {
            let selection = wizard::Selection {
                level,
                capacity: if limit != 0 { available } else { 0 },
                maximum: max,
                modifier: caster + self.ability("intelligence")?,
                free_pair: free,
            };
            let sources = book.sources.clone();
            let mut plan = selection.select(self.input, &sources, dice, |title, rank, dice| {
                book.add(self, dice, title, rank)
            })?;
            if book.unresolved {
                plan["unresolvedPatron"] = json!(true)
            }
            self.wizard = Some(plan)
        } else if level == 0 {
            let occupied = |book: &Book| book.names.len() as i64 - book.credit(bond, invoke, free);
            if divine && b["divineGrants"].is_array() {
                ensure!(
                    list(&b["divineGrants"]).len() as i64 <= (starting - occupied(&book)).max(0),
                    "The deity’s grants exceed available first-level capacity."
                );
                for (i, name) in list(&b["divineGrants"]).iter().enumerate() {
                    book.add(self, dice, text(name), i)?
                }
            } else {
                let group = if divine {
                    &r["clericSpells"]
                } else {
                    &r["arcaneSpells"][0]
                };
                while occupied(&book) < starting {
                    let pool = strings(group)
                        .into_iter()
                        .filter(|v| !book.has(v) && (*v != c["dependentSpell"] || book.has(bond)))
                        .collect::<Vec<_>>();
                    if pool.is_empty() {
                        break;
                    }
                    let chosen = dice.choose(
                        &format!("Starting spell {}", occupied(&book) + 1),
                        &pool,
                        "",
                    )?;
                    let count = book.names.len();
                    book.add(self, dice, &chosen, 1)?;
                    if !divine && (chosen == bond || chosen == invoke) {
                        book.add(self, dice, bond, 1)?;
                        book.add(self, dice, invoke, 1)?
                    }
                    if count == book.names.len() {
                        break;
                    }
                }
            }
        }
        if level == 0 && p["luckySpell"] == true && truthy(&b["luckySpell"]) {
            ensure!(
                book.has(text(&b["luckySpell"])),
                "Choose a lucky spell from the reviewed spell list."
            );
            self.patch["luckyFirstLevelSpell"] = b["luckySpell"].clone();
            self.patch["fixedLuck"] = json!(self.ability("luck")?)
        }
        if divine && level != 0 {
            self.grants(dice, &mut book, &gains)?
        }
        if !divine && level != 0 {
            self.study = list(&r["arcaneSpells"])
                .iter()
                .take(max)
                .map(|group| {
                    strings(group)
                        .into_iter()
                        .filter(|v| !book.has(v) && (*v != c["dependentSpell"] || book.has(bond)))
                        .collect()
                })
                .collect();
            self.notes.push(format!(
                "Open spell capacity: {}.",
                (available - book.names.len() as i64 + book.credit(bond, invoke, free)).max(0)
            ))
        }
        if book.entries.len() != list(existing).len() {
            self.patch["spells"] = Value::Array(book.entries)
        }
        self.spells = book.names;
        Ok(())
    }
    fn grants(&mut self, dice: &mut Dice, book: &mut Book, gains: &[i64]) -> Result<()> {
        let r = self.input.rules;
        let markdown = self.input.markdown;
        let tradition = books(r, markdown);
        let mut catalog = vec![];
        for i in 0..gains.len() {
            catalog.push(if i == 0 {
                strings(&r["clericSpells"])
            } else {
                entries(markdown, text(&tradition["divine"]), Some(i + 1))
                    .iter()
                    .map(|v| string(&v["name"]))
                    .collect()
            })
        }
        let supplied = self.input.choices.get("divineGrantsByLevel");
        let mut used = book.names.iter().map(|v| key(v)).collect::<HashSet<_>>();
        if let Some(picks) = supplied {
            ensure!(
                !list(picks)
                    .iter()
                    .skip(gains.len())
                    .any(|v| !list(v).is_empty()),
                "Invalid spell level."
            )
        }
        for (i, &count) in gains.iter().enumerate() {
            let mut pool = catalog[i]
                .iter()
                .filter(|name| !used.contains(&key(name)))
                .cloned()
                .collect::<Vec<_>>();
            let picks = supplied.map_or(&[][..], |v| list(&v[i]));
            let rank = i + 1;
            if supplied.is_some() {
                ensure!(
                    picks.len() as i64 == count,
                    "Choose {count} level {rank} spells."
                )
            }
            let mut rolled = vec![];
            for j in 0..count {
                let name = if supplied.is_some() {
                    string(&picks[j as usize])
                } else {
                    if pool.is_empty() {
                        break;
                    }
                    let choice = dice.choose(&format!("Rank {rank} spell {}", j + 1), &pool, "")?;
                    pool.remove(
                        pool.iter()
                            .position(|s| s == &choice)
                            .context("Invalid spell choice.")?,
                    )
                };
                let id = key(&name);
                ensure!(
                    used.insert(id.clone()),
                    "Choose a spell the caster does not already know."
                );
                ensure!(
                    catalog[i].iter().any(|n| key(n) == id)
                        || !catalog.iter().flatten().any(|n| key(n) == id),
                    "{name} belongs to a different spell level."
                );
                book.names.push(name.clone());
                book.entries.push(
                    json!({"title":name,"text":format!("{}-level divine spell",ordinal(rank))}),
                );
                rolled.push(name);
            }
            self.divine.push(rolled);
        }
        Ok(())
    }
}
