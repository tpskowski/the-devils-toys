//! Rule evaluation is deterministic. Live services inject bounded random
//! indexes, fixtures inject draws, and physical throws supply face indexes.
pub mod matching;
mod standard;
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
pub use standard::{Expression, parse};

const COUNT: &str = "Roll between 1 and 20 dice.";
const DROP: &str = "A drop must leave at least one die.";

pub fn custom(
    system: &str,
    die: &Value,
    count: i64,
    mut draw: impl FnMut(i64) -> Result<i64>,
) -> Result<Value> {
    ensure!((1..=20).contains(&count), "{COUNT}");
    let values = die["values"]
        .as_array()
        .filter(|v| (2..=64).contains(&v.len()))
        .context("Invalid custom die.")?;
    let definition = format!("{system}:{}", die["id"].as_str().context("Missing die ID")?);
    let mut dice = vec![];
    let mut rolls = vec![];
    for group in 0..count {
        let face = draw(values.len() as i64)?;
        let value = values
            .get(face as usize)
            .and_then(Value::as_i64)
            .filter(|v| (-999..=999).contains(v))
            .context("Invalid custom die face.")?;
        rolls.push(value);
        dice.push(json!({"definition":definition,"shape":die["shape"].as_i64().unwrap_or(6),"face":face,"value":value,
            "kept":true,"group":group,"labels":values,"custom":die}))
    }
    let expression = format!(
        "{count} × {}",
        die["name"].as_str().context("Missing die name")?
    );
    Ok(
        json!({"expression":expression,"rolls":rolls,"keptRolls":rolls,"droppedRolls":[],"modifier":0,
        "total":rolls.iter().sum::<i64>(),"detail":format!("{rolls:?}"),"dice":dice}),
    )
}
pub fn free(roll: &mut Value, mode: &str) -> Result<()> {
    let rolls = numbers(&roll["rolls"])?;
    let modifier = roll["modifier"].as_i64().unwrap_or(0);
    if mode == "separate" {
        roll["separateValues"] = json!(
            rolls
                .iter()
                .map(|v| v.saturating_add(modifier))
                .collect::<Vec<_>>()
        );
        if modifier != 0 {
            roll["detail"] = json!(format!(
                "{} on each die",
                roll["detail"].as_str().unwrap_or_default()
            ));
        }
        return Ok(());
    }
    ensure!(!mode.starts_with('d') || rolls.len() >= 2, "{DROP}");
    let (selected, kept, dropped) = standard::partition(&rolls, mode, 1);
    roll["total"] = json!(
        kept.iter()
            .try_fold(modifier, |n, v| n.checked_add(*v))
            .context("Invalid roll total")?
    );
    roll["detail"] = json!(format!("kept {kept:?} · dropped {dropped:?}"));
    roll["keptRolls"] = json!(kept);
    roll["droppedRolls"] = json!(dropped);
    for die in roll["dice"].as_array_mut().context("Missing dice")? {
        let group = die["group"].as_u64().context("Missing die group")? as usize;
        die["kept"] = json!(selected.get(group).copied().unwrap_or(false))
    }
    Ok(())
}
fn numbers(v: &Value) -> Result<Vec<i64>> {
    Ok(serde_json::from_value(v.clone())?)
}
/// Apply limits before asking the physics service for a throw. An explicit
/// check must use the preset, while an unrelated free roll stays independent.
pub fn prepare_check(input: &str, check: &Value, difficulty: Option<&Value>) -> Result<String> {
    if check.get("tiers").is_none() && check.get("results").is_none() {
        return Ok(input.into());
    };
    let parsed = parse(input).ok().filter(|p| {
        p.selector.is_none() && !p.tens && check["dice"] == format!("{}d{}", p.count, p.sides)
    });
    if let Some(difficulty) = difficulty {
        ensure!(
            parsed.is_some() && *difficulty == check["defaultDifficulty"],
            "Use the system's dice and fixed thresholds for this check."
        );
    }
    let (Some(expr), Some(limits)) = (
        parsed,
        check
            .get("modifierLimits")
            .or_else(|| check["tiers"].get("modifierLimits")),
    ) else {
        return Ok(input.into());
    };
    let min = limits["min"].as_i64().context("Missing minimum modifier")?;
    let max = limits["max"].as_i64().context("Missing maximum modifier")?;
    ensure!(
        min <= max,
        "The minimum modifier cannot exceed the maximum."
    );
    let modifier = expr.modifier.clamp(min, max);
    let dice = check["dice"].as_str().context("Missing dice")?;
    Ok(if modifier == 0 {
        dice.into()
    } else {
        format!("{dice}{modifier:+}")
    })
}

mod results;
pub use results::resolve_result;
pub fn tiered_check(roll: &Value, check: &Value) -> Option<Value> {
    let tiers = check.get("tiers")?;
    let expr = roll["expression"].as_str()?.split(['+', '-']).next()?;
    if roll.get("separateValues").is_some() || check["dice"] != expr {
        return None;
    }
    let total = roll["total"].as_i64()?;
    let difficulty = check["defaultDifficulty"].as_i64()?;
    let tier = if total < difficulty {
        "miss"
    } else if total < tiers["strongHitAt"].as_i64()? {
        "weakHit"
    } else {
        "strongHit"
    };
    Some(
        json!({"tier":tier,"passed":total>=difficulty,"label":tiers[tier],"difficulty":difficulty}),
    )
}

pub fn check(total: f64, difficulty: &Value) -> Result<Value> {
    let d = difficulty
        .as_i64()
        .filter(|d| (1..=30).contains(d))
        .context("Check difficulties must be between 1 and 30.")?;
    let passed = total >= d as f64;
    Ok(json!({"passed":passed,"label":if passed{"Success"}else{"Failure"},"difficulty":d}))
}
pub fn save(face: &Value, target: &Value, position: &str, rules: &Value) -> Result<Value> {
    save_with_sheet(face, target, position, rules, &Value::Null)
}
pub fn save_with_sheet(
    face: &Value,
    target: &Value,
    position: &str,
    rules: &Value,
    sheet: &Value,
) -> Result<Value> {
    let save = &rules["save"];
    let sides = save["sides"]
        .as_i64()
        .context("This system does not define saving throws.")?;
    let difficulty = target
        .as_i64()
        .filter(|d| (1..=sides).contains(d))
        .with_context(|| format!("Save targets must be between 1 and {sides}."))?;
    let n = face
        .as_i64()
        .filter(|d| (1..=sides).contains(d))
        .context("Invalid save roll.")?;
    let automatic = &save["automaticSuccess"] == face;
    let failure = &save["automaticFailure"] == face;
    let passed = automatic
        || !failure
            && if save["success"] == "equal-or-under" {
                n <= difficulty
            } else {
                n >= difficulty
            };
    if let Some(mut result) = resolve_result(
        &json!({"expression":format!("1d{sides}"),"total":face,"keptRolls":[face]}),
        rules,
        "save",
        sheet,
        false,
    ) {
        if result.get("passed").is_none() {
            result["passed"] = json!(passed)
        }
        result["position"] = json!(position);
        result["target"] = target.clone();
        return Ok(result);
    }
    let labels = if (automatic || failure) && save["automaticLabels"].is_object() {
        &save["automaticLabels"]
    } else {
        save["outcomes"]
            .get(position)
            .filter(|v| !v.is_null())
            .unwrap_or(&save["outcomes"]["normal"])
    };
    let key = if passed { "success" } else { "failure" };
    Ok(json!({"passed":passed,"label":labels[key],"target":difficulty,"position":position}))
}
pub fn opposed(first: &Value, second: &Value, mode: &str, best: &str) -> &'static str {
    let open = mode == "open";
    if first["passed"] != true {
        return if open && second["passed"] != true {
            "reroll"
        } else {
            "second"
        };
    }
    if second["passed"] != true {
        return "first";
    }
    let (a, b) = (first["total"].as_f64(), second["total"].as_f64());
    if a == b {
        return if open { "reroll" } else { "first" };
    }
    if (a < b) == (best == "lower") {
        "first"
    } else {
        "second"
    }
}
pub fn command(body: &str) -> Option<&str> {
    let trimmed = body.trim();
    let (cmd, rest) = trimmed.split_once(char::is_whitespace)?;
    if !cmd.eq_ignore_ascii_case("/r") && !cmd.eq_ignore_ascii_case("/roll") {
        return None;
    }
    let expr = rest.trim_start();
    (!expr.is_empty() && !expr.contains(['\r', '\n', '\u{2028}', '\u{2029}'])).then_some(expr)
}
fn next(values: &Value, i: &mut usize, side: i64, faces: bool) -> Result<i64> {
    let mut take = || {
        let v = &values[*i];
        *i += 1;
        v
    };
    if !faces {
        let unit = take()
            .as_f64()
            .filter(|v| (0.0..1.).contains(v))
            .context("Invalid test draw")?;
        return Ok((unit * side as f64).floor() as i64);
    }
    if side == 100 {
        let mut digit = || {
            take()
                .as_i64()
                .filter(|n| (0..10).contains(n))
                .context("Invalid percentile face")
        };
        let value = digit()? * 10 + digit()?;
        return Ok(if value == 0 { 99 } else { value - 1 });
    }
    take()
        .as_i64()
        .filter(|n| (0..side).contains(n))
        .context("Invalid face")
}
pub fn evaluate(op: &str, args: &Value) -> Result<Value> {
    let s = |i: usize| args[i].as_str().context("Expected text");
    let mut i = 0;
    Ok(match op {
        "dice.roll" | "dice.faces" => {
            parse(s(0)?)?.roll(|n| next(&args[1], &mut i, n, op == "dice.faces"))?
        }
        "dice.prepare" => parse(s(0)?)?.roll(|_| Ok(0))?,
        "dice.count" => json!(parse(s(0)?)?.draws()),
        "dice.custom" | "dice.customFaces" | "dice.customTemplate" => {
            custom(s(0)?, &args[1], args[2].as_i64().context(COUNT)?, |n| {
                if op == "dice.customTemplate" {
                    Ok(0)
                } else {
                    next(&args[3], &mut i, n, op == "dice.customFaces")
                }
            })?
        }
        "dice.free" => {
            let mut v = args[0].clone();
            free(&mut v, s(1)?)?;
            v
        }
        "dice.match" => matching::evaluate(&numbers(&args[0])?),
        "dice.keep" => json!(matching::keep(&numbers(&args[0])?, &args[1])),
        "dice.moves" => matching::moves(&numbers(&args[0])?, &args[1], &args[2], args[3] == true),
        "dice.resolve" => matching::resolve(&args[0], &numbers(&args[1])?, &args[2], &args[3]),
        "dice.check" => check(args[0].as_f64().context("Invalid total")?, &args[1])?,
        "dice.save" => save(&args[0], &args[1], s(2)?, &args[3])?,
        "dice.opposed" => json!(opposed(&args[0], &args[1], s(2)?, s(3)?)),
        "dice.command" => json!(command(s(0)?)),
        "dice.advance" => {
            let face = args[0].as_i64().context("Invalid face")?;
            let before = args[1].as_i64().context("Invalid rating")?;
            let max = args[2].as_i64().context("Invalid cap")?;
            let after = if face > before {
                before.saturating_add(1).min(max)
            } else {
                before
            };
            json!({"after":after,"earned":after==max && after>before})
        }
        _ => bail!("Unknown dice rule"),
    })
}

pub use crate::book::damage_expression;

pub fn save_pool(success: &str, net: i64) -> String {
    if net == 0 {
        return "1d20".into();
    }
    let low = (success == "equal-or-under") == (net > 0);
    format!(
        "{}d20{}1",
        1 + net.unsigned_abs(),
        if low { "kl" } else { "kh" }
    )
}
pub fn eligible(side: &Value, automatic_failure: &Value) -> bool {
    side["characterId"].is_number()
        && side["use"].is_null()
        && side["passed"] != true
        && side["total"] != *automatic_failure
        && side["pushResult"].is_null()
}

#[cfg(test)]
mod tier_tests {
    use super::*;
    #[test]
    fn limits_and_tiers_only_apply_to_the_fixed_sum() -> Result<()> {
        let check = json!({"dice":"2d6","defaultDifficulty":7,"tiers":{"miss":"No","weakHit":"Yes, but","strongHit":"Yes","strongHitAt":10,"modifierLimits":{"min":-2,"max":3}}});
        assert_eq!(prepare_check(" 2D6 +99", &check, None)?, "2d6+3");
        assert_eq!(prepare_check("2d6-5", &check, Some(&json!(7)))?, "2d6-2");
        assert!(prepare_check("2d6", &check, Some(&json!(9))).is_err());
        for expr in ["2d6kh1", "1d6", "3d6+4"] {
            assert!(prepare_check(expr, &check, Some(&json!(7))).is_err());
            assert_eq!(prepare_check(expr, &check, None)?, expr);
            assert!(tiered_check(&json!({"expression":expr,"total":10}), &check).is_none());
        }
        for (total, tier) in [
            (6, "miss"),
            (7, "weakHit"),
            (9, "weakHit"),
            (10, "strongHit"),
        ] {
            let roll = json!({"expression":"2d6-2","total":total});
            let outcome = tiered_check(&roll, &check).unwrap();
            assert_eq!(outcome["tier"], tier);
            assert_eq!(outcome["passed"], total >= 7);
        }
        Ok(())
    }
}
