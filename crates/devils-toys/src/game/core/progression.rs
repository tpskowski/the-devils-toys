use super::*;
use rules::hero::{catalogue, start};
pub(in crate::game) fn new_sheet(g: &Game, world: &World, b: &Value) -> Result<Value> {
    let d = world
        .core_creation()
        .filter(|_| {
            b["ruleContext"].is_null() && b["sheet"].as_object().is_some_and(|s| s.is_empty())
        })
        .ok_or_else(|| {
            bad("Guided Core creation requires a Core room and its default Hero rules.")
        })?;
    let def = composition::sheet(&world.def, &world.state)?;
    let items = items::overlay(g, &world.def, &world.state)?;
    let mut sheet =
        start(d, &b["coreHero"], &def, &items["inventory"]).map_err(|e| bad(e.to_string()))?;
    let feats = catalogue(&world.def);
    for f in sheet["feats"].as_array_mut().into_iter().flatten() {
        let option = feats
            .iter()
            .find(|v| v["id"] == f["catalogueId"])
            .ok_or_else(|| {
                bad(format!(
                    "The Feat catalogue is missing {}.",
                    text(&f["title"])
                ))
            })?;
        if let Some(v) = option.get("text") {
            f["text"] = v.clone()
        }
    }
    Ok(sheet)
}
fn available(g: &Game, world: &World, row: Value) -> Result<Hero> {
    let h = Hero::new(g, world, row)?;
    if !group::core(&world.def, &world.state)
        || !h.row["creation_json"].is_null()
        || !list(&h.rules["missingModules"]).is_empty()
        || !h.core()
        || !h.uses("recovery-resource", "adrenaline")
    {
        return Err(bad("Choose a Core Hero using Adrenaline."));
    }
    Ok(h)
}
pub(super) fn grant(g: &mut Game) -> Result<Output> {
    let b = input(g, "milestone", "Choose a milestone and give it a title.")?;
    let id = g.id("characterId");
    let gm = g.role(g.room())?.as_deref() == Some("gm");
    let row = accessible(g, id)?
        .filter(|_| gm)
        .ok_or_else(|| reject(403, "The Director authorizes Core milestones."))?;
    let world = World::new(g)?;
    let h = available(g, &world, row)?;
    let bindings = params![g.room(), id, text(&b["milestone"]), text(&b["label"])];
    if g.db.execute("INSERT INTO core_advancement_grants(room_id,character_id,milestone,label) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",bindings)?==0{
 let existing=api::rows(g.db,"SELECT id,result_json FROM core_advancement_grants WHERE room_id=? AND character_id=? AND milestone=? AND label=?",bindings)?.pop();
 if let Some(v)=existing{
 if v["result_json"].is_null(){return Ok(Output::ok(json!({"grantId":v["id"]})))}
 return Err(conflict("This Hero already used that milestone."))
 }
 return Err(conflict("This Hero already has a pending milestone."))
 }
    let grant = g.db.last_insert_rowid();
    characters::changed(g, &h.row)?;
    Ok(Output::json(201, json!({"grantId":grant})))
}
pub(super) fn advance(g: &mut Game) -> Result<Output> {
    let b = input(g, "advancement", "Complete the advancement choices.")?;
    let id = g.id("characterId");
    let grant = n(&b["grantId"]);
    let choice = &b["choice"];
    let choice_json = choice.to_string();
    let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
    let row = accessible(g, id)?
        .filter(|r| r["owner_account_id"] == g.user.id)
        .ok_or_else(|| {
            reject(
                403,
                "Only the Hero’s player can apply their advancement choices.",
            )
        })?;
    let record = api::rows(
        g.db,
        "SELECT * FROM core_advancement_grants WHERE id=? AND character_id=? AND room_id=?",
        [grant, id, g.room()],
    )?
    .pop()
    .unwrap_or_default();
    if record.is_null() || !record["result_json"].is_null() {
        if record["applied_by"] == g.user.id && record["choice_json"] == choice_json {
            return Ok(Output::ok(serde_json::from_str(text(
                &record["result_json"],
            ))?));
        }
        return Err(conflict("This Core milestone is no longer available."));
    }
    let world = World::new(g)?;
    let mut h = available(g, &world, row)?;
    let d = &world.def["coreHeroCreation"];
    let stock = catalogue(&world.def);
    let options = Value::Array(
        list(&d["feats"])
            .iter()
            .filter_map(|f| stock.iter().find(|o| o["id"] == f["catalogueId"]))
            .map(|f| {
                let mut v = api::select(f, &["title", "text"]);
                v["catalogueId"] = f["id"].clone();
                v
            })
            .collect(),
    );
    let milestone = text(&record["milestone"]);
    let change = rules::advancement::change(d, &h.sheet, milestone, choice, &options)
        .map_err(|e| bad(e.to_string()))?;
    h.sheet
        .as_object_mut()
        .context("Invalid Hero sheet")?
        .extend(
            change["patch"]
                .as_object()
                .context("Invalid advancement")?
                .clone(),
        );
    let link = links::read(g.db, id)?.unwrap_or_default();
    let after = world
        .rules(&h.row, &h.sheet, &link, h.rules.get("context"))
        .map_err(|e| bad(e.to_string()))?;
    if !list(&after["missingModules"]).is_empty() {
        return Err(bad("The selected rules must be enabled in this room."));
    }
    h.save(g)?;
    characters::clear_incompatible(&tx, &world, &h.row)?;
    let action = if choice["type"] == "advance" {
        "advanced"
    } else {
        "resolved their Hero choices"
    };
    let body = format!("{} {action}.", text(&h.row["name"]));
    let label = match milestone {
        "turning-point" => "Turning Point",
        "showdown" => "Showdown",
        _ => "Between campaigns",
    };
    let mut lines = vec![format!("{label}: {}", text(&record["label"]))];
    lines.extend(list(&change["summary"]).iter().map(|v| text(v).to_owned()));
    let message = chat::insert(g, "system", &body, Some(&lines.join(" · ")))?;
    let result = json!({"message":message});
    g.db.execute(
        "UPDATE core_advancement_grants SET applied_by=?,choice_json=?,result_json=? WHERE id=?",
        params![g.user.id, choice_json, result.to_string(), grant],
    )?;
    tx.commit()?;
    characters::changed(g, &h.row)?;
    broadcast(g, &message);
    Ok(Output::json(201, result))
}
