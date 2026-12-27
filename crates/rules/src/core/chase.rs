use super::*;
pub fn action(roll: &Value) -> Value {
    if difficulty::jackpot(roll) {
        return json!("win");
    }
    json!(match difficulty::value(roll) {
        27.. => 3,
        9.. => 2,
        3.. => 1,
        1.. => 0,
        _ => -1,
    })
}
pub fn speed(speed: i64, filled: i64, change: i64, erase: bool) -> Value {
    let next = speed.saturating_add(change);
    let filled = if erase && next < 0 {
        filled.saturating_add(next).max(0)
    } else {
        filled
    };
    json!({"speed":next.clamp(0,6),"filled":filled})
}
pub fn starting(speeds: &[i64], modifier: i64) -> i64 {
    let average = if speeds.is_empty() {
        0
    } else {
        speeds.iter().sum::<i64>() / (speeds.len() as i64)
    };
    (average + modifier).max(0)
}
pub fn special(key: &str) -> Value {
    let (label, cost, target, attribute, skill) = match key {
        "bump" => ("Bump", 1, "any", "", ""),
        "fiery-rain" => ("Fiery Rain", 1, "all", "", ""),
        "obstacle" => ("Obstacle", 1, "driver", "nerves", "cool"),
        "rush-hour" => ("Rush Hour", 1, "driver", "focus", "streetwise"),
        "faster" => ("Faster!", 2, "all", "", ""),
        "jay-walker" => ("Jay-Walker", 2, "driver", "nerves", "dexterity"),
        "scramble" => ("Scramble", 2, "crew", "nerves", "endure"),
        "malfunction" => ("Sudden Malfunction", 2, "repair", "nerves", "fix"),
        "explosive-weapons" => ("Explosive Weapons", 3, "driver", "", ""),
        "sixty-seconds" => ("Gone in 60 Seconds", 3, "all", "", ""),
        _ => return Value::Null,
    };
    let mut data = json!({"label":label,"cost":cost,"target":target});
    if !attribute.is_empty() {
        data["attribute"] = json!(attribute);
        data["skill"] = json!(skill)
    }
    data
}
pub fn change(scene: &mut Value, amount: i64) {
    let next = speed(
        n(&scene["speed"]),
        n(&scene["filled"]),
        amount,
        scene["eraseAtZero"] == true,
    );
    scene["speed"] = next["speed"].clone();
    scene["filled"] = next["filled"].clone();
}
pub fn lose(scene: &mut Value, note: &str) {
    scene["result"] = json!("lost");
    scene["note"] = json!(note)
}
pub fn fill(scene: &mut Value, amount: i64) {
    let before = n(&scene["filled"]);
    let next = n(&scene["need"]).min(before + amount);
    let crossed = list(&scene["hotBoxes"])
        .iter()
        .filter(|v| n(v) > before && n(v) <= next)
        .count() as i64;
    scene["adrenaline"] = json!(n(&scene["adrenaline"]) + crossed);
    scene["filled"] = json!(next);
    if scene["filled"] == scene["need"] {
        scene["result"] = json!("won");
        scene["note"] = json!("The Heroes filled their Need.")
    }
}
