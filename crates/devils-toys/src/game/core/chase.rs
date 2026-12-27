//! Multiple pursuits share the mission ledger, with an independent version
//! on each chase and a projection for older single-chase clients.
use super::*;
use rides::{CHASES, Ride, chases};
use rules::chase as track;
use rules::hero::has;
use std::collections::HashSet;
mod command;
mod damage;
pub(super) mod roll;
mod special;
mod view;

const MIRROR: [&str; 11] = [
    "need",
    "speed",
    "core.chase-filled",
    "core.chase-countdown",
    "core.chase-action-turn",
    "core.chase-minimum-speed",
    "$director.core.chase-need",
    "$director.core.chase-adrenaline",
    "$director.core.chase-hot-3",
    "$director.core.chase-hot-6",
    "$director.core.chase-hot-9",
];
fn remove(v: &mut Value, key: &str) {
    if let Some(o) = v.as_object_mut() {
        o.remove(key);
    }
}
pub(in crate::game) fn preserve(g: &Game, current: &Value, proposed: &mut Value) -> Result<()> {
    remove(proposed, CHASES);
    let scenes = chases(g, current)?;
    if !scenes.is_empty() {
        proposed[CHASES] = current[CHASES].clone();
        if scenes.iter().any(|s| s["result"].is_null()) {
            for key in MIRROR {
                if let Some(v) = current.get(key) {
                    proposed[key] = v.clone()
                } else {
                    remove(proposed, key)
                }
            }
        }
    }
    Ok(())
}
fn primary(scenes: &[Value]) -> Option<&Value> {
    scenes
        .iter()
        .find(|s| s["result"].is_null())
        .or_else(|| scenes.last())
}
fn save(g: &Game, state: &mut Value, scene: Value) -> Result<()> {
    let mut scenes = chases(g, state)?;
    if let Some(prior) = scenes.iter_mut().find(|s| s["id"] == scene["id"]) {
        *prior = scene
    } else {
        scenes.push(scene)
    }
    let current = primary(&scenes).context("Missing chase")?;
    for (i, key) in [
        (1, "speed"),
        (2, "filled"),
        (3, "countdown"),
        (4, "actionTurn"),
        (5, "minimumSpeed"),
        (7, "adrenaline"),
    ] {
        if let Some(v) = current.get(key) {
            state[MIRROR[i]] = v.clone()
        } else {
            remove(state, MIRROR[i])
        }
    }
    let (show, hide) = if current["revealNeed"] == true {
        (0, 6)
    } else {
        (6, 0)
    };
    state[MIRROR[show]] = current["need"].clone();
    remove(state, MIRROR[hide]);
    for (i, b) in [3, 6, 9].into_iter().enumerate() {
        state[MIRROR[8 + i]] = json!(list(&current["hotBoxes"]).contains(&json!(b)))
    }
    let recent = scenes
        .iter()
        .rev()
        .filter(|s| !s["result"].is_null())
        .take(6)
        .map(|s| text(&s["id"]).to_owned())
        .collect::<HashSet<_>>();
    scenes.retain(|s| s["result"].is_null() || recent.contains(text(&s["id"])));
    state[CHASES] = Value::Array(scenes);
    group::store(g.db, g.room(), state)?;
    Ok(())
}
fn moving(s: &Value) -> impl Iterator<Item = &Value> {
    list(&s["rides"]).iter().filter(|r| r["status"].is_null())
}
fn crew(s: &Value, id: &Value) -> Option<usize> {
    list(&s["rides"])
        .iter()
        .position(|r| r["status"].is_null() && r["rideId"] == *id)
}
fn driving(s: &Value, h: &Hero) -> Option<usize> {
    if !s["result"].is_null()
        || !s["rideRescueId"].is_null()
        || s["turn"] != "action"
        || list(&s["rolled"]).contains(&h.row["id"])
        || s["actionSkips"][h.id().to_string()] == s["actionTurn"]
    {
        return None;
    }
    list(&s["rides"])
        .iter()
        .position(|r| r["status"].is_null() && r["driverId"] == h.id())
}
fn obstacle(s: &Value, i: usize) -> bool {
    s["special"]["action"] == "obstacle" && s["special"]["rideId"] == s["rides"][i]["rideId"]
}
fn actor(heroes: &[Hero], account: i64) -> Option<usize> {
    heroes
        .iter()
        .position(|h| h.row["owner_account_id"] == account)
}
fn present(g: &Game, world: &World, s: &Value) -> Result<Vec<Hero>> {
    Ok(ready(g, world)?
        .into_iter()
        .filter(|h| list(&s["heroes"]).contains(&h.row["id"]))
        .collect())
}
pub(super) fn notify(g: &Game, rows: Vec<Value>) -> Result<()> {
    let mut ids = HashSet::new();
    for row in rows {
        if ids.insert(n(&row["id"])) {
            characters::changed(g, &row)?
        }
    }
    send(g, ServerEvent::GroupUpdated);
    Ok(())
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let (world, gm) = page(g, "Core chases are unavailable here.")?;
    if g.method() == "POST" {
        let b = input(g, "chase", "Choose valid chase settings.")?;
        let tx = Transaction::new_unchecked(g.r.db, Immediate)?;
        let rows = command::apply(g, &world, gm, &b)?;
        tx.commit()?;
        notify(g, rows)?;
    }
    view::read(g, &world, gm)
}
