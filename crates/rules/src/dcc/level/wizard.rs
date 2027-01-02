use super::*;
use crate::dcc::spells::key;
pub(super) struct Selection {
    pub level: usize,
    pub capacity: i64,
    pub maximum: usize,
    pub modifier: i64,
    pub free_pair: bool,
}
impl Selection {
    pub fn select(
        &self,
        input: &Input,
        known: &[String],
        dice: &mut Dice,
        mut learn: impl FnMut(&str, usize, &mut Dice) -> Result<()>,
    ) -> Result<Value> {
        let rules = input.rules;
        let c = &rules["creation"];
        let pair = &c["pairedSpells"];
        let (bond, invoke) = (text(&pair[0]), text(&pair[1]));
        let dependent = text(&c["dependentSpell"]);
        let slot = |s: &str| {
            if key(s) == key(invoke) {
                key(bond)
            } else {
                key(s)
            }
        };
        let mut occupied = known
            .iter()
            .filter(|n| !n.is_empty())
            .map(|n| slot(n))
            .collect::<HashSet<_>>();
        let credit = i64::from(self.free_pair && occupied.contains(&slot(bond)));
        let open = (self.capacity - occupied.len() as i64 + credit).max(0) as usize;
        let mut remaining = open;
        let mut starting = vec![];
        let groups = &rules["arcaneSpells"];
        let mut options = vec![];
        for (i, group) in list(groups).iter().take(self.maximum).enumerate() {
            let available = strings(group)
                .into_iter()
                .map(|v| {
                    if v == dependent && i > 0 {
                        format!("{v} (level {})", i + 1)
                    } else {
                        v
                    }
                })
                .filter(|v| v != invoke && !occupied.contains(&slot(v)))
                .collect::<Vec<_>>();
            options.push(available)
        }
        let mut grant = |occupied: &mut HashSet<String>,
                         name: &str,
                         rank: usize,
                         dice: &mut Dice|
         -> Result<()> {
            learn(name, rank, dice)?;
            if name == bond || name == invoke {
                learn(bond, 1, dice)?;
                learn(invoke, 1, dice)?;
            }
            occupied.insert(slot(name));
            Ok(())
        };
        let checks = list(input.checks);
        let mut candidates = vec![];
        if self.level == 0 {
            let mut drawn = occupied.clone();
            while self.maximum > 0 && starting.len() < remaining {
                let pool = strings(&groups[0])
                    .into_iter()
                    .filter(|name| {
                        !drawn.contains(&slot(name))
                            && (name != dependent || drawn.contains(&slot(bond)))
                    })
                    .map(|name| {
                        if name == invoke {
                            bond.to_owned()
                        } else {
                            name
                        }
                    })
                    .collect::<Vec<_>>();
                if pool.is_empty() {
                    break;
                }
                let result = dice.choose(
                    &format!("Starting spell {}", starting.len() + 1),
                    &pool,
                    "spell-selection",
                )?;
                drawn.insert(slot(&result));
                starting.push(result);
            }
            let chosen = input
                .choices
                .get("wizardStarting")
                .map(strings)
                .unwrap_or_else(|| starting.clone());
            let divisor = integer(&rules["play"]["spells"]["swapDivisor"])
                .unwrap_or(2)
                .max(1) as usize;
            ensure!(
                chosen.len() == starting.len()
                    && chosen.iter().collect::<HashSet<_>>().len() == chosen.len()
                    && chosen
                        .iter()
                        .all(|n| options.first().is_some_and(|v| v.contains(n)))
                    && chosen.iter().filter(|n| !starting.contains(n)).count()
                        <= starting.len() / divisor,
                "Respect the allowed number of replacements and fill each starting spell slot."
            );
            ensure!(
                !chosen.iter().any(|n| n == dependent)
                    || occupied.contains(&slot(bond))
                    || chosen.iter().any(|n| n == bond),
                "{dependent} requires {bond}."
            );
            for name in chosen {
                grant(&mut occupied, &name, 1, dice)?;
                remaining -= 1
            }
        } else {
            let allowed = |occupied: &HashSet<String>, name: &str| {
                !occupied.contains(&slot(name))
                    && (!name.starts_with(dependent) || occupied.contains(&slot(bond)))
            };
            let base = integer(&rules["play"]["spells"]["studyBase"]).unwrap_or(10);
            for check in checks {
                let name = text(&check["name"]);
                let rank = n(&check["rank"]);
                if n(&check["die"]) + n(&check["modifier"]) < base + rank
                    || occupied.contains(&slot(name))
                {
                    continue;
                }
                ensure!(
                    remaining > 0
                        && rank > 0
                        && options
                            .get((rank - 1) as usize)
                            .is_some_and(|v| v.iter().any(|s| s == name))
                        && allowed(&occupied, name),
                    "The saved study results exceed this sheet’s available spells. Review its level and Intelligence."
                );
                grant(&mut occupied, name, rank as usize, dice)?;
                remaining -= 1;
            }
            // A failed attempt stays out of the original shortlist. Draw
            // from the original pool before removing attempted entries.
            for (i, group) in options.iter_mut().enumerate() {
                let mut pool = group
                    .iter()
                    .filter(|n| !n.starts_with(dependent) || occupied.contains(&slot(bond)))
                    .cloned()
                    .collect::<Vec<_>>();
                group.retain(|name| {
                    allowed(&occupied, name)
                        && !checks
                            .iter()
                            .any(|v| v["name"] == *name && v["rank"] == i + 1)
                });
                let mut result = vec![];
                for _ in 0..pool.len().min(open * 3) {
                    let index = (dice.draw)("spell-selection", pool.len() as i64)? - 1;
                    ensure!(
                        (0..pool.len() as i64).contains(&index),
                        "Invalid study draw."
                    );
                    let choice = pool.remove(index as usize);
                    if group.contains(&choice) {
                        result.push(choice)
                    }
                }
                candidates.push(result);
            }
        }
        let wizard = json!({"starting":starting,"remaining":remaining,"options":options,"candidates":candidates,"checks":checks,"modifier":self.modifier});
        Ok(wizard)
    }
}
