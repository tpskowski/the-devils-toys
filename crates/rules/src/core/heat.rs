use super::*;
pub const LEDGER: &str = "$director.core.heat-state";
const THRESHOLDS: [i64; 3] = [6, 9, 12];
pub fn reason(event: &str) -> Option<&'static str> {
    Some(match event {
        "start" => "Mission began",
        "turning-point" => "Turning Point",
        "showdown" => "Showdown",
        "loss" => "Sad Goodbye",
        "defeat" => "Stinging Defeat",
        "delay" => "It’s Too Late",
        "mistake" => "Fatal Mistake",
        _ => return None,
    })
}
fn name(group: &Value) -> String {
    text(&group["mission"]).trim().to_lowercase()
}
pub fn status(group: &Value, enabled: bool) -> Value {
    let l = &group[LEDGER];
    let managed = enabled
        && l["mission"].is_string()
        && l["lastEvent"].is_string()
        && l["locked"].is_boolean()
        && l["applied"]
            .as_array()
            .is_some_and(|a| a.iter().all(Value::is_number));
    let changed = managed && l["mission"] != name(group);
    let heat = n(&group["heat"]);
    let mut out = json!({"managed":managed,"needsStart":changed,"locked":managed&&!changed&&l["locked"]==true,"featBonus":0});
    if enabled && !changed && (1..=12).contains(&heat) {
        out["heat"] = json!(heat);
        out["featBonus"] = json!(i64::from(heat >= 9))
    }
    if managed && !changed {
        out["lastEvent"] = l["lastEvent"].clone()
    }
    out
}
#[derive(Default)]
pub struct Options {
    pub allow_unstarted: bool,
    pub skip_unavailable: bool,
    pub revision: Option<i64>,
}
pub fn raise(
    group: &mut Value,
    roster: usize,
    event: &str,
    options: &Options,
) -> Result<Option<Vec<i64>>> {
    let note = reason(event).ok_or_else(|| anyhow::anyhow!("Choose a valid Heat event."))?;
    let prior = status(group, true);
    let current = prior["heat"].as_i64();
    let start = event == "start";
    if start {
        ensure!(
            current.is_none(),
            "This mission’s Heat has already started."
        );
        ensure!(
            group.get("heat").is_none() || prior["needsStart"] == true,
            "Correct or clear the existing mission Heat before starting."
        );
        ensure!(
            (1..=12).contains(&roster),
            "A mission starts with Heat equal to its 1–12 active Core Heroes."
        );
    } else if prior["locked"] == true
        || prior["needsStart"] == true
        || current == Some(12) && event != "showdown"
        || current.is_none()
            && (!options.allow_unstarted
                || group.get("heat").is_some()
                || !(1..12).contains(&roster))
    {
        if options.skip_unavailable {
            return Ok(None);
        }
        if prior["locked"] == true {
            bail!("Heat is locked for the Showdown.")
        }
        if current == Some(12) {
            bail!("Mission Heat is already 12.")
        }
        bail!("Set starting Heat for this mission first.")
    }
    let next = if start {
        roster as i64
    } else {
        12.min(current.unwrap_or(roster as i64) + 1)
    };
    let mut applied = if start {
        vec![]
    } else if prior["managed"] == true {
        list(&group[LEDGER]["applied"]).to_vec()
    } else {
        THRESHOLDS
            .into_iter()
            .filter(|v| *v <= current.unwrap_or_default())
            .map(Value::from)
            .collect()
    };
    let crossed = THRESHOLDS
        .into_iter()
        .filter(|v| *v <= next && !applied.contains(&json!(v)))
        .collect::<Vec<_>>();
    applied.extend(crossed.iter().map(|v| json!(v)));
    group["heat"] = json!(next);
    group[LEDGER] = json!({"mission":name(group),"applied":applied,"locked":event=="showdown","lastEvent":note});
    Ok(Some(crossed))
}
pub fn grant(def: &Value, sheet: &mut Value, crossed: &[i64]) -> (i64, bool) {
    let bullets = i64::from(crossed.contains(&6)) + i64::from(crossed.contains(&12));
    let mut added = 0;
    if bullets > 0
        && let Some(before) = count(def, sheet, "lethalBullets", 6).filter(|v| *v < 6)
    {
        added = bullets.min(6 - before);
        sheet["lethalBullets"] = json!(before + added)
    }
    if crossed.contains(&12)
        && let Some(before) = count(def, sheet, "adrenaline", 6).filter(|v| *v < 6)
    {
        sheet["adrenaline"] = json!(before + 1);
        return (added, true);
    }
    (added, added > 0)
}
#[test]
fn every_effect_once_per_mission() -> Result<()> {
    let mut g = json!({"mission":"Ride"});
    let step = |g: &mut Value, event| raise(g, 5, event, &Options::default());
    assert!(step(&mut g, "loss").is_err());
    assert_eq!(step(&mut g, "start")?, Some(vec![]));
    assert_eq!(step(&mut g, "mistake")?, Some(vec![6]));
    g["heat"] = json!(5);
    assert_eq!(step(&mut g, "defeat")?, Some(vec![]));
    g["heat"] = json!(11);
    assert_eq!(step(&mut g, "showdown")?, Some(vec![9, 12]));
    assert!(step(&mut g, "loss").is_err());
    g["mission"] = json!(" RIDE  ");
    assert_eq!(status(&g, true)["locked"], true);
    g["mission"] = json!("Second");
    assert!(status(&g, true)["heat"].is_null());
    assert_eq!(step(&mut g, "start")?, Some(vec![]));
    assert_eq!(step(&mut g, "loss")?, Some(vec![6]));
    Ok(())
}
