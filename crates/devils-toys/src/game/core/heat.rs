use super::*;
use rules::heat::Options;

pub(super) fn raise(
    g: &mut Game,
    world: &World,
    event: &str,
    options: Options,
) -> Result<Vec<Value>> {
    let mut affected = vec![];
    if !g.feature(g.room(), devils_contracts::SystemRuleFeature::MissionHeat)? {
        return Ok(affected);
    }
    let (mut state, revision, _) = group::stored(g.db, g.room())?;
    if options.revision.is_some_and(|v| v != revision) {
        return Err(conflict(
            "Mission data changed. Review the current Heat and try again.",
        ));
    }
    let heroes = party(g, world)?;
    let Some(crossed) = rules::heat::raise(&mut state, heroes.len(), event, &options)
        .map_err(|e| conflict(e.to_string()))?
    else {
        return Ok(affected);
    };
    for mut hero in heroes {
        let (added, changed) =
            rules::heat::grant(&hero.rules["sheetDefinition"], &mut hero.sheet, &crossed);
        if !changed {
            continue;
        }
        if added > 0
            && let Some(check) = hero.row["pending"].as_str()
        {
            g.db.execute(
                "UPDATE core_roulette_outcomes SET heat_bullets=heat_bullets+? WHERE check_id=?",
                params![added, check],
            )?;
        }
        hero.save(g)?;
        affected.push(hero.row);
    }
    group::store(g.db, g.room(), &state)?;
    Ok(affected)
}
pub(super) fn apply(g: &mut Game) -> Result<Output> {
    let page = group::Page::for_reader(g, || missing("Group page not found."))?;
    if !page.gm {
        return Err(reject(403, "The group page is maintained by the room GM."));
    }
    if !page.heat {
        return Err(missing("Core Heat is unavailable here."));
    }
    let b = g.data["body"].clone();
    let event = text(&b["event"]);
    let revision = b["revision"].as_i64().filter(|v| *v >= 0);
    if !keys(&b, &["event", "revision"])
        || revision.is_none()
        || rules::heat::reason(event).is_none()
    {
        return Err(bad("Choose a valid Heat event."));
    }
    let world = World::new(g)?;
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let affected = raise(
        g,
        &world,
        event,
        Options {
            revision,
            ..Default::default()
        },
    )?;
    tx.commit()?;
    for row in affected {
        characters::changed(g, &row)?
    }
    send(g, ServerEvent::EncountersUpdated);
    send(g, ServerEvent::GroupUpdated);
    Ok(Output::ok(heat_status(g)?))
}
