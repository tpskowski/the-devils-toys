//! HP rolls, study checks and mercurial outcomes survive reviews. A review
//! token covers the character, rule choices, saved results and reviewing seat.
use super::*;
use devils_rules::composition::sheets;
use devils_rules::dcc::level as advancement;
use std::sync::LazyLock;
mod review;
pub(in crate::game) static LEGACY: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/LEGACY_SPELLS"))).unwrap()
});
pub(in crate::game) fn weapons(g: &Game, world: &World) -> Result<Vec<String>> {
    let stock = items::overlay(g, &world.def, &world.state)?;
    let mut items = list(&stock["equipment"])
        .iter()
        .filter(|v| v["category"] == "Weapons" && v["weapon"] == true)
        .map(|v| text(&v["name"]).to_owned())
        .collect::<Vec<_>>();
    let collator = api::collator();
    items.sort_by(|a, b| collator.compare(a, b));
    items.dedup();
    Ok(items)
}
pub(in crate::game) fn batch(
    g: &Game,
    roller: &mut Roller,
    pending: &[(String, i64)],
    events: &mut Vec<Value>,
) -> Result<Vec<(String, i64)>> {
    let mut sizes = vec![];
    for (_, size) in pending {
        if !sizes.contains(size) {
            sizes.push(*size)
        }
    }
    let mut outcomes = vec![];
    for size in sizes {
        let keys = pending
            .iter()
            .filter(|(_, s)| *s == size)
            .map(|(k, _)| k)
            .collect::<Vec<_>>();
        for chunk in keys.chunks(20) {
            let mut roll = roller.standard(g, &format!("{}d{size}", chunk.len()))?;
            roll.value["separateValues"] = roll.value["rolls"].clone();
            for (i, key) in chunk.iter().enumerate() {
                outcomes.push((
                    (*key).clone(),
                    roll.value["rolls"][i]
                        .as_i64()
                        .context("Missing magic die")?,
                ))
            }
            if let Some(event) = roller.animation(g, &roll, Some("Mercurial magic"))? {
                events.push(event)
            }
        }
    }
    Ok(outcomes)
}
fn saved(g: &Game, id: i64, level: i64, sides: i64) -> Result<Option<i64>> {
    Ok(g.db
        .query_row(
            "SELECT result FROM dcc_hp_rolls WHERE character_id=? AND current_level=? AND sides=?",
            [id, level, sides],
            |r| r.get(0),
        )
        .optional()?)
}
fn hp(g: &mut Game, pc: &Pc) -> Result<Output> {
    let r = pc.rules();
    let id = pc.id;
    let b = g.r.data.get("body").unwrap_or(&Value::Null);
    let sides = b["class"]
        .as_str()
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 160)
        .and_then(|v| r["classes"][v]["hitDie"].as_i64())
        .ok_or_else(|| bad("Choose a class before rolling hit points."))?;
    let level = advancement::current(&pc.sheet)
        .or_else(|| b["currentLevel"].as_i64())
        .filter(|n| (0..list(&r["xp"]).len() as i64).contains(n))
        .ok_or_else(|| bad("Choose the current level before rolling hit points."))?;
    let cached = |v| Output::ok(json!({"hpRoll":v,"diceAnimations":[]}));
    if let Some(v) = saved(g, id, level, sides)? {
        return Ok(cached(v));
    }
    let expr = format!("1d{sides}");
    let mut roller = Roller::new(g, &pc.guard()?)?;
    let roll = roller.standard(g, &expr)?;
    roller.finish(g)?;
    let result = n(&roll.value["total"]);
    let mut events = vec![];
    if let Some(mut event) = roller.animation(g, &roll, Some(&format!("HP roll Â· {expr}")))? {
        if level == 0 {
            event["overlapGroup"] = json!(format!("promotion-hp:{id}"))
        }
        events.push(event)
    }
    if g.db.execute("INSERT INTO dcc_hp_rolls(character_id,current_level,sides,result) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",[id,level,sides,result])?==0{
        return Ok(cached(saved(g,id,level,sides)?.context("Missing HP roll.")?))
    }
    dice::animate(g, "roller", &events);
    Ok(Output::ok(json!({"hpRoll":result,"diceAnimations":events})))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let get = g.method() == "GET";
    let msg = if get {
        "Character unavailable."
    } else {
        "Character advancement is unavailable."
    };
    let pc = Pc::load(g, g.id("characterId"), false, msg)?;
    if get {
        return Ok(Output::ok(Value::Array(api::rows(
            g.db,
            "SELECT current_level AS level,sides,result FROM dcc_hp_rolls WHERE character_id=?",
            [pc.id],
        )?)));
    }
    if !pc.rules().is_object() {
        return Err(missing(msg));
    }
    if g.resource().ends_with("/hp-roll") {
        return hp(g, &pc);
    }
    let body = g.invoke("levelInput", g.body())?;
    if !body.is_object() {
        return Err(bad("Invalid level-up choices."));
    }
    let b = &body["choices"];
    let r = pc.rules();
    let class = r["classes"]
        .get(text(&b["class"]))
        .ok_or_else(|| bad("Unknown class."))?;
    if r["creation"]["alignmentDescriptions"]
        .get(text(&b["alignment"]))
        .is_none()
    {
        return Err(bad("Unknown alignment."));
    }
    if pc.sheet["dccPendingAlignment"].is_object() {
        return Err(reject(
            409,
            "Choose this characterâ€™s starting alignment before advancing.",
        ));
    }
    let level = advancement::current(&pc.sheet).or_else(|| b["currentLevel"].as_i64());
    review::apply(g, &pc, &body, class, level)
}
