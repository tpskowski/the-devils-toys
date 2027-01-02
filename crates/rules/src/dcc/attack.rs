//! Resolve equipment before asking for randomness. Follow-ups are immutable
//! snapshots of the particular hand, bonuses and action table.
use super::*;
mod gear;
mod result;
pub use result::{can_miss, label, maneuver, table_entry};
fn number(v: &Value) -> i64 {
    integer(v).unwrap_or_default()
}
fn stat(v: &Value) -> i64 {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new("^[+-]?[0-9]+").unwrap());
    if let Some(n) = integer(v) {
        return n;
    }
    RE.find(text(v).trim_start())
        .and_then(|m| m.as_str().parse::<i64>().ok())
        .filter(|n| n.unsigned_abs() <= 9_007_199_254_740_991)
        .unwrap_or_default()
}
fn includes(listing: &Value, key: &str) -> bool {
    list(listing).iter().any(|v| v == key)
}
fn allows_description(combat: &Value, declaration: &Value) -> bool {
    let described = truthy(&declaration["description"]);
    let name = &declaration["name"];
    let Some(dialog) = combat["maneuver"].get("dialog") else {
        return !list(&combat["mightyDeeds"]).is_empty() && (name != "Custom" || described);
    };
    // A Custom-only dialog has an empty standard table. It still has a choice.
    let Some(choice) = list(&dialog["choices"])
        .iter()
        .find(|c| c["value"] == *name)
    else {
        return false;
    };
    match choice.get("input") {
        None => !described,
        Some(input) => input["required"] != true || described,
    }
}
pub fn deed<'a>(s: &'a Value, rules: &'a Value) -> &'a str {
    static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\+?[0-9]*d[0-9]+").unwrap());
    let explicit = text(&s["deedDie"]).trim();
    if !explicit.is_empty() {
        return explicit.strip_prefix('+').unwrap_or(explicit);
    }
    let a = integer(&s["level"])
        .filter(|n| *n > 0)
        .and_then(|n| rules["classes"][text(&s["class"])]["rows"].get((n - 1) as usize))
        .and_then(|v| v["attack"].as_str())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| text(&s["attack"]).trim());
    if RE.is_match(a) {
        a.strip_prefix('+').unwrap_or(a)
    } else {
        ""
    }
}
fn pair<'a>(s: &Value, combat: &'a Value) -> Option<&'a Value> {
    let bands = list(&combat["twoWeaponFighting"]["bands"]);
    combat["pairedAttacks"].get(text(&s["class"])).or_else(|| {
        bands
            .iter()
            .rev()
            .find(|r| number(&s["agility"]) >= number(&r["minAgility"]))
            .or_else(|| bands.first())
    })
}
pub fn valid_die(expr: &str) -> bool {
    inventory::DIE.is_match(expr)
}
pub struct Attack<'a> {
    sheet: &'a Value,
    rules: &'a Value,
    combat: &'a Value,
    request: &'a Value,
    gear: [Value; 2],
    pub deed: &'a str,
    pub reuse: bool,
    pub limited: Option<&'a str>,
    can_backstab: bool,
    pair: Option<&'a Value>,
    option: Option<&'a Value>,
}
pub const MISSING_WEAPON: &str = "Save this weapon on the character sheet before attacking.";
pub const INVALID: &str = "Check the attack die, damage dice and modifiers.";
impl<'a> Attack<'a> {
    pub fn prepare(
        sheet: &'a Value,
        rules: &'a Value,
        stock: &Value,
        request: &'a Value,
    ) -> Result<Self> {
        let combat = &rules["combat"];
        let off = &request["offhand"];
        let dice = list(&combat["dice"]);
        ensure!(dice.contains(&request["sides"]), "{INVALID}");
        let pair = pair(sheet, combat);
        if off.is_object() {
            ensure!(
                pair.is_some()
                    && request["mode"] == "melee"
                    && request["backstab"] != true
                    && dice.contains(&off["sides"]),
                "Choose a valid paired melee attack."
            )
        }
        let (gear, extra) = gear::resolve(sheet, rules, stock, request, pair)?;
        let limited = extra
            .filter(|r| r["oncePerRound"] == true)
            .map(|r| text(&r["name"]));
        let class = text(&sheet["class"]);
        let can_backstab = includes(&combat["backstabClasses"], class);
        ensure!(
            request["backstab"] != true || can_backstab,
            "This character cannot backstab."
        );
        let deed = deed(sheet, rules);
        ensure!(
            deed.is_empty() || valid_die(deed),
            "Check the attack bonus die on the sheet."
        );
        let reuse = !deed.is_empty() && includes(&combat["reuseDeedClasses"], class);
        let declaration = &request["mightyDeed"];
        let options = list(&combat["mightyDeeds"]);
        let option = options.iter().find(|v| v["name"] == declaration["name"]);
        if declaration.is_object() {
            ensure!(
                reuse
                    && combat["maneuver"].is_object()
                    && (declaration["name"] == "Custom" || option.is_some())
                    && allows_description(combat, declaration),
                "Choose an available maneuver and follow its description requirements."
            );
        }
        Ok(Self {
            sheet,
            rules,
            combat,
            request,
            gear,
            deed,
            reuse,
            limited,
            can_backstab,
            pair,
            option,
        })
    }
    pub fn hands(&self) -> impl Iterator<Item = &'a Value> {
        std::iter::once(self.request).chain(self.request.get("offhand"))
    }
    pub fn records(
        &self,
        name: &str,
        id: i64,
        faces: &[i64],
        bonus: i64,
        reused: bool,
        round: Option<i64>,
    ) -> Result<Vec<Value>> {
        ensure!(self.hands().count() == faces.len(), "Missing attack roll.");
        let info = result::Rolls {
            name,
            id,
            faces,
            bonus,
            reused,
            round,
        };
        Ok(self
            .hands()
            .enumerate()
            .map(|(i, hand)| self.record(&info, i, hand))
            .collect())
    }
}
pub(super) fn evaluate(sheet: &Value, rules: &Value, input: &Value, d: &Value) -> Result<Value> {
    let p = Attack::prepare(sheet, rules, &d["stock"], input)?;
    let faces = list(&d["faces"]).iter().map(number).collect::<Vec<_>>();
    let records = p.records(
        text(&d["name"]),
        number(&d["id"]),
        &faces,
        number(&d["bonus"]),
        d["reused"] == true,
        integer(&d["round"]),
    )?;
    Ok(json!({"records":records,"deed":p.deed,"reuse":p.reuse,"limited":p.limited}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn declarations_follow_the_selected_input_and_preserve_legacy_rules() {
        let legacy = json!({"mightyDeeds":[{"name":"Trip"}]});
        let custom = json!({"name":"Custom"});
        let described = json!({"name":"Custom","description":"Distract"});
        assert!(!allows_description(&legacy, &custom));
        assert!(allows_description(&legacy, &described));
        let mut combat = json!({"mightyDeeds":[],"maneuver":{"dialog":{"choices":[{"value":""},{"value":"Custom"}]}}});
        assert!(allows_description(&combat, &custom));
        assert!(!allows_description(&combat, &described));
        assert!(!allows_description(&combat, &json!({"name":"Trip"})));
        let input = &mut combat["maneuver"]["dialog"]["choices"][1];
        input["input"] = json!({"required":true});
        assert!(!allows_description(&combat, &custom));
        assert!(allows_description(&combat, &described));
        combat["maneuver"]["dialog"]["choices"][1]["input"]["required"] = json!(false);
        assert!(allows_description(&combat, &custom));
        assert!(allows_description(&combat, &described));
    }

    #[test]
    fn fumble_uses_the_effective_die_or_the_zero_armor_entry() {
        let rules = json!({"combat":{"dice":[20],"baseDie":20,"fumbleFace":1,"fumbleTable":"missteps"},
            "creation":{"fumbleDice":{"0":"1d8","1":"1d10"}}});
        let action =
            json!({"weapon":"Blade","damage":"1d6","sides":20,"mode":"melee","adjustment":0});
        for (saved, die) in [
            (Value::Null, "1d8"),
            (json!(""), "1d8"),
            (json!("1d4"), "1d4"),
        ] {
            let mut sheet = json!({"weapons":"Blade"});
            if !saved.is_null() {
                sheet["fumbleDie"] = saved
            }
            let result = evaluate(
                &sheet,
                &rules,
                &action,
                &json!({"faces":[1],"id":1,"name":"Test"}),
            )
            .unwrap();
            assert_eq!(
                result["records"][0]["record"]["actions"]["fumble"]["expression"],
                die
            );
        }
    }
}
