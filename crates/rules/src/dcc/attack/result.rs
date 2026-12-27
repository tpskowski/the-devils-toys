use super::*;

pub fn can_miss(attack: &Value, detail: &str, body: &str) -> bool {
    static AC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^AC -?[0-9]+$").unwrap());
    if !attack["actions"]["damage"].is_object() || attack["followUp"].is_object() {
        return false;
    }
    let undecided = match attack.get("outcome") {
        None => !["Critical hit", "Hit", "Fumble", "Miss"]
            .iter()
            .any(|v| body.ends_with(&format!(" · {v}"))),
        Some(v) => v == "" || v == "Critical threat",
    };
    undecided
        && attack.get("targetAc").map_or_else(
            || !detail.is_empty() && !detail.split(" · ").any(|v| AC.is_match(v)),
            Value::is_null,
        )
}
pub fn table_entry<'a>(combat: &'a Value, name: &str, n: i64) -> Option<&'a Value> {
    list(&combat["tables"][name]).iter().find(|row| {
        integer(&row["min"]).is_none_or(|min| n >= min)
            && integer(&row["max"]).is_none_or(|max| n <= max)
    })
}
pub fn label(line: &str, alternatives: &Value) -> String {
    static RE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)([0-9]+(?:d[0-9]+)?)/[0-9]+d[0-9]+").unwrap());
    let alternate = text(&alternatives[weapon_type(line)]);
    RE.replace(line, |caps: &regex::Captures<'_>| {
        if alternate.is_empty() {
            caps[1].to_owned()
        } else {
            format!("{}, backstab {alternate}", &caps[1])
        }
    })
    .into_owned()
}
pub fn maneuver(rules: &Value, declaration: &Value, option: &Value, total: i64) -> Value {
    let effects = list(&option["effects"]);
    let tier = (total - number(&rules["minimum"])).min(effects.len() as i64 - 1);
    let mut obj =
        json!({"name":declaration["name"],"minimum":rules["minimum"],"label":rules["label"]});
    if let Some(desc) = declaration.get("description") {
        obj["description"] = desc.clone()
    }
    if let Ok(tier) = usize::try_from(tier) {
        obj["effect"] = effects[tier].clone();
        let start = number(&option["contextStart"][tier]) as usize;
        if start < tier {
            obj["context"] = json!(effects[start..tier])
        }
    }
    obj
}
struct Augur {
    weapon: i64,
    critical: i64,
    fumble: i64,
}
fn augur(s: &Value, weapon: &str, rules: &Value) -> Augur {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s*[×x]\s*[0-9]+$").unwrap());
    let normalize = |s: &str| s.trim().to_lowercase().replace('’', "'");
    let sign = normalize(text(&s["luckyRoll"]).split(':').next().unwrap_or_default());
    let effect = rules["combat"]["augurEffects"]
        .as_object()
        .and_then(|m| m.iter().find(|(k, _)| normalize(k) == sign))
        .map(|(_, v)| text(v))
        .unwrap_or_default();
    let birth = integer(&s["birthAugurModifier"])
        .or_else(|| ability(&s["startingLuck"], rules))
        .unwrap_or(0);
    let trained = training(text(&s["trainedWeapon"])).to_lowercase();
    let equipped = training(&RE.replace(weapon, "")).to_lowercase();
    Augur {
        weapon: if effect == "startingWeapon" && !trained.is_empty() && equipped == trained {
            birth
        } else {
            0
        },
        critical: if effect == "critical" { birth } else { 0 },
        fumble: if effect == "fumble" { -birth } else { 0 },
    }
}
pub(super) struct Rolls<'a> {
    pub name: &'a str,
    pub id: i64,
    pub faces: &'a [i64],
    pub bonus: i64,
    pub reused: bool,
    pub round: Option<i64>,
}
struct Hit<'a> {
    face: i64,
    sides: i64,
    total: i64,
    ac: Option<i64>,
    combat: &'a Value,
}
impl Hit<'_> {
    fn hit(&self) -> &'static str {
        if self.ac.is_some() { "Hit" } else { "" }
    }
    fn crit(&self) -> &'static str {
        if self.ac.is_some() {
            "Critical hit"
        } else {
            "Critical threat"
        }
    }
    fn missed(&self) -> bool {
        self.ac.is_some_and(|n| self.total < n)
    }
    fn outcome(&self, threat: &str, backstab: bool) -> &'static str {
        static RANGE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^([0-9]+)\s*[-–]\s*([0-9]+)$").unwrap());
        let base = number(&self.combat["baseDie"]);
        if self.face == self.combat["fumbleFace"] {
            return "Fumble";
        }
        if self.sides >= base && self.face == self.sides {
            return "Critical hit";
        }
        if self.missed() {
            return "Miss";
        }
        let low = RANGE
            .captures(threat.trim())
            .and_then(|c| {
                let n = c[1].parse::<i64>().ok()?;
                (n >= 2 && n <= base && c[2].parse::<i64>().ok() == Some(base)).then_some(n)
            })
            .unwrap_or(base);
        if (backstab && self.combat["backstabCritical"] == true)
            || self.face >= low.max(2) + (self.sides - base).max(0)
        {
            self.crit()
        } else {
            self.hit()
        }
    }
    fn paired(&self, rule: &Value, primary: bool, other: i64, agility: i64) -> &'static str {
        let fumble = number(&self.combat["fumbleFace"]);
        if let Some(critical) = rule.get("critical") {
            if self.face == fumble {
                return "Fumble";
            }
            if primary && critical == "normal" {
                return self.outcome("", false);
            }
            if self.missed() {
                return "Miss";
            }
            if primary && critical == "maximum" && self.face == self.sides {
                return self.crit();
            }
            return self.hit();
        }
        if self.face == fumble {
            return if primary && other == fumble {
                "Fumble"
            } else {
                "Miss"
            };
        }
        let cutoff = number(&rule["agilityCutoff"]);
        if agility < cutoff && self.face == rule["criticalFace"] {
            return "Critical hit";
        }
        if agility >= cutoff && primary {
            return self.outcome("", false);
        }
        if self.missed() { "Miss" } else { self.hit() }
    }
}
impl Attack<'_> {
    pub(super) fn record(&self, info: &Rolls, i: usize, hand: &Value) -> Value {
        let (s, c, b) = (self.sheet, self.combat, self.request);
        let gear = &self.gear[i];
        let (weapon, sides) = (text(&hand["weapon"]), number(&hand["sides"]));
        let (mode, adjustment, ac) = (
            text(&b["mode"]),
            number(&b["adjustment"]),
            integer(&b["ac"]),
        );
        let (backstab, reused, face) = (b["backstab"] == true, info.reused || i > 0, info.faces[i]);
        let kind = weapon_type(weapon);
        let luck = modifier(s, "luck", self.rules).unwrap_or(0);
        let lucky = if kind == weapon_type(text(&s["luckyWeapon"])) {
            stat(&s["fixedLuck"])
        } else {
            0
        };
        let augur = augur(s, weapon, self.rules);
        let bonus = stat(&s[format!("{mode}Attack")])
            + number(&gear["attack"])
            + lucky
            + augur.weapon
            + if backstab { stat(&s["backstab"]) } else { 0 };
        let total = face + info.bonus + bonus + adjustment;
        let hit = Hit {
            face,
            sides,
            total,
            ac,
            combat: c,
        };
        let paired = info.faces.len() > 1;
        let outcome = if let Some(p) = self.pair.filter(|_| paired) {
            hit.paired(p, i == 0, info.faces[1 - i], stat(&s["agility"]))
        } else {
            hit.outcome(text(&s["criticalThreatRange"]), backstab)
        };
        let label = format!(
            "{} · {}",
            info.name,
            label(
                weapon,
                if self.can_backstab {
                    &c["backstabWeapons"]
                } else {
                    &Value::Null
                }
            )
        );
        let mut actions = json!({});
        if outcome != "Fumble" && outcome != "Miss" {
            let close = mode == "missile"
                && b["closeRange"] == true
                && gear["closeStrength"]
                    .as_bool()
                    .unwrap_or_else(|| includes(&c["closeStrengthWeapons"], &kind));
            let strength = if close {
                modifier(s, "strength", self.rules).unwrap_or(0)
            } else {
                0
            };
            let alt = if gear.is_object() {
                &gear["backstab"]
            } else {
                &c["backstabWeapons"][&kind]
            };
            let expr = if backstab && truthy(alt) {
                alt
            } else {
                &hand["damage"]
            };
            actions["damage"] = json!({"expression":expr,"modifier":stat(&s[format!("{mode}Damage")])+number(&gear["extraDamage"])+strength+info.bonus+augur.weapon});
        }
        let base = &self.rules["creation"]["baseCombat"];
        let saved = |key: &str, fallback: &Value| {
            let value = if truthy(&s[key]) { &s[key] } else { fallback };
            value
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| value.to_string())
        };
        if outcome.starts_with("Critical") {
            actions["critical"] = json!({"expression":saved("criticalDie",&base["criticalDie"]),"modifier":luck+augur.critical,"table":saved("criticalTable",&base["criticalTable"])})
        } else if outcome == "Fumble" {
            actions["fumble"] = json!({"expression":saved("fumbleDie",&self.rules["creation"]["fumbleDice"]["0"]),"modifier":-luck+augur.fumble,"table":c["fumbleTable"]})
        }
        let mut record = json!({"label":label,"targetAc":ac,"outcome":outcome,"actions":actions});
        if let Some(d) = b.get("mightyDeed") {
            record["mightyDeed"] = maneuver(
                &c["maneuver"],
                d,
                self.option.unwrap_or(&Value::Null),
                info.bonus,
            )
        }
        let mut detail = vec![format!("1d{sides} [{face}]")];
        if paired {
            detail.push(if i == 0 { "Primary hand" } else { "Off hand" }.into())
        }
        detail.push(format!("{mode} {bonus:+}"));
        if !self.deed.is_empty() {
            let title = c["maneuver"]["label"]
                .as_str()
                .unwrap_or("bonus")
                .to_lowercase();
            detail.push(format!(
                "{}{title} {} → {}",
                if reused { "same-round " } else { "" },
                self.deed,
                info.bonus
            ));
            record["deed"] =
                json!({"label":title,"character":info.id,"total":info.bonus,"reused":reused})
        }
        if let Some(n) = info.round {
            detail.push(format!(
                "round {n}{}",
                if reused { " (reused)" } else { "" }
            ))
        }
        if adjustment != 0 {
            detail.push(format!("modifier {adjustment:+}"))
        }
        if let Some(ac) = ac {
            detail.push(format!("AC {ac}"))
        }
        let mut body = format!(
            "{label} {} → {total}",
            if backstab { "backstab" } else { "attack" }
        );
        if !outcome.is_empty() {
            body.push_str(" · ");
            body.push_str(outcome)
        }
        json!({"body":body,"detail":detail.join(" · "),"record":record})
    }
}
