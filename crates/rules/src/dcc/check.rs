//! Check preparation is deterministic. A declared rule may alter the die,
//! the target and the effect of a natural one independently.
use super::*;

pub fn thief(key: &str) -> bool {
    matches!(
        key,
        "sneakSilently"
            | "hideInShadows"
            | "pickPocket"
            | "climbSheerSurfaces"
            | "pickLock"
            | "findTrap"
            | "disableTrap"
            | "forgeDocument"
            | "disguiseSelf"
            | "readLanguages"
            | "handlePoison"
    )
}
pub fn skills(sheet: &Value, rules: &Value) -> bool {
    let cls = text(&sheet["class"]);
    if let Some(config) = rules["play"].get("checks") {
        list(&config["skillClasses"]).iter().any(|v| v == cls)
    } else {
        list(&rules["classes"][cls]["rows"])
            .iter()
            .any(|v| truthy(&v["luckDie"]))
    }
}
pub fn two_handed(sheet: &Value, rules: &Value, stock: &Value) -> bool {
    let legacy;
    let rows = if inventory::valid(&sheet["dccInventory"]) {
        &sheet["dccInventory"]
    } else if rules["inventory"].is_object() {
        legacy = inventory::read(sheet, stock, rules);
        &legacy
    } else {
        return false;
    };
    let mut weapons = list(rows)
        .iter()
        .filter(|v| v["kind"] == "weapon")
        .peekable();
    weapons.peek().is_some() && weapons.all(|v| v["twoHanded"] == true)
}
pub fn label(key: &str) -> String {
    let mut chars = key.chars();
    let mut out = chars
        .next()
        .map(|c| c.to_ascii_uppercase().to_string())
        .unwrap_or_default();
    for c in chars {
        if c.is_ascii_uppercase() {
            out.push(' ')
        }
        out.push(c.to_ascii_lowercase())
    }
    if key != "initiative" && !key.ends_with("Save") && !thief(key) {
        out.push_str(" check")
    }
    out
}
pub fn formula(expr: &str, bonus: i64) -> String {
    if bonus == 0 {
        expr.to_owned()
    } else {
        format!("{expr}{bonus:+}")
    }
}
pub fn prepare(sheet: &Value, rules: &Value, b: &Value) -> Option<Value> {
    static DIE: LazyLock<Regex> = LazyLock::new(|| Regex::new("(?i)d([0-9]+)").unwrap());
    let key = text(&b["key"]);
    let dice = &rules["play"]["checks"];
    let base = integer(&dice["base"]).unwrap_or(20);
    let thief = thief(key);
    let option = integer(&b["actionSides"]).unwrap_or(base);
    let rule = if thief {
        let rule = rules["creation"]["thiefChecks"].get(key)?;
        if !skills(sheet, rules) {
            return None;
        }
        if option != base {
            let valid = if dice.is_object() {
                list(&dice["skillDice"]).iter().any(|v| v == option)
            } else {
                matches!(option, 14 | 16)
            };
            if !valid
                || !DIE
                    .captures_iter(text(&sheet["actionDice"]))
                    .any(|m| m[1].parse::<i64>().ok() == Some(option))
            {
                return None;
            }
        }
        rule
    } else {
        &Value::Null
    };
    let training = b["training"].as_str().unwrap_or("Trained");
    let skill = matches!(
        key,
        "strength" | "stamina" | "agility" | "personality" | "intelligence"
    );
    let luck = key == "luck";
    let value = if key == "initiative"
        && (sheet["initiative"].is_null()
            || sheet["initiative"]
                .as_str()
                .is_some_and(|v| v.trim().is_empty()))
    {
        let per_level =
            rules["classes"][text(&sheet["class"])]["promotion"]["initiativePerLevel"] == true;
        modifier(sheet, "agility", rules)?
            + if per_level {
                integer(&sheet["level"])?
            } else {
                0
            }
    } else if skill {
        modifier(sheet, key, rules)?
    } else {
        integer(&sheet[key])?
    };
    let sides = if thief {
        option
    } else if key == "initiative" && b["twoHanded"] == true {
        integer(&dice["twoHanded"]).unwrap_or(16)
    } else if skill && training != "Trained" {
        integer(&dice["untrained"]).unwrap_or(10)
    } else {
        base
    };
    let die = format!("1d{sides}");
    let armor = if (skill || thief) && b["applyArmor"].as_bool().unwrap_or(rule["armor"] == true) {
        integer(&sheet["dccArmorPenalty"]).unwrap_or(0)
    } else {
        0
    };
    let bonus = if luck {
        0
    } else {
        value
            + armor
            + integer(&b["adjustment"]).unwrap_or(0)
            + if skill && training == "Partial" {
                integer(&dice["partialBonus"]).unwrap_or(2)
            } else {
                0
            }
    };
    let name = if skill {
        format!("{} ({})", label(key), training.to_lowercase())
    } else {
        label(key)
    };
    let mut result = json!({"armor":armor,"value":value,"sides":sides,"die":die,"label":name,"formula":formula(&die,bonus),"bonus":bonus});
    if thief {
        result["rule"] = rule.clone()
    }
    if luck {
        result["target"] = json!(value)
    } else if key != "initiative"
        && let Some(target) = rule.get("fixedDc").or_else(|| b.get("dc"))
    {
        result["target"] = target.clone()
    }
    Some(result)
}
pub fn thief_result(r: &Value) -> String {
    let total = r["total"].as_i64().unwrap_or(0);
    let dc = integer(&r["dc"]);
    let mut result = dc.map_or_else(|| total.to_string(), |n| format!("{total} vs DC {n}"));
    if truthy(&r["trigger"]) {
        return format!("{result} · {}", text(&r["trigger"]));
    }
    if let Some(n) = dc {
        if total >= n {
            result.push_str(" · Success")
        } else {
            result.push_str(" · Failure");
            if truthy(&r["failure"]) {
                result.push_str(" · ");
                result.push_str(text(&r["failure"]))
            }
        }
    }
    result
}
pub fn result(check: &Value, face: i64, luck: bool) -> String {
    let total = face + check["bonus"].as_i64().unwrap_or(0);
    let rule = &check["rule"];
    if rule.is_object() {
        return thief_result(
            &json!({"total":total,"dc":check["target"],"trigger":if face==1{&rule["naturalOne"]}else{&Value::Null},"failure":rule["failure"]}),
        );
    }
    let Some(n) = integer(&check["target"]) else {
        return total.to_string();
    };
    let pass = if luck { total <= n } else { total >= n };
    format!(
        "{total} vs {} {n} · {}",
        if luck { "Luck" } else { "DC" },
        if pass { "Success" } else { "Failure" }
    )
}
