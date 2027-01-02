//! Evaluate declared results after the throw. The caller supplies only the authorized sheet.
use super::*;

fn numeric(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str()?.trim().parse().ok())
}
fn matches(rule: &Value, roll: &Value, sheet: &Value) -> bool {
    let expected = if let Some(key) = rule["equalsField"].as_str() {
        let Some(value) = numeric(&sheet[key]) else {
            return false;
        };
        Some(value)
    } else {
        numeric(&rule["equals"])
    };
    let test = |v: &Value| {
        numeric(v).is_some_and(|n| {
            expected.is_none_or(|x| x == n)
                && numeric(&rule["min"]).is_none_or(|x| x <= n)
                && numeric(&rule["max"]).is_none_or(|x| x >= n)
        })
    };
    if rule["source"] == "natural" {
        roll["keptRolls"]
            .as_array()
            .is_some_and(|faces| faces.iter().any(test))
    } else {
        roll.get("separateValues").is_none() && test(&roll["total"])
    }
}
fn best<'a>(rules: impl Iterator<Item = &'a Value>, roll: &Value, sheet: &Value) -> Option<Value> {
    let mut winner = None;
    let mut priority = i64::MIN;
    for rule in rules {
        let rank = rule["priority"].as_i64().unwrap_or_default();
        if rank <= priority || !matches(rule, roll, sheet) {
            continue;
        }
        let mut outcome = json!({"tier":rule["id"],"label":rule["label"]});
        for key in ["style", "passed"] {
            if let Some(v) = rule.get(key) {
                outcome[key] = v.clone()
            }
        }
        winner = Some(outcome);
        priority = rank;
    }
    winner
}
pub fn resolve_result(
    roll: &Value,
    dice: &Value,
    mode: &str,
    sheet: &Value,
    crew: bool,
) -> Option<Value> {
    let expr = parse(roll["expression"].as_str()?).ok()?;
    let check = &dice["skillCheck"];
    let preset = if matches!(mode, "free" | "sheet" | "skill")
        && expr.selector.is_none()
        && !expr.tens
        && check["dice"] == format!("{}d{}", expr.count, expr.sides)
    {
        if let Some(rules) = check["results"].as_array() {
            best(rules.iter(), roll, sheet).map(|mut result| {
                result["difficulty"] = check["defaultDifficulty"].clone();
                if result.get("passed").is_none() {
                    result["passed"] =
                        json!(roll["total"].as_i64() >= check["defaultDifficulty"].as_i64());
                }
                result
            })
        } else {
            tiered_check(roll, check)
        }
    } else {
        None
    };
    let applicable = dice["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|rule| {
            rule["sides"] == expr.sides
                && (rule.get("count").is_none() || rule["count"] == expr.count)
                && rule["modes"]
                    .as_array()
                    .is_some_and(|m| m.iter().any(|v| v == mode))
        });
    if let Some(mut result) = best(applicable, roll, sheet) {
        if let Some(base) = preset {
            for key in ["passed", "difficulty"] {
                if result.get(key).is_none() {
                    result[key] = base[key].clone();
                }
            }
        }
        return Some(result);
    }
    if preset.is_none()
        && crew
        && dice.get("results").is_none()
        && matches!(mode, "sheet" | "free" | "separate")
        && expr.sides == 6
        && expr.modifier == 0
        && (mode == "separate" || expr.count == 1)
        && roll["droppedRolls"].as_array().is_none_or(Vec::is_empty)
        && let Some(target) =
            numeric(&sheet["number"]).filter(|x| x.fract() == 0. && (2.0..=5.0).contains(x))
        && roll["keptRolls"]
            .as_array()?
            .iter()
            .any(|v| numeric(v) == Some(target))
    {
        return Some(
            json!({"tier":"match","style":"crit","passed":true,"label":format!("Matched {target} — Cut to the Feeling! Ask the GM a question for an honest answer. You may change your action, then succeed.")}),
        );
    }
    preset
}

#[test]
fn kept_faces_and_preset_priority() {
    let dice = json!({"skillCheck":{"dice":"1d20","defaultDifficulty":15,"results":[{"source":"total","id":"fallback","label":"Total"}]},"results":[{"source":"natural","sides":20,"modes":["skill"],"id":"match","equalsField":"power","priority":2,"label":"Match"},{"source":"total","sides":20,"modes":["skill"],"id":"default","label":"Default"}]});
    let roll = json!({"expression":"1d20+5","keptRolls":[10],"total":15});
    let result = resolve_result(&roll, &dice, "skill", &json!({"power":"10"}), false).unwrap();
    assert_eq!(result["tier"], "match");
    assert_eq!(result["passed"], true);
    assert_eq!(
        resolve_result(&roll, &dice, "skill", &Value::Null, false).unwrap()["tier"],
        "default"
    );
    assert_eq!(
        resolve_result(&roll, &dice, "free", &Value::Null, false).unwrap()["tier"],
        "fallback"
    );
}

#[test]
fn saves_and_separate_rolls_use_unmodified_faces() -> Result<()> {
    let rules = json!({"save":{"sides":20,"success":"equal-or-under"},"results":[
        {"id":"total","label":"Total","source":"total","sides":20,"modes":["separate"],"priority":3},
        {"id":"match","label":"Match","source":"natural","sides":20,"equalsField":"target","modes":["save","separate"],"style":"success"}
    ]});
    let sheet = json!({"target":10});
    let save = save_with_sheet(&json!(10), &json!(5), "normal", &rules, &sheet)?;
    assert_eq!(save["label"], "Match");
    assert_eq!(save["passed"], false);
    let roll = json!({"expression":"2d20+2","keptRolls":[10,5],"separateValues":[12,7],"total":17});
    assert_eq!(
        resolve_result(&roll, &rules, "separate", &sheet, false).unwrap()["tier"],
        "match"
    );
    assert!(resolve_result(&roll, &rules, "separate", &Value::Null, false).is_none());
    Ok(())
}
