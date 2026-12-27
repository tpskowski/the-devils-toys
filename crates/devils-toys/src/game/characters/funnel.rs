use super::*;
use devils_rules::{dcc::funnel as rules, tables::Table};
pub(super) fn available<'a>(world: &World, sys: &'a System, gm: bool) -> Vec<&'a Table> {
    let c = &world.def["dccAdvancement"]["creation"];
    if c.is_null() {
        return vec![];
    }
    let ids = ["occupationTable", "equipmentTable", "augurTable"]
        .into_iter()
        .map(|k| &c[k])
        .chain(
            c["languageTables"]
                .as_object()
                .into_iter()
                .flat_map(|v| v.values()),
        )
        .filter_map(Value::as_str)
        .collect::<std::collections::HashSet<_>>();
    let enabled = api::strings(&world.state["moduleIds"]);
    let selected = sys
        .tables
        .iter()
        .filter(|t| {
            ids.contains(t.id.as_str())
                && (gm || t.classification.as_deref() == Some("player"))
                && t.requires.iter().flatten().all(|k| enabled.contains(k))
        })
        .collect::<Vec<_>>();
    if selected.len() == ids.len() {
        selected
    } else {
        vec![]
    }
}
fn tables<'a>(g: &'a mut Game, world: &World, role: &str) -> Result<Vec<&'a Table>> {
    let sys = g
        .systems()?
        .iter()
        .find(|s| s.id == world.def["id"])
        .context("Missing system")?;
    Ok(available(world, sys, role == "gm"))
}
fn die(sides: i64) -> Result<i64> {
    Ok(bridge::random(u64::try_from(sides)?)? as i64 + 1)
}
pub(super) fn start(g: &mut Game, world: &World, role: &str, data: &Value) -> Result<Value> {
    let d = &world.def["dccAdvancement"];
    let c = &d["creation"];
    let level = data["dccBuildLevel"].as_i64();
    let manual = data.get("dccManual");
    let blank =
        data["sheet"].as_object().is_some_and(|v| v.is_empty()) && data["coreHero"].is_null();
    if let Some(answers) = manual {
        if !blank || data["dccFunnel"] == true || level.is_none() {
            return Err(bad("Choose a starting level for manual creation."));
        }
        let mut built = manual_zero(g, world, role, answers)?;
        if list(&built["fields"])
            .iter()
            .any(|f| answers[f["key"].as_str().unwrap_or_default()] != f["value"])
        {
            return Err(bad("Review the current choices before continuing."));
        }
        return Ok(built["sheet"].take());
    }
    if !d.is_object() || !blank {
        return Err(bad("The level 0 roller requires a new DCC character."));
    }
    let alignment = data["dccAlignment"].as_str();
    if alignment.is_some_and(|v| c["alignmentDescriptions"].get(v).is_none()) {
        return Err(bad("Unknown starting alignment."));
    }
    let available = tables(g, world, role)?;
    if available.is_empty() {
        return Err(reject(
            403,
            "The starting tables are unavailable in this room.",
        ));
    }
    let mut draws = rules::Draws {
        die: &mut die,
        answers: None,
        fields: vec![],
    };
    let mut sheet = rules::roll(d, &available, alignment, &mut draws).map_err(invalid)?;
    if let Some(target) = level {
        rules::prepare(&mut sheet, d, target).map_err(invalid)?
    }
    Ok(sheet)
}
fn manual_zero(g: &mut Game, world: &World, role: &str, answers: &Value) -> Result<Value> {
    let d = &world.def["dccAdvancement"];
    if !d.is_object() {
        return Err(bad("This room has no DCC creation rules."));
    }
    let options = d["creation"]["alignmentDescriptions"]
        .as_object()
        .context("Missing alignments")?
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    let mut draws = rules::Draws {
        die: &mut die,
        answers: Some(answers),
        fields: vec![],
    };
    let alignment = draws.pick("Alignment", options).map_err(invalid)?;
    let mut sheet =
        rules::roll(d, &tables(g, world, role)?, Some(&alignment), &mut draws).map_err(invalid)?;
    sheet["dccBuildLevel"] = json!(0);
    Ok(json!({"fields":draws.fields,"sheet":sheet}))
}
pub(super) fn preview(g: &mut Game, world: &World, role: &str) -> Result<Output> {
    let parsed = g.invoke("readManual", g.body())?;
    if parsed.is_null() {
        return Err(bad("Invalid manual choices."));
    }
    let build = manual_zero(g, world, role, &parsed["answers"])?;
    Ok(Output::ok(
        json!({"fields":build["fields"],"mercurial":[],"rolled":{},"diceAnimations":[]}),
    ))
}
pub(super) fn insta(g: &mut Game, world: &World, role: &str) -> Result<Output> {
    let d = &world.def["dccAdvancement"];
    let c = &d["creation"];
    let raw = g.r.data;
    let available = tables(g, world, role)?;
    if c["instafunnel"] != true || available.is_empty() {
        return Err(reject(403, "Instafunnel is unavailable in this room."));
    }
    let target = raw["body"].get("level").map_or(Some(1), Value::as_i64);
    let Some(level @ (1 | 2)) = target else {
        return Err(bad(g
            .invoke("badStartLevel", &raw["body"]["level"])?
            .as_str()
            .unwrap_or("Invalid starting level.")));
    };
    let options = c["alignmentDescriptions"]
        .as_object()
        .context("Missing alignments")?
        .keys()
        .map(String::as_str)
        .collect::<Vec<_>>();
    let mut draws = rules::Draws {
        die: &mut die,
        answers: None,
        fields: vec![],
    };
    let mut results = vec![];
    for _ in 0..4 {
        let alignment = draws.pick("Alignment", options.clone()).map_err(invalid)?;
        let mut sheet =
            rules::roll(d, &available, Some(&alignment), &mut draws).map_err(invalid)?;
        rules::prepare(&mut sheet, d, level).map_err(invalid)?;
        results.push(sheet);
    }
    Ok(Output::ok(json!({"candidates":results})))
}
pub(super) fn align(
    g: &mut Game,
    world: &World,
    role: &str,
    sheet: &mut Value,
    pending: &Value,
) -> Result<()> {
    let d = &world.def["dccAdvancement"];
    let c = &d["creation"];
    let failure = || bad("Invalid starting alignment or language roll.");
    let alignment = sheet["alignment"]
        .as_str()
        .map(str::trim)
        .filter(|s| {
            (1..=160).contains(&s.encode_utf16().count())
                && c["alignmentDescriptions"].get(*s).is_some()
        })
        .ok_or_else(failure)?;
    let race = pending["race"]
        .as_str()
        .filter(|s| {
            (1..=160).contains(&s.encode_utf16().count()) && c["ancestries"].get(*s).is_some()
        })
        .ok_or_else(failure)?;
    if pending["extra"].as_u64().is_none() {
        return Err(failure());
    }
    let available = tables(g, world, role)?;
    if available.is_empty() {
        return Err(reject(
            403,
            "The starting tables are unavailable in this room.",
        ));
    }
    let mut draws = rules::Draws {
        die: &mut die,
        answers: None,
        fields: vec![],
    };
    sheet["languages"] = json!(rules::languages(
        d, &available, sheet, race, alignment, &mut draws
    )?);
    sheet
        .as_object_mut()
        .context("Invalid sheet")?
        .remove("dccPendingAlignment");
    Ok(())
}
