use super::*;
use dice::{Roll, Roller};

pub(super) fn animation(
    g: &Game,
    roller: &Roller,
    roll: &Roll,
    label: &str,
    previous: &Value,
) -> Result<Vec<Value>> {
    let Some(mut animation) = roller.animation(g, roll, Some(label))? else {
        return Ok(vec![]);
    };
    // Every die in a matching pool is a d6, so filtering applies to the whole
    // pool. The physics worker includes stationary bodies in collisions but
    // returns frames only for newly thrown dice.
    if animation["physics"].is_object() && previous["id"].is_string() {
        animation["continues"] = previous["id"].clone();
        let held = list(&previous["fixed"]["dice"]);
        if !held.is_empty() {
            let poses = held
                .iter()
                .flat_map(|v| list(&v["pose"]).iter())
                .cloned()
                .collect::<Vec<_>>();
            let mut dice = held.iter().map(|v| v["die"].clone()).collect::<Vec<_>>();
            dice.append(animation["dice"].as_array_mut().context("Missing dice")?);
            animation["dice"] = Value::Array(dice);
            for frame in animation["physics"]["frames"]
                .as_array_mut()
                .context("Missing replay")?
            {
                let mut combined = poses.clone();
                combined.append(frame.as_array_mut().context("Invalid frame")?);
                *frame = Value::Array(combined)
            }
        }
    }
    Ok(vec![animation])
}
pub(super) fn continuation(animation: &Value, result: &Value) -> Option<Value> {
    let physics = &animation["physics"];
    let poses = list(list(&physics["frames"]).last()?);
    let mut dice = vec![];
    for (i, die) in list(&animation["dice"]).iter().enumerate() {
        if list(&result["successes"])
            .iter()
            .any(|v| v["face"] == die["value"])
        {
            dice.push(json!({"die":die,"pose":poses.get(i*7..i*7+7)?}))
        }
    }
    let mut fixed = api::select(physics, &["width", "height", "radius"]);
    fixed["dice"] = Value::Array(dice);
    Some(json!({"id":animation["id"],"fixed":fixed}))
}

fn joined(v: &Value) -> String {
    list(v)
        .iter()
        .map(|d| {
            d.as_str()
                .map(str::to_string)
                .unwrap_or_else(|| d.to_string())
        })
        .collect::<Vec<_>>()
        .join(", ")
}
fn range(value: &Value) -> &'static str {
    match text(value) {
        "melee" => "Melee",
        "close" => "Close",
        "medium" => "Medium",
        "long" => "Long",
        "out-of-range" => "Out of Range",
        _ => "Carefree Bullets",
    }
}
impl Action {
    pub(super) fn detail(&self, b: &Value, v: &Value, jam: &Value, progress: &Value) -> String {
        let h = &b["matchingPool"]["hero"];
        let f = &b["matchingFollowUp"];
        let a = &h["adrenaline"];
        let shot = &h["shot"];
        let e = &self.effects;
        let mut notes = vec![text(&v["detail"]).to_string()];
        if !list(&self.pool["penalties"]).is_empty() {
            notes.push(format!("Conditions: {}", joined(&self.pool["penalties"])))
        }
        if n(&a["dice"]) > 0 {
            notes.push(format!("Spent {} Adrenaline for dice", a["dice"]))
        }
        if a["clearDistracted"] == true {
            notes.push("Spent 2 Adrenaline to clear Distracted".into())
        }
        if let Some(item) = h["sacrifice"]["label"].as_str() {
            notes.push(format!("Sacrificed {item} for +1 die"))
        }
        if jam.is_object() {
            notes.push(format!("Jam check {}", joined(&jam["rolls"])))
        }
        if self
            .gear
            .shots
            .iter()
            .any(|w| w["ammo"]["shots"].is_number())
        {
            notes.push("Used one munition".into())
        }
        if self.gear.full {
            let size = self.gear.shots.len();
            notes.push(format!(
                "Full Auto: +{size} dice · Used {size} {}",
                if size > 1 { "mags" } else { "mag" }
            ))
        }
        if shot["range"].is_string() || shot["carefree"].is_string() {
            let m = self.gear.modifier;
            notes.push(format!(
                "{} ({}{m} dice)",
                range(&shot["range"]),
                if m > 0 { "+" } else { "" }
            ))
        }
        if n(&e["dice"]) > 0 {
            notes.push(format!("Covering Fire +{}", e["dice"]))
        }
        if n(&e["bonus"]) > 0 {
            notes.push("Accurate aim +1 die".into())
        }
        if n(&e["modifier"]) != 0 {
            notes.push(format!("Combat Cover {:+}", n(&e["modifier"])))
        }
        if self.enemy != 0 {
            notes.push(format!("Enemy Feats {}", self.enemy))
        }
        if f.is_null() && n(&self.entry["heroHealing"]["modifier"]) != 0 {
            notes.push("−1 for treating your own Hurt".into())
        }
        if f.is_object() {
            notes[0] = format!("Pool [{}] · Rolled {}", joined(&progress["pool"]), notes[0]);
            if let Some(face) = progress["lostFace"].as_i64() {
                notes.push(format!("Lost success on {face}s"))
            }
            if f["move"] == "all-in" && progress["improved"] != true {
                notes.push("Lost all successes".into())
            }
        }
        if progress["gamble"] == true {
            notes.push(format!("Gamble: {} Snake Eyes", progress["snakeEyes"]))
        }
        if progress["dangerous"] == true {
            notes.push("Dangerous Roll".into())
        }
        let check = &progress["assessment"];
        if let Some(kind) = check["difficulty"].as_str() {
            notes.push(format!("{}: {}", d::label(kind), text(&check["label"])))
        }
        notes.join(" · ")
    }
    pub(super) fn label(&self, b: &Value, jammed: bool) -> String {
        if self.effects["automatic"] == true {
            return "Reaction in Total Cover".into();
        }
        if self.gear.aim.is_object() {
            return "Take aim".into();
        }
        if self.gear.cover_only() {
            return "Covering Fire".into();
        }
        if jammed {
            return "Jam check".into();
        }
        let e = &self.entry;
        let turn = if e["turn"] == "action" {
            "Action"
        } else {
            "Reaction"
        };
        let mut parts = vec![format!("{turn} Roll ({}d6)", list(&e["pool"]).len())];
        for label in [
            &e["sourceLabel"],
            &e["attack"]["targetName"],
            e["chase"]["special"]
                .get("label")
                .unwrap_or(&e["chase"]["name"]),
        ] {
            if let Some(s) = label.as_str() {
                parts.push(s.to_owned())
            }
        }
        if let Some(mv) = b["matchingFollowUp"]["move"].as_str() {
            parts.push(
                match mv {
                    "reroll" => "Re-roll",
                    "free-reroll" => "Free Re-roll",
                    _ => "All In",
                }
                .into(),
            )
        }
        parts.join(" · ")
    }
}
