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
    Ok(random::random(u64::try_from(sides)?)? as i64 + 1)
}
pub(super) fn start(g: &mut Game, world: &World, role: &str, data: &Value) -> Result<Value> {
    let d = &world.def["dccAdvancement"];
    let c = &d["creation"];
    let level = data["dccBuildLevel"].as_i64();
    let requested = data.get("dccManual");
    let blank =
        data["sheet"].as_object().is_some_and(|v| v.is_empty()) && data["coreHero"].is_null();
    if let Some(answers) = requested {
        if !blank || data["dccFunnel"] == true || level.is_none() {
            return Err(bad("Choose a starting level for manual creation."));
        }
        let mut built = manual(g, world, role, level.unwrap_or_default(), answers)?;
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
fn manual(g: &mut Game, world: &World, role: &str, target: i64, answers: &Value) -> Result<Value> {
    use devils_rules::{composition::sheets, dcc::level::manual::Builder};
    let d = &world.def["dccAdvancement"];
    if !d.is_object() {
        return Err(bad("This room has no DCC creation rules."));
    }
    let template = composition::sheet(&world.def, &world.state)?;
    let classes = sheets::fields(&template)
        .find(|f| f["key"] == "class")
        .and_then(|f| f["options"].as_array())
        .map(|v| {
            v.iter()
                .filter_map(|k| k["value"].as_str().map(str::to_owned))
                .collect()
        });
    let weapons = if target > 0 {
        dcc::level::weapons(g, world)?
    } else {
        vec![]
    };
    let markdown = if target == 2 {
        library::markdown(g, &world.def, &world.state["contentModuleIds"], false, true)?
    } else {
        String::new()
    };
    let builder = Builder {
        rules: d,
        tables: tables(g, world, role)?,
        classes,
        weapons,
        markdown: &markdown,
        legacy: &dcc::level::LEGACY,
    };
    builder.build(target, answers).map_err(invalid)
}
pub(super) fn preview(g: &mut Game, world: &World, role: &str) -> Result<Output> {
    let mut parsed =
        input::parse("manual", g.body()).map_err(|_| bad("Invalid manual choices."))?;
    let target = parsed["level"].as_i64().context("Missing level.")?;
    let mut answers = parsed["answers"].take();
    let mut build = manual(g, world, role, target, &answers)?;
    let mut rolled = json!({});
    let mut events = vec![];
    if let Some(level) = parsed["rollMercurialAt"].as_i64() {
        use sha2::{Digest, Sha256};
        let guard = Sha256::digest(serde_json::to_vec(&(&build, &world.state))?);
        let mut roller = dice::Roller::new(g, &json!(guard[..]))?;
        loop {
            let pending = list(&build["fields"])
                .iter()
                .filter_map(|f| {
                    let label = f["label"].as_str()?;
                    let key = f["key"].as_str()?;
                    if f["level"] != level
                        || (!label.starts_with("Mercurial magic: ")
                            && !label.starts_with("Mercurial extra: "))
                        || answers.get(key).is_some()
                    {
                        return None;
                    }
                    Some((key.to_owned(), f["max"].as_i64()?))
                })
                .collect::<Vec<_>>();
            if pending.is_empty() {
                break;
            }
            for (key, value) in dcc::level::batch(g, &mut roller, &pending, &mut events)? {
                rolled[&key] = json!(value);
                answers[&key] = json!(value)
            }
            build = manual(g, world, role, target, &answers)?;
        }
        roller.finish(g)?;
        dice::animate(g, "roller", &events);
    }
    Ok(Output::ok(
        json!({"fields":build["fields"],"mercurial":build["mercurial"],"rolled":rolled,"diceAnimations":events}),
    ))
}
pub(super) fn insta(g: &mut Game, world: &World, role: &str) -> Result<Output> {
    let d = &world.def["dccAdvancement"];
    let c = &d["creation"];
    let raw = g.r.data;
    let available = tables(g, world, role)?;
    // The optional object supplies monster, trap and event prompts.
    if !c["instafunnel"].is_object() || available.is_empty() {
        return Err(reject(403, "Instafunnel is unavailable in this room."));
    }
    let target = raw["body"].get("level").map_or(Some(1), Value::as_i64);
    let Some(level @ (1 | 2)) = target else {
        // This legacy endpoint exposes the complete two-literal validation error.
        let errors=[1,2].map(|n|json!({"issues":[{"received":raw["body"]["level"],"code":"invalid_literal",
            "expected":n,"path":[],"message":format!("Invalid literal value, expected {n}")}],"name":"ZodError"}));
        let message = devils_archives::wire::pretty(
            &json!([{"code":"invalid_union","unionErrors":errors,"path":[],"message":"Invalid input"}]),
        );
        return Err(bad(message.trim_end()));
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
