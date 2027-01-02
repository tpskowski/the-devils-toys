//! Pending rolls live on the application thread, in insertion order per
//! room. Only the owning player or an eligible Director can advance a token.
//! No database state or events are committed until a roll can finish.
use super::*;
use combat::Field;
use rules::difficulty as d;
use std::collections::HashMap;
use uuid::Uuid;
mod keep;
mod protection;
pub(super) use protection::protect;
mod start;
pub(in crate::game) use start::begin;

const LIFETIME: i64 = 180_000;
const AUTO: &str = "Automatically kept after 180 seconds";
const GONE: &str = "This roll is no longer available to keep.";
fn now() -> i64 {
    (time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64
}
pub(crate) struct Alarm {
    room: i64,
    account: i64,
    token: String,
    expires: i64,
}
impl Alarm {
    pub fn current(&self, rolls: &PendingRolls) -> bool {
        rolls.get(self.room, self.account)["token"] == self.token
    }
    pub fn delay(&self) -> u64 {
        (self.expires - now()).max(0) as u64
    }
}
#[derive(Default)]
pub(crate) struct PendingRolls {
    rooms: HashMap<i64, Vec<Value>>,
    pub alarms: Vec<Alarm>,
}
impl PendingRolls {
    pub fn has_private(&self, room: i64) -> bool {
        self.all(room).iter().any(|roll| roll["private"] == true)
    }
    fn all(&self, room: i64) -> &[Value] {
        self.rooms.get(&room).map(Vec::as_slice).unwrap_or_default()
    }
    fn get(&self, room: i64, account: i64) -> &Value {
        self.all(room)
            .iter()
            .find(|v| v["accountId"] == account)
            .unwrap_or(&Value::Null)
    }
    fn update(&mut self, roll: Value) {
        let room = n(&roll["roomId"]);
        let rows = self.rooms.entry(room).or_default();
        if let Some(slot) = rows
            .iter_mut()
            .find(|v| v["accountId"] == roll["accountId"])
        {
            *slot = roll
        } else {
            rows.push(roll)
        }
    }
    fn start(&mut self, roll: Value) {
        self.alarms.push(Alarm {
            room: n(&roll["roomId"]),
            account: n(&roll["accountId"]),
            token: text(&roll["token"]).to_owned(),
            expires: n(&roll["expires"]),
        });
        self.update(roll)
    }
    fn close(&mut self, room: i64, token: &Value) -> bool {
        let Some(rows) = self.rooms.get_mut(&room) else {
            return false;
        };
        let before = rows.len();
        rows.retain(|v| v["token"] != *token);
        let removed = before != rows.len();
        if rows.is_empty() {
            self.rooms.remove(&room);
        }
        removed
    }
}
fn pending<'a>(g: &'a Game) -> &'a Value {
    g.registry.rolls.get(g.room(), g.user.id)
}
fn waiting(v: &Value) -> bool {
    v["protectionRequest"].is_string() || n(&v["protectionReceived"]) > 0
}
fn deliver(g: &Game, roll: &Value, event: Value) {
    if roll["private"] != true {
        g.send("room", g.room(), event)
    } else {
        g.send_to(n(&roll["accountId"]), g.room(), event.clone());
        if roll["privateToRoller"] != true {
            g.send("gm", g.room(), event)
        }
    }
}
fn publish(g: &Game, roll: &Value, closed: &Value) {
    let event = json!(devils_contracts::ServerEvent::MatchingRollsChanged {
        room_id: g.room(),
        closed_token: closed.as_str().map(str::to_owned)
    });
    deliver(g, roll, event)
}
fn merge(to: &mut Value, other: Value) {
    if let (Some(obj), Value::Object(attrs)) = (to.as_object_mut(), other) {
        obj.extend(attrs)
    }
}
fn strip(v: &mut Value, keys: &[&str]) {
    if let Some(obj) = v.as_object_mut() {
        for k in keys {
            obj.remove(*k);
        }
    }
}
fn assess(roll: &Value, kind: &Value) -> Value {
    kind.as_str()
        .map(|k| d::assess(&roll["result"], k))
        .unwrap_or_default()
}
fn protected(roll: &Value, base: &Value) -> Value {
    if base.is_object() {
        d::protect(base, n(&roll["protectionReceived"]))
    } else {
        Value::Null
    }
}
pub(super) fn list_pending(g: &Game) -> Result<Output> {
    let gm = g.member()? == "gm";
    let time = now();
    let mut rolls = vec![];
    for r in g.registry.rolls.all(g.room()) {
        if n(&r["expires"]) <= time
            || r["private"] == true
                && r["accountId"] != g.user.id
                && (r["privateToRoller"] == true || !gm)
        {
            continue;
        }
        // List only public pool state and the viewer's permitted actions.
        rolls.push(devils_contracts::PendingMatchingResult {
            result: serde::Deserialize::deserialize(&r["result"])?,
            turn: serde::Deserialize::deserialize(&r["turn"])?,
            token: text(&r["token"]).to_owned(),
            account_id: n(&r["accountId"]),
            display_name: text(&r["displayName"]).to_owned(),
            pool: serde::Deserialize::deserialize(&r["pool"])?,
            moves: if waiting(r) {
                vec![]
            } else {
                serde::Deserialize::deserialize(&r["moves"])?
            },
            expires_at: n(&r["expires"]),
            gamble: r["gamble"] == true,
            assessment: r["difficulty"]
                .is_string()
                .then(|| protected(r, &assess(r, &r["difficulty"]))),
        });
    }
    Ok(Output::ok(json!({"rolls":rolls})))
}

fn describe_attack(
    g: &Game,
    hero: Option<&Hero>,
    progress: &mut Value,
    roll: &Value,
) -> Result<()> {
    let a = &roll["attack"];
    if a.is_object() {
        if let Some(h) = hero
            && let Some(feats) = h.combat_feats(g, a, &roll["result"])?
        {
            progress["combatFeats"] = feats
        }
        progress["attackTarget"] =
            json!({"id":a["targetId"],"name":a["targetName"],"defenseDifficulty":a["defense"]});
    }
    Ok(())
}
pub(super) fn panel(g: &mut Game) -> Result<Output> {
    g.member()?;
    let world = World::new(g)?;
    let character = combat::active(g, &world, g.user.id)?;
    let hero = character.as_ref().and_then(Hero::options);
    let core = group::core(&world.def, &world.state);
    let mut response = json!({"hero":hero,"corePlanB":core&&g.feature(g.room(), devils_contracts::SystemRuleFeature::PlanB)?,"targets":[],"reactionTargets":[]});
    if let Some(h) = character.as_ref().filter(|_| hero.is_some()) {
        let ready = core && h.sheet["left-for-dead"] != true;
        if ready {
            let weapons = h.weapons(g, &world)?;
            response["hero"]["jamWeapons"] = Value::Array(
                weapons
                    .iter()
                    .filter(|w| w["jam"] == true)
                    .map(|w| api::select(w, &["index", "label", "ammo"]))
                    .collect(),
            );
            response["hero"]["weapons"] = Value::Array(weapons);
        }
        if core {
            merge(&mut response, timeout::roll::options(g, &world)?);
            let order = chase::roll::active(g, &world)?;
            if order.is_object() {
                response["chase"] = api::select(
                    &order,
                    &[
                        "id",
                        "name",
                        "turn",
                        "actionTurn",
                        "modifier",
                        "gamble",
                        "special",
                        "ignoresNervous",
                    ],
                )
            }
        }
        Field::new(g, &world, g.user.id, h.id())?.describe(g, &world, &mut response, ready)?;
    }
    let r = pending(g);
    if n(&r["expires"]) > now() && waiting(r) {
        let mut v = r["result"].clone();
        merge(
            &mut v,
            api::select(r, &["pool", "moves", "gamble", "dangerous"]),
        );
        v["nextToken"] = r["token"].clone();
        v["expiresAt"] = r["expires"].clone();
        v["dangerHero"] = r["gritHero"]["name"].clone();
        if r["selfGamble"] == true {
            v["gambleHero"] = r["gritHero"]["name"].clone()
        }
        v["assessment"] = assess(r, &r["attack"]["reactionDifficulty"]);
        v["encounterReaction"] = json!(true);
        v["protection"] = json!(true);
        describe_attack(g, character.as_ref(), &mut v, r)?;
        response["pendingProtection"] = v
    }
    Ok(Output::ok(response))
}

fn account(db: &Connection, id: i64) -> Result<Option<Account>> {
    Ok(db
        .query_row(
            "SELECT id,username,is_admin,account_role FROM accounts WHERE id=?",
            [id],
            auth::account,
        )
        .optional()?)
}
// Use the roller's seat, character, display name and dice appearance for
// Director decisions, after checking the caller's authority on every entry.
fn roller(g: &mut Game, caller: &str, id: &Value, action: &str) -> Result<bool> {
    let Some(other) = id.as_i64().filter(|v| *v != g.user.id) else {
        return Ok(false);
    };
    if caller != "gm" {
        return Err(reject(
            403,
            format!("Only the roller or Director can {action}."),
        ));
    }
    g.user = account(g.db, other)?.ok_or_else(|| missing("Roller not found."))?;
    Ok(true)
}
pub(super) fn keep(g: &mut Game) -> Result<Output> {
    let caller = g.member()?;
    let body = validate(g, "keep", g.body())?;
    let delegated = roller(g, &caller, &body["rollerId"], "keep this result")?;
    let role = g
        .role(g.room())?
        .ok_or_else(|| missing("Roller not found."))?;
    let r = pending(g);
    if r["token"] != body["token"]
        || n(&r["expires"]) <= now()
        || delegated && r["privateToRoller"] == true
    {
        return Err(conflict(GONE));
    }
    keep::resolve(g, &role, r.clone(), body, false)
}
pub(crate) fn auto_keep(engine: &Engine, registry: &mut Registry, alarm: Alarm) -> Result<()> {
    let roll = registry.rolls.get(alarm.room, alarm.account).clone();
    if roll["token"] != alarm.token {
        return Ok(());
    }
    let data = json!({"params":{"roomId":alarm.room.to_string()}});
    let Some(user) = account(&engine.db, alarm.account)? else {
        registry.rolls.close(alarm.room, &roll["token"]);
        return Ok(());
    };
    let mut g = Game {
        r: Request {
            config: &engine.config,
            db: &engine.db,
            data: &data,
        },
        user,
        engine,
        registry,
        preview: None,
    };
    let result = (|| {
        let Some(role) = g.role(alarm.room)? else {
            return Ok(());
        };
        for defaults in [true, false] {
            let body = json!({"token":alarm.token,"useDefaults":defaults});
            let response = api::finish(keep::resolve(&mut g, &role, roll.clone(), body, true))?;
            if response.status < 400 {
                return Ok(());
            }
            if !defaults {
                let error: Value = serde_json::from_str(response.body.as_deref().unwrap_or("{}"))?;
                keep::fallback(&g, &roll, &error["error"])?;
            }
        }
        Ok(())
    })();
    if g.registry.rolls.close(alarm.room, &roll["token"]) {
        publish(&g, &roll, &roll["token"])
    }
    result
}

fn write(g: &Game, entry: &Value, label: &str, result: &Value) -> Result<Value> {
    if entry["private"] == true {
        let mut v = result.clone();
        v["visibility"] = json!(if entry["invisible"] == true {
            "invisible"
        } else {
            "private"
        });
        return chat::record(g, label, &v);
    }
    let score = result["matchingPool"]["label"]
        .as_str()
        .map(String::from)
        .unwrap_or_else(|| result["total"].to_string());
    let body = format!("{label} → {score}");
    g.db.execute("INSERT INTO messages(room_id,account_id,kind,body,detail,matching_result_json) VALUES(?,?,'roll',?,?,?)",params![g.room(),g.user.id,body,text(&result["detail"]),result.get("keptMatchingResult").map(Value::to_string)])?;
    chat::by_id(g, g.db.last_insert_rowid())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replacing_one_token_preserves_order_and_invalidates_old_timer() {
        let mut pending = PendingRolls::default();
        let entry = |room, id, token| json!({"roomId":room,"accountId":id,"token":token,"expires":now()+LIFETIME});
        pending.start(entry(1, 5, "first"));
        pending.start(entry(2, 5, "other"));
        pending.start(entry(1, 3, "ally"));
        pending.start(entry(1, 5, "reroll"));
        assert!(!pending.close(1, &json!("first")));
        assert_eq!(pending.all(1)[0]["token"], "reroll");
        assert_eq!(pending.all(1)[1]["token"], "ally");
        assert_eq!(pending.get(2, 5)["token"], "other");
        assert_eq!(pending.alarms.len(), 4);
        assert!(pending.close(1, &json!("reroll")));
        assert!(pending.close(1, &json!("ally")));
        assert!(!pending.rooms.contains_key(&1));
    }
}
