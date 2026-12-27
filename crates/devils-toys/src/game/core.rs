//! Core actions share one room configuration and SQLite transaction. Load
//! current rows again after any asynchronous work, then broadcast on commit.
use super::*;
use characters::World;
use devils_rules::composition::sheets::fields;
use devils_rules::core as rules;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
pub(super) mod chase;
mod combat;
mod feats;
mod heat;
pub(crate) mod matching;
mod progression;
mod rides;
mod shopping;
mod timeout;
pub(super) use progression::new_sheet;
mod meter;
pub(super) mod plan;
mod roulette;
mod spotlight;
mod supporting;

pub(super) fn supports(path: &str) -> bool {
    matches!(
        path,
        "/api/rooms/:roomId/characters/:characterId/meter-check"
            | "/api/rooms/:roomId/characters/:characterId/spotlight"
            | "/api/rooms/:roomId/characters/:characterId/back-from-the-dead"
            | "/api/rooms/:roomId/rolls/core-cover"
            | "/api/rooms/:roomId/rolls/core-hero"
            | "/api/rooms/:roomId/rolls/keep"
            | "/api/rooms/:roomId/rolls/protection"
            | "/api/rooms/:roomId/rolls/pending"
            | "/api/rooms/:roomId/roulette"
            | "/api/rooms/:roomId/roulette/:checkId"
            | "/api/rooms/:roomId/characters/:characterId/advancement/grant"
            | "/api/rooms/:roomId/characters/:characterId/advancement"
            | "/api/rooms/:roomId/group/core-heat"
            | "/api/rooms/:roomId/group/core-feats"
            | "/api/rooms/:roomId/group/core-time-out"
            | "/api/rooms/:roomId/group/core-chase"
            | "/api/rooms/:roomId/group/core-supporting"
            | "/api/rooms/:roomId/group/core-recovery"
            | "/api/rooms/:roomId/group/core-plan-b"
    )
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    match g.resource().rsplit('/').next().unwrap_or_default() {
        "meter-check" => meter::roll(g),
        "spotlight" => spotlight::apply(g),
        "back-from-the-dead" => roulette::restore(g),
        "core-hero" => matching::panel(g),
        "protection" => matching::protect(g),
        "keep" => matching::keep(g),
        "pending" => matching::list_pending(g),
        "core-cover" => combat::relocate(g),
        "roulette" => roulette::list_pending(g),
        ":checkId" => roulette::resolve(g),
        "core-heat" => heat::apply(g),
        "core-feats" => feats::handle(g),
        "core-time-out" => timeout::handle(g),
        "core-chase" => chase::handle(g),
        "advancement" => progression::advance(g),
        "grant" => progression::grant(g),
        "core-supporting" => supporting::handle(g),
        "core-recovery" => supporting::recover(g),
        "core-plan-b" => plan::handle(g),
        _ => Err(missing("Room not found.")),
    }
}
fn conflict(msg: impl Into<String>) -> anyhow::Error {
    reject(409, msg)
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn n(v: &Value) -> i64 {
    v.as_i64().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn keys(v: &Value, names: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|obj| obj.keys().all(|k| names.contains(&k.as_str())))
}
fn uuid(id: &Value) -> bool {
    let s = text(id);
    s.len() == 36 && uuid::Uuid::parse_str(s).is_ok()
}
fn short(s: &Value) -> bool {
    (1..=100).contains(&text(s).encode_utf16().count())
}
fn send(g: &Game, kind: &str) {
    g.send("room", g.room(), json!({"type":kind}))
}
fn broadcast(g: &Game, message: &Value) {
    g.send(
        "room",
        g.room(),
        json!({"type":"message","message":message}),
    )
}
fn pending(g: &Game, id: i64) -> Result<bool> {
    Ok(g.db.query_row("SELECT EXISTS(SELECT 1 FROM core_roulette_outcomes WHERE character_id=? AND resolution IS NULL)",[id],|r|r.get(0))?)
}
struct Hero {
    row: Value,
    sheet: Value,
    rules: Value,
}
impl Hero {
    fn new(g: &Game, world: &World, row: Value) -> Result<Self> {
        let link = links::read(g.db, n(&row["id"]))?.unwrap_or_default();
        let sheet = group::sheet(&row);
        let rules = world.rules(&row, &sheet, &link, None)?;
        Ok(Self { row, sheet, rules })
    }
    fn id(&self) -> i64 {
        n(&self.row["id"])
    }
    fn definition(&self) -> &Value {
        &self.rules["sheetDefinition"]
    }
    fn count(&self, key: &str, max: i64) -> Option<i64> {
        rules::count(self.definition(), &self.sheet, key, max)
    }
    fn core(&self) -> bool {
        self.rules["context"].is_null() || self.rules["context"]["profile"] == "core"
    }
    fn uses(&self, key: &str, mechanic: &str) -> bool {
        self.rules["context"].is_null() || self.rules["mechanics"][key] == mechanic
    }
    fn roulette(&self) -> bool {
        self.row["system"] == "outgunned"
            && self.core()
            && self.uses("end-of-hero", "death-roulette")
    }
    fn save(&mut self, g: &Game) -> Result<()> {
        let changed=g.db.execute("UPDATE characters SET sheet_json=?, updated_at=strftime('%Y-%m-%d %H:%M:%f','now') WHERE id=? AND sheet_json=? AND owner_account_id IS ?",params![self.sheet.to_string(),self.id(),self.row["sheet_json"].as_str(),self.row["owner_account_id"].as_i64()])?;
        if changed == 0 {
            return Err(conflict(
                "The Hero’s sheet changed. Review it and try again.",
            ));
        }
        self.row["sheet_json"] = json!(self.sheet.to_string());
        Ok(())
    }
}
fn accessible(g: &Game, id: i64) -> Result<Option<Value>> {
    if let Some(ref role) = g.role(g.room())?
        && characters::visible(g, g.room(), id, role, true)?
    {
        Ok(Some(characters::row(g, id)?))
    } else {
        Ok(None)
    }
}
fn party(g: &Game, world: &World) -> Result<Vec<Hero>> {
    let mut roster = vec![];
    for row in api::rows(
        g.db,
        "SELECT c.*,o.check_id AS pending FROM memberships m
 JOIN characters c ON c.id=m.active_character_id AND c.owner_account_id=m.account_id
 LEFT JOIN core_roulette_outcomes o ON o.character_id=c.id AND o.resolution IS NULL
 WHERE m.room_id=? AND c.system=? AND c.creation_json IS NULL ORDER BY c.name,c.id",
        params![g.room(), world.def["id"].as_str()],
    )? {
        let link = links::read(g.db, n(&row["id"]))?.unwrap_or_default();
        if world.admission(&row, &link).is_some() {
            continue;
        }
        let hero = Hero::new(g, world, row)?;
        if rules::party_member(&hero.rules, &hero.sheet) {
            roster.push(hero)
        }
    }
    Ok(roster)
}
fn heat_status(g: &mut Game) -> Result<Value> {
    let enabled = g.feature(g.room(), "core-mission-heat", true)?;
    Ok(rules::heat::status(
        &group::stored(g.db, g.room())?.0,
        enabled,
    ))
}

fn validate(g: &Game, kind: &str, value: &Value) -> Result<Value> {
    let result = g.invoke("coreValidate", &json!({"kind":kind,"value":value}))?;
    result
        .get("data")
        .cloned()
        .ok_or_else(|| bad(result["error"].as_str().unwrap_or("Invalid request.")))
}
fn input(g: &Game, kind: &str, msg: &str) -> Result<Value> {
    validate(g, kind, g.body()).map_err(|e| if api::is_rejection(&e) { bad(msg) } else { e })
}
fn stored(g: &Game, kind: &str, value: &Value, default: Value) -> Result<Value> {
    if value.is_null() {
        return Ok(default);
    }
    match validate(g, kind, value) {
        Err(e) if api::is_rejection(&e) => Ok(default),
        other => other,
    }
}
fn page(g: &mut Game, msg: &'static str) -> Result<(World, bool)> {
    let p = group::Page::for_reader(g, || missing("Group page not found.")).map_err(|e| {
        if api::is_rejection(&e) {
            missing(msg)
        } else {
            e
        }
    })?;
    if !p.core {
        return Err(missing(msg));
    }
    Ok((World::new(g)?, p.gm))
}
fn ready(g: &Game, world: &World) -> Result<Vec<Hero>> {
    Ok(party(g, world)?
        .into_iter()
        .filter(|h| h.row["pending"].is_null())
        .collect())
}
fn actor(g: &Game, world: &World) -> Result<Option<Hero>> {
    Ok(ready(g, world)?
        .into_iter()
        .find(|h| h.row["owner_account_id"] == g.user.id))
}
fn recover_party(g: &Game, heroes: &mut [Hero]) -> Result<Vec<(Value, i64)>> {
    let mut recovered = vec![];
    for h in heroes {
        if let Some(loss) = h.count("gritLost", 12).filter(|v| *v > 0) {
            h.sheet["gritLost"] = json!(0);
            h.save(g)?;
            recovered.push((h.row.clone(), loss))
        }
    }
    Ok(recovered)
}
