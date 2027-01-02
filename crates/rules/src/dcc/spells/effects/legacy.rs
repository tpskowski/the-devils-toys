//! Before the action schema, installed sheets used a numeric compatibility
//! table. Keep it separate from modern, entirely data-driven spell effects.
use super::*;
impl Actions<'_> {
    fn d(&mut self, label: &str, sides: i64) -> Result<i64> {
        self.roll(label, 1, sides, 0)
    }
    fn chance(&mut self, percent: i64) -> Result<bool> {
        Ok(self.d(&format!("Chance {percent}%"), 100)? <= percent)
    }
    fn message(&mut self, s: &str) {
        self.lines.push(s.to_string())
    }
    fn save(&mut self, name: &str, dc: i64, bonus: i64) -> Result<(i64, bool)> {
        let face = self.d(name, 20)?;
        Ok((face, self.save_line(face, bonus, dc)?))
    }
    pub(super) fn legacy(&mut self, input: &Effect, title: &str) -> Result<()> {
        let (score, rank, other, target) =
            (input.score, input.rank, input.option != 0, input.target);
        let entry = |op: &mut Self, name, sides| -> Result<i64> {
            let value = op.d(name, sides)?;
            op.entry(input.text, value);
            Ok(value)
        };
        match score {
            4 | 70 | 86 => {
                self.d(title, 3)?;
            }
            7 | 12 | 16 | 36 | 67 | 69 | 79 | 95 => {
                self.d(title, 4)?;
            }
            25 => {
                self.d(title, 14)?;
            }
            71 => {
                self.d(title, 6)?;
            }
            11 => {
                let rifts = self.get("rifts") + 1;
                self.put("rifts", rifts);
                if self.chance(rifts.min(100))? {
                    entry(self, "Visitor’s intent", 3)?;
                } else {
                    self.message("Nothing crosses the rift.")
                }
            }
            14 => {
                if !self
                    .save("Fortitude", 5 + rank, self.get("fortitudeSave"))?
                    .1
                {
                    self.lines.push(format!("Sleep for {rank} day(s)."))
                }
            }
            17 => {
                if self.chance(rank)? {
                    entry(self, "Visitor", 7)?;
                } else {
                    self.message("No visitor.")
                }
            }
            18 => {
                self.d("Rounds until arrival", 4)?;
                self.d("Rounds the swarm persists", 10)?;
            }
            19 if other => {
                self.roll("Damage", 1, 6, rank)?;
            }
            19 => {
                let lost = self.chance(50)?;
                self.put("spellLost", i64::from(lost));
                if !lost {
                    self.message("No spell lost.")
                } else {
                    let name = if self.d("Affected caster", 4)? <= 3 {
                        "The wizard"
                    } else {
                        "The closest other caster"
                    };
                    self.lines.push(format!("{name} loses an equal-level spell for the day, or takes damage if none is available."))
                }
            }
            20 => {
                let pass = self.chance(50)?;
                self.message(if pass {
                    "Torch goes out."
                } else {
                    "Torch stays lit."
                })
            }
            23 => {
                self.roll("Damage to caster or willing substitute", 1, 4, rank)?;
            }
            24 => {
                if entry(self, "Distortion", 6)? >= 4 {
                    self.d("Rounds", 4)?;
                }
            }
            26 | 28 | 31 | 37 | 81 => {
                entry(self, "Manifestation", if score == 31 { 4 } else { 6 })?;
            }
            29 => {
                let pass = self.save("Morale", 11, target)?.1;
                self.message(if pass { "Holds ground." } else { "Flees." })
            }
            30 => {
                let (face, pass) = self.save("Will", 13, self.get("willSave"))?;
                if !pass {
                    self.d("Rounds of hallucinations", 3)?;
                } else if face == 20 {
                    self.put("dispelled", 1);
                    self.message("Hallucinations dispelled. Future checks use d24.")
                }
            }
            32 => {
                let value = if let Some(v) = integer(&input.state["condition"]) {
                    v
                } else {
                    self.d("Casting condition", 10)?
                };
                self.put("condition", value);
                self.entry(input.text, value)
            }
            38 => {
                let sides = match self.d("Patron’s choice", 6)? {
                    1 | 2 => 16,
                    3 | 4 => 20,
                    5 => 24,
                    _ => 30,
                };
                self.put("actionDie", sides);
                self.lines.push(format!("Cast with d{sides}."))
            }
            64 => {
                let chance = 10 * self.d("Chance in tens of percent", 6)?;
                if self.chance(chance)? {
                    let gain = self.chance(50)?;
                    self.d(if gain { "Luck gained" } else { "Luck lost" }, 3)?;
                } else {
                    self.message("Luck unchanged.")
                }
            }
            68 => {
                self.roll("Images and temporary Personality loss", 1, 4, 1)?;
                self.roll("Rounds until dispelled", 1, 6, 1)?;
            }
            73 => {
                let value = self.d("Spell check modifier magnitude", 5)?;
                self.put("adjustment", if other { -value } else { value });
                self.message("Reverse the sign on the next casting.")
            }
            74 => {
                self.roll("Vegetative creature damage", rank, 14, 0)?;
            }
            75 => {
                self.roll("Rounds until automatic release", 1, 4, rank)?;
            }
            77 => {
                if !self.save("Will", 10, target)?.1 {
                    self.d("Rounds entranced", 3)?;
                }
            }
            80 => {
                self.roll("Duplicates", 1, 7, 1)?;
                let pass = self.chance(rank)?;
                self.message(if pass {
                    "Original caster is replaced."
                } else {
                    "Original caster remains."
                })
            }
            84 => {
                let burst = if let Some(v) = integer(&input.state["burst"]) {
                    v
                } else {
                    self.d("Spell’s burst type", 6)?
                };
                self.put("burst", burst);
                let kind = if burst >= 5 {
                    self.d("Burst this casting", 4)?
                } else {
                    burst
                };
                self.entry(input.text, kind);
                if kind < 4 {
                    self.d("Damage", if kind == 3 { 4 } else { 6 })?;
                }
            }
            87 => {
                let pass = self.chance(rank)?;
                self.message(if pass {
                    "Caster does not return."
                } else {
                    "Caster returns."
                })
            }
            88 => {
                if !self
                    .save(
                        if other { "Fortitude" } else { "Reflex" },
                        10 + self.get("intelligenceModifier"),
                        target,
                    )?
                    .1
                {
                    if other {
                        self.d("Damage", 3)?;
                    } else {
                        self.message("Falls prone.")
                    }
                }
            }
            89 => {
                self.roll("Rounds out of phase", 1, 6, rank)?;
            }
            90 => {
                let i = entry(self, "Weather", 7)? - 1;
                let (name, sides) = [
                    ("Years", 12),
                    ("Years", 3),
                    ("Weeks", 20),
                    ("Hours", 100),
                    ("Weeks", 7),
                    ("Days", 20),
                    ("Years", 100),
                ]
                .get(i as usize)
                .context("Invalid weather roll.")?;
                self.d(name, *sides)?;
            }
            91 => {
                self.roll("Hit points healed", rank, 6, 0)?;
            }
            92 if other => {
                self.d("Damage", 4)?;
            }
            92 => {
                self.roll("Attack", 1, 20, 2)?;
            }
            93 => {
                for i in 1..=2 {
                    self.draw_line(&format!("Choice {i}"), input.expression)?;
                }
            }
            97 => {
                let damage = self.roll("Damage to nearest other creature", rank, 6, 0)?;
                self.lines.push(format!(
                    "Add +1 to the check for every 2 HP actually lost (up to +{}).",
                    damage / 2
                ))
            }
            _ => {}
        }
        Ok(())
    }
}
