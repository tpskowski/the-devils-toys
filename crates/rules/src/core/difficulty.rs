//! A set of six or more is a jackpot. Smaller sets convert at three
//! lower-value successes to one of the next level. Calculate remaining
//! successes before applying help from another Hero.
use super::*;
const VALUES: [i64; 4] = [1, 3, 9, 27];
const LEVELS: [&str; 4] = ["Basic", "Critical", "Extreme", "Impossible"];
fn spec(difficulty: &str) -> (usize, i64) {
    match difficulty {
        "double-basic" => (0, 2),
        "critical" => (1, 1),
        "double-critical" => (1, 2),
        "extreme" => (2, 1),
        "double-extreme" => (2, 2),
        "impossible" => (3, 1),
        _ => (0, 1),
    }
}
pub fn value(roll: &Value) -> i64 {
    list(&roll["successes"])
        .iter()
        .map(|v| match n(&v["count"]) {
            2 => 1,
            3 => 3,
            4 => 9,
            5 => 27,
            _ => 0,
        })
        .sum()
}
pub fn jackpot(roll: &Value) -> bool {
    list(&roll["successes"]).iter().any(|v| n(&v["count"]) >= 6)
}
pub fn requirement(kind: &str) -> i64 {
    VALUES[spec(kind).0]
}
pub fn cost(kind: &str) -> i64 {
    requirement(kind) * spec(kind).1
}
pub fn sets(kind: &str) -> Value {
    let (l, r) = spec(kind);
    json!({"dice":l+2,"sets":r})
}
fn label_count(i: usize, count: i64) -> String {
    let title = LEVELS[i];
    if count > 1 {
        format!("{count} {title}")
    } else {
        title.to_string()
    }
}
pub fn label(kind: &str) -> String {
    let (i, r) = spec(kind);
    label_count(i, r)
}
pub fn labels(mut value: i64) -> Vec<String> {
    let mut out = vec![];
    for i in (0..VALUES.len()).rev() {
        let count = value / VALUES[i];
        if count > 0 {
            out.push(label_count(i, count))
        }
        value %= VALUES[i];
    }
    out
}
fn progress(met: i64, required: i64) -> String {
    if met == required {
        "Difficulty met".into()
    } else if met == 0 {
        "Difficulty unmet".into()
    } else {
        format!("Partial ({met} of {required})")
    }
}
pub fn assess(roll: &Value, kind: &str) -> Value {
    let (level, required) = spec(kind);
    let jackpot = jackpot(roll);
    let mut left = value(roll);
    let met = if jackpot {
        required
    } else {
        let met = required.min(left / VALUES[level]);
        left -= met * VALUES[level];
        met
    };
    let label = if jackpot {
        "Jackpot!".into()
    } else {
        progress(met, required)
    };
    json!({"difficulty":kind,"label":label,"met":met,"required":required,"remaining":labels(left),"remainingValue":left,"jackpot":jackpot})
}
pub fn protect(a: &Value, granted: i64) -> Value {
    let mut out = a.clone();
    if granted != 0 && a["jackpot"] != true {
        let required = n(&a["required"]);
        let met = required.min(n(&a["met"]).saturating_add(granted));
        out["met"] = json!(met);
        out["label"] = json!(progress(met, required))
    }
    out
}
pub fn danger(a: &Value) -> Value {
    let unmet = n(&a["required"]) - n(&a["met"]);
    if unmet == 0 {
        return json!({"grit":0,"maxDamageControl":0});
    }
    if a["difficulty"] == "impossible" {
        return json!({"grit":"all-remaining","maxDamageControl":0});
    }
    let grit = unmet * requirement(text(&a["difficulty"]));
    json!({"grit":grit,"maxDamageControl":grit.min(n(&a["remainingValue"]))})
}
pub fn grit(before: i64, points: i64, loss: i64) -> Value {
    let after = 12.min(before.saturating_add(loss));
    let hot = before < 12 && after == 12;
    let adrenaline = if hot {
        6.min(points.saturating_add(2))
    } else {
        points
    };
    json!({"before":before,"after":after,"crossedBadBox":before<8&&after>=8,"crossedHotBox":hot,"adrenalineAfter":adrenaline,"adrenalineGained":adrenaline-points,"rouletteRequired":before==12&&loss>0})
}
#[test]
fn assistance_preserves_remainder() {
    let a = assess(
        &json!({"successes":[{"count":3},{"count":2}]}),
        "double-critical",
    );
    assert_eq!(a["met"], 1);
    assert_eq!(danger(&a), json!({"grit":3,"maxDamageControl":1}));
    let b = protect(&a, 1);
    assert_eq!(b["remainingValue"], 1);
    assert_eq!(danger(&b)["grit"], 0);
    let j = assess(
        &json!({"successes":[{"count":6},{"count":3}]}),
        "impossible",
    );
    assert_eq!(j["jackpot"], true);
    assert_eq!(j["remaining"], json!(["Critical"]));
}
