use super::*;
const ROSTER: &str = "$director.core.supporting-roster";
fn roster(g: &Game, state: &Value) -> Result<Vec<Value>> {
    let data = stored(g, "roster", &state[ROSTER], json!([]))?;
    Ok(list(&data).to_vec())
}
fn with_party(h: &Value) -> bool {
    h["introduced"] == true && h["withParty"] == true
}
fn view(g: &Game, world: &World, gm: bool) -> Result<Output> {
    let (state, rev, _) = group::stored(g.db, g.room())?;
    let h = actor(g, world)?;
    let mut characters = vec![];
    for entry in roster(g, &state)? {
        if gm {
            characters.push(entry)
        } else if entry["introduced"] == true {
            let mut public = api::select(
                &entry,
                &[
                    "id",
                    "name",
                    "help",
                    "introduced",
                    "withParty",
                    "grit",
                    "fate",
                ],
            );
            if entry["flawRevealed"] == true {
                public["flaw"] = entry["flaw"].clone()
            }
            characters.push(public)
        }
    }
    let mut v = json!({"characters":characters,"revision":rev,"canSacrifice":gm||h.is_some()});
    if let Some(s) = h.and_then(|h| h.count("spotlight", 3)).filter(|s| *s > 0) {
        v["rescueSpotlight"] = json!(s)
    }
    Ok(Output::ok(v))
}
pub(super) fn recover(g: &mut Game) -> Result<Output> {
    let p = group::Page::for_reader(g, || missing("Group page not found."))?;
    if !p.gm {
        return Err(reject(403, "The group page is maintained by the room GM."));
    }
    if !p.core {
        return Err(missing("Core recovery is unavailable here."));
    }
    let world = World::new(g)?;
    let b = g.body();
    let rest = b["reason"] == "break";
    let revision = b["revision"].as_i64().filter(|v| *v >= 0);
    if !b.is_null()
        && (!keys(b, &["reason", "revision"])
            || b.get("reason").is_some() && !rest && b["reason"] != "shot"
            || (rest || b.get("revision").is_some()) && revision.is_none())
    {
        return Err(bad(
            "Choose a recovery occasion against the current group state.",
        ));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let (mut state, rev, _) = group::stored(g.db, g.room())?;
    if revision.is_some_and(|n| n != rev) {
        return Err(conflict("The group changed. Review Grit and try again."));
    }
    let party = recover_party(g, &mut ready(g, &world)?)?;
    let supporting = if rest {
        recover_roster(g, &mut state)?
    } else {
        vec![]
    };
    tx.commit()?;
    let mut recovered = vec![];
    for (row, loss) in party {
        characters::changed(g, &row)?;
        recovered.push(json!({"name":row["name"],"grit":loss}))
    }
    if !supporting.is_empty() {
        send(g, ServerEvent::GroupUpdated)
    }
    Ok(Output::ok(
        json!({"recovered":recovered,"supporting":supporting}),
    ))
}
fn profile(b: &Value) -> Value {
    let mut p = b["profile"].clone();
    if p["withParty"] == true {
        p["introduced"] = json!(true)
    }
    if p["introduced"] != true {
        p["flawRevealed"] = json!(false)
    }
    p
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let (world, gm) = page(g, "No Core Supporting Character roster here.")?;
    if g.method() == "GET" {
        return view(g, &world, gm);
    }
    let b = validate(g, "supporting", g.body())?;
    let kind = text(&b["type"]);
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let (mut state, rev, _) = group::stored(g.db, g.room())?;
    if rev != b["revision"] {
        return Err(conflict(
            "The party changed. Review the Supporting Characters and try again.",
        ));
    }
    if !gm && !matches!(kind, "sacrifice" | "rescue") {
        return Err(reject(
            403,
            "Only the Director maintains Supporting Characters.",
        ));
    }
    if !gm && kind == "sacrifice" && actor(g, &world)?.is_none() {
        return Err(reject(
            403,
            "Only the Director or an active Core Hero can call for a sacrifice.",
        ));
    }
    let mut people = roster(g, &state)?;
    let mut affected = vec![];
    let mut note = None;
    if kind == "add" {
        if people.len() >= 200 {
            return Err(conflict("The Supporting Character roster is full."));
        }
        let mut h = profile(&b);
        h["id"] = json!(uuid::Uuid::new_v4().to_string());
        h["grit"] = json!(3);
        h["fate"] = json!("active");
        people.push(h);
    } else {
        let h = people
            .iter_mut()
            .find(|h| h["id"] == b["id"])
            .ok_or_else(|| missing("Supporting Character not found."))?;
        let name = text(&h["name"]).to_owned();
        let known = h["introduced"] == true;
        match kind {
            "edit" => h
                .as_object_mut()
                .unwrap()
                .extend(profile(&b).as_object().unwrap().clone()),
            "sacrifice" => {
                if !known || h["fate"] != "active" {
                    return Err(conflict(
                        "Choose an introduced Supporting Character who is still active.",
                    ));
                }
                h["fate"] = json!("left-for-dead");
                let benefit = if b["benefit"] == "extreme" {
                    "Extreme Success"
                } else {
                    "Spotlight benefit"
                };
                note = Some(format!(
                    "{name} sacrificed themselves for a Spotlight and is Left for Dead. {benefit} — {}",
                    text(&b["deed"])
                ))
            }
            "lose-grit" if h["fate"] == "active" => note = lose_grit(h),
            _ if h["fate"] != "awaiting-rescue" || kind == "lose-grit" => {
                return Err(conflict(
                    "This Supporting Character has no pending rescue decision.",
                ));
            }
            "left-for-dead" => {
                h["fate"] = json!("left-for-dead");
                note = known.then(|| format!("{name} was Left for Dead."))
            }
            _ => {
                let(mut hero,points)=actor(g,&world)?.filter(|_|with_party(h)).and_then(|hero|hero.count("spotlight",3).filter(|v|*v>0).map(|s|(hero,s))).ok_or_else(||reject(403,"An active Core Hero with Spotlight can rescue a Supporting Character with the party."))?;
                if b["expectedSpotlight"] != points {
                    return Err(conflict("Spotlight changed. Review the Hero sheet."));
                }
                hero.sheet["spotlight"] = json!(points - 1);
                hero.save(g)?;
                note = Some(format!(
                    "{} spent a Spotlight to save {name}.",
                    text(&hero.row["name"])
                ));
                affected.push(hero.row);
                h["fate"] = json!("active");
            }
        }
    }
    state[ROSTER] = Value::Array(people);
    group::store(g.db, g.room(), &state)?;
    let loss = matches!(kind, "left-for-dead" | "sacrifice");
    if loss {
        affected = heat::raise(
            g,
            &world,
            "loss",
            rules::heat::Options {
                skip_unavailable: true,
                ..Default::default()
            },
        )?
    }
    let message = note
        .map(|body| chat::insert(g, "system", &body, None))
        .transpose()?;
    tx.commit()?;
    for row in affected {
        characters::changed(g, &row)?
    }
    if let Some(m) = message {
        broadcast(g, &m)
    }
    if loss {
        send(g, ServerEvent::EncountersUpdated)
    }
    send(g, ServerEvent::GroupUpdated);
    view(g, &world, gm)
}

pub(super) fn recover_roster(g: &Game, state: &mut Value) -> Result<Vec<Value>> {
    let mut supporting = vec![];
    {
        let mut people = roster(g, state)?;
        for h in &mut people {
            if with_party(h) && h["fate"] == "active" && n(&h["grit"]) < 3 {
                h["grit"] = json!(n(&h["grit"]) + 1);
                supporting.push(json!({"name":h["name"],"grit":1}))
            }
        }
        if !supporting.is_empty() {
            state[ROSTER] = Value::Array(people);
            group::store(g.db, g.room(), state)?;
        }
    }
    Ok(supporting)
}
pub(super) fn targets(g: &Game) -> Result<Vec<Value>> {
    Ok(roster(g, &group::stored(g.db, g.room())?.0)?
        .iter()
        .filter(|h| with_party(h) && h["fate"] == "active" && n(&h["grit"]) < 3)
        .map(|h| api::select(h, &["id", "name", "grit"]))
        .collect())
}

fn lose_grit(h: &mut Value) -> Option<String> {
    let name = text(&h["name"]).to_string();
    let known = h["introduced"] == true;
    let loss = n(&h["grit"]);
    if loss > 0 {
        h["grit"] = json!(loss - 1);
        known.then(|| format!("{name} lost 1 Grit."))
    } else {
        h["fate"] = json!("awaiting-rescue");
        known.then(|| format!("{name} needs a Spotlight rescue."))
    }
}
pub(super) fn source(g: &Game, id: &Value) -> Result<Option<Value>> {
    Ok(roster(g, &group::stored(g.db, g.room())?.0)?
        .into_iter()
        .find(|v| v["id"] == *id && v["fate"] == "active"))
}
pub(super) fn keep(
    g: &Game,
    world: &World,
    gm: bool,
    roll: &Value,
    loss: bool,
) -> Result<Option<String>> {
    let (mut state, _, _) = group::stored(g.db, g.room())?;
    let mut people = roster(g, &state)?;
    let person = people.iter_mut().find(|v| {
        v["id"] == roll["supportingId"]
            && v["fate"] == "active"
            && (v["introduced"] == true || roll["private"] == true)
    });
    let Some(h) = person.filter(|_| gm && group::core(&world.def, &world.state)) else {
        return Err(conflict(
            "This Supporting Character roll is no longer available.",
        ));
    };
    if !loss {
        return Ok(None);
    }
    let note = lose_grit(h);
    state[ROSTER] = Value::Array(people);
    group::store(g.db, g.room(), &state)?;
    Ok(note)
}
pub(super) fn treat(g: &Game, id: &Value, success: bool) -> Result<String> {
    let (mut state, _, _) = group::stored(g.db, g.room())?;
    let mut people = roster(g, &state)?;
    let h = people
        .iter_mut()
        .find(|v| v["id"] == *id && v["fate"] == "active" && with_party(v))
        .ok_or_else(|| {
            conflict("That Supporting Character is no longer available for treatment.")
        })?;
    let name = text(&h["name"]).to_string();
    if !success {
        return Ok(format!("Treatment of {name} failed."));
    }
    if n(&h["grit"]) >= 3 {
        return Ok(format!("{name} already has full Grit."));
    }
    h["grit"] = json!(n(&h["grit"]) + 1);
    state[ROSTER] = Value::Array(people);
    group::store(g.db, g.room(), &state)?;
    Ok(format!("{name} recovered 1 Grit."))
}
