//! DCC operations use the saved roll as the source of follow-ups. They
//! never re-read a newer weapon bonus when resolving an earlier hit.
use super::*;
use characters::World;
use devils_rules::dcc::{self as rules, attack as combat, check};
use dice::{Roll, Roller};
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use sha2::{Digest, Sha256};
mod attacks;
mod checks;
mod follow;
pub(super) mod level;
mod magic;

pub(super) fn supports(path: &str) -> bool {
    matches!(
        path,
        "/api/rooms/:roomId/characters/:characterId/check"
            | "/api/rooms/:roomId/characters/:characterId/mercurial-effect"
            | "/api/rooms/:roomId/characters/:characterId/cleric-spell"
            | "/api/rooms/:roomId/characters/:characterId/cast-spell"
            | "/api/rooms/:roomId/characters/:characterId/level-up"
            | "/api/rooms/:roomId/characters/:characterId/level-up/hp-roll"
            | "/api/rooms/:roomId/characters/:characterId/weapon-attack"
            | "/api/rooms/:roomId/thief-checks/:messageId/luck"
            | "/api/rooms/:roomId/dcc-attacks/:messageId/:action"
    )
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    match g.resource() {
        "/api/rooms/:roomId/characters/:characterId/mercurial-effect"
        | "/api/rooms/:roomId/characters/:characterId/cleric-spell"
        | "/api/rooms/:roomId/characters/:characterId/cast-spell" => magic::handle(g),
        "/api/rooms/:roomId/characters/:characterId/level-up"
        | "/api/rooms/:roomId/characters/:characterId/level-up/hp-roll" => level::handle(g),
        "/api/rooms/:roomId/thief-checks/:messageId/luck" => checks::luck(g),
        "/api/rooms/:roomId/dcc-attacks/:messageId/:action" => follow::resolve(g),
        path => {
            let is_check = path.ends_with("/check");
            let pc = Pc::owned(g, g.id("characterId"))?;
            let b = g.invoke(
                "dccInput",
                &json!({"kind":if is_check{"check"}else{"attack"},"body":g.body()}),
            )?;
            if is_check {
                checks::roll(g, pc, &b)
            } else {
                attacks::roll(g, pc, &b)
            }
        }
    }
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
struct Pc {
    world: World,
    row: Value,
    sheet: Value,
    role: String,
    id: i64,
}
impl Pc {
    fn owned(g: &mut Game, id: i64) -> Result<Self> {
        Self::load(g, id, true, "Character unavailable.")
    }
    fn load(g: &mut Game, id: i64, owner: bool, msg: &'static str) -> Result<Self> {
        let unavailable = || missing(msg);
        let role = g.role(g.room())?.ok_or_else(unavailable)?;
        if !characters::visible(g, g.room(), id, &role, true)? {
            return Err(unavailable());
        }
        let row = characters::row(g, id)?;
        if owner && row["owner_account_id"] != g.user.id {
            return Err(unavailable());
        }
        let world = World::new(g)?;
        let sheet = world.sheet(g, &row, &links::read(g.db, id)?.unwrap_or_default())?;
        Ok(Self {
            world,
            row,
            sheet,
            role,
            id,
        })
    }
    fn rules(&self) -> &Value {
        &self.world.def["dccAdvancement"]
    }
    fn name(&self) -> &str {
        text(&self.row["name"])
    }
    fn guard(&self) -> Result<Value> {
        let hash = Sha256::digest(serde_json::to_vec(&(
            self.id,
            self.name(),
            &self.sheet,
            self.rules(),
        ))?);
        Ok(json!(hash[..]))
    }
    fn update(
        &self,
        g: &mut Game,
        patch: Value,
        write: impl FnOnce(&Connection) -> Result<()>,
    ) -> Result<Value> {
        characters::update(
            g,
            &self.world,
            &self.role,
            self.id,
            json!({"sheetPatch":patch,"expectedSheetJson":self.row["sheet_json"]}),
            write,
        )
    }
}
#[derive(Copy, Clone)]
struct Writer {
    room: i64,
    account: i64,
}
impl Writer {
    fn new(g: &Game) -> Self {
        Self {
            room: g.room(),
            account: g.user.id,
        }
    }
    fn save(
        &self,
        db: &Connection,
        body: &str,
        detail: &str,
        attack: Option<&Value>,
        skill: Option<&Value>,
    ) -> Result<i64> {
        db.execute("INSERT INTO messages(room_id,account_id,kind,body,detail,dcc_attack_json,dcc_skill_json) VALUES (?,?,'roll',?,?,?,?)",params![self.room,self.account,body,detail,attack.map(Value::to_string),skill.map(Value::to_string)])?;
        Ok(db.last_insert_rowid())
    }
}
fn animations<'a>(
    g: &Game,
    roller: &Roller,
    rolls: impl IntoIterator<Item = &'a Roll>,
) -> Result<Vec<Value>> {
    roller.finish(g)?;
    let mut result = vec![];
    for roll in rolls {
        if let Some(a) = roller.animation(g, roll, None)? {
            result.push(a)
        }
    }
    Ok(result)
}
fn reply(g: &Game, ids: &[i64], animations: Vec<Value>, multi: bool) -> Result<Output> {
    let messages = ids
        .iter()
        .map(|&id| chat::by_id(g, id))
        .collect::<Result<Vec<_>>>()?;
    for message in &messages {
        g.send(
            "room",
            g.room(),
            json!({"type":"message","message":message}),
        )
    }
    dice::animate(g, "room", &animations);
    let mut data = json!({"message":messages.first(),"diceAnimations":animations});
    if multi {
        data["messages"] = Value::Array(messages)
    }
    Ok(Output::ok(data))
}
