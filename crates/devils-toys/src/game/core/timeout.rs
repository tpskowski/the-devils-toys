//! A Time-Out is stored separately from the mission. The request must name
//! both its id and revision after creation. Keep all scene, roster, shop,
//! portrait and mission edits in the same write transaction.
use super::*;
use crate::uploads::{self, Batch};
mod action;
mod director;
pub(super) mod roll;
mod view;
fn saved(g: &Game) -> Result<Value> {
    let data: Option<String> =
        g.db.query_row(
            "SELECT state_json FROM core_time_outs WHERE room_id=?",
            [g.room()],
            |r| r.get(0),
        )
        .optional()?;
    Ok(match data {
        Some(s) => serde_json::from_str(&s)?,
        None => json!({"scene":null,"usedShots":[]}),
    })
}
fn save(g: &Game, state: &Value) -> Result<()> {
    g.db.execute("INSERT INTO core_time_outs(room_id,state_json) VALUES(?,?) ON CONFLICT(room_id) DO UPDATE SET state_json=excluded.state_json",params![g.room(),state.to_string()])?;
    Ok(())
}
fn blocked(state: &Value, id: i64, key: &str) -> Option<&'static str> {
    let day = &state["recoveries"][id.to_string()];
    if n(&day["cleared"]) >= 2 {
        Some("That Hero has already cleared two Conditions today.")
    } else if list(&day["failed"]).iter().any(|v| v == key) {
        Some("Wait until the next day to try clearing that Condition again.")
    } else {
        None
    }
}
fn heal(g: &Game, state: &mut Value, h: &mut Hero, key: &str, success: bool) -> Result<()> {
    if let Some(msg) = blocked(state, h.id(), key) {
        return Err(conflict(msg));
    }
    let current = &mut state["recoveries"][h.id().to_string()];
    if current.is_null() {
        *current = json!({"cleared":0,"failed":[]})
    }
    if success {
        current["cleared"] = json!(n(&current["cleared"]) + 1);
        h.sheet[key] = json!(false);
        h.save(g)?
    } else {
        current["failed"]
            .as_array_mut()
            .context("Missing failed recovery ledger")?
            .push(json!(key))
    }
    Ok(())
}
fn day(state: &mut Value) {
    state["recoveryDay"] = json!(state["recoveryDay"].as_i64().unwrap_or(1) + 1);
    state["recoveries"] = json!({});
}
fn needs_listener(key: &str) -> bool {
    matches!(key, "scared" | "disheartened")
}
fn rest(key: &str) -> bool {
    matches!(key, "nervous" | "distracted" | "angry" | "confused")
}
fn rolled(key: &str) -> Option<(&'static str, &'static str)> {
    match key {
        "hurt" => Some(("focus", "critical")),
        "like-a-fool" => Some(("smooth", "critical")),
        "broken" => Some(("focus", "extreme")),
        _ => None,
    }
}
fn in_scene(scene: &Value, id: i64) -> bool {
    list(&scene["heroes"]).iter().any(|h| h["id"] == id)
}
fn can_act(scene: &Value, id: i64) -> bool {
    list(&scene["heroes"])
        .iter()
        .any(|h| h["id"] == id && n(&h["remaining"]) > 0)
}
fn current(scene: &mut Value, roster: &[Hero]) {
    if !scene.is_object() {
        return;
    }
    let heroes = list(&scene["heroes"])
        .iter()
        .filter_map(|v| {
            let h = roster.iter().find(|h| v["id"] == h.id())?;
            let mut v = v.clone();
            v["name"] = h.row["name"].clone();
            Some(v)
        })
        .collect::<Vec<_>>();
    scene["heroes"] = Value::Array(heroes);
    if let Some(pairs) = scene.get("confidences") {
        scene["confidences"] = Value::Array(
            list(pairs)
                .iter()
                .filter(|pair| {
                    let id = n(&pair["speakerId"]);
                    can_act(scene, id)
                        && can_act(scene, n(&pair["listenerId"]))
                        && roster
                            .iter()
                            .any(|h| h.id() == id && h.sheet[text(&pair["condition"])] == true)
                })
                .cloned()
                .collect(),
        );
    }
}
fn begin(
    g: &mut Game,
    roster: &mut [Hero],
    state: &mut Value,
    b: &Value,
    gm: bool,
) -> Result<Vec<Value>> {
    if !gm {
        return Err(reject(403, "The Director calls a Time-Out."));
    }
    if !state["scene"].is_null() {
        return Err(conflict("A Time-Out is already underway."));
    }
    if roster.is_empty() {
        return Err(conflict("The party needs an active Core Hero."));
    }
    let (mut group, _, _) = group::stored(g.db, g.room())?;
    let shot = text(&group["shot"]).trim();
    if !shot.is_empty() {
        let key = json!(
            json!([
                text(&group["mission"]).trim().to_lowercase(),
                shot.to_lowercase()
            ])
            .to_string()
        );
        let used = state["usedShots"]
            .as_array_mut()
            .context("Invalid saved shots")?;
        if used.contains(&key) {
            return Err(conflict("This Shot already had a Time-Out."));
        }
        used.push(key)
    }
    if b["newDay"] == true {
        day(state)
    }
    let heroes = roster
        .iter()
        .map(
            |h| json!({"id":h.id(),"name":h.row["name"],"actions":[],"remaining":2,"extend":false}),
        )
        .collect::<Vec<_>>();
    let showdown = b["showdown"] == true || heat_status(g)?["locked"] == true;
    state["scene"] = json!({"id":uuid::Uuid::new_v4().to_string(),"revision":0,"shot":shot,"showdown":showdown,"allowance":2,"heroes":heroes});
    let mut rows = recover_party(g, roster)?
        .into_iter()
        .map(|v| v.0)
        .collect::<Vec<_>>();
    supporting::recover_roster(g, &mut group)?;
    feats::deliver(g, roster, &mut state["scene"], &mut rows)?;
    Ok(rows)
}
fn finish(
    g: &mut Game,
    world: &World,
    scene: &mut Value,
    gm: bool,
    extend: bool,
) -> Result<Vec<Value>> {
    if !gm {
        return Err(reject(403, "The Director resolves the end of a Time-Out."));
    }
    let heroes = list(&scene["heroes"]);
    if heroes.iter().any(|v| v["remaining"] != 0) {
        return Err(conflict(
            "Each Hero must use or pass on their remaining actions first.",
        ));
    }
    if !extend {
        *scene = Value::Null;
        return Ok(vec![]);
    }
    if scene["showdown"] == true || heroes.is_empty() || heroes.iter().any(|v| v["extend"] != true)
    {
        return Err(conflict(
            "The full party must agree to extend, and a Showdown Time-Out cannot be extended.",
        ));
    }
    let changed = heat::raise(
        g,
        world,
        "delay",
        rules::heat::Options {
            allow_unstarted: true,
            ..Default::default()
        },
    )?;
    for h in scene["heroes"].as_array_mut().into_iter().flatten() {
        h["remaining"] = json!(1);
        h["extend"] = json!(false)
    }
    scene["allowance"] = json!(n(&scene["allowance"]) + 1);
    Ok(changed)
}
fn change(
    g: &mut Game,
    world: &World,
    b: &Value,
    gm: bool,
    files: &mut Batch,
) -> Result<Vec<Value>> {
    let mut state = saved(g)?;
    let mut roster = ready(g, world)?;
    let op = text(&b["type"]);
    let changed = if op == "start" {
        begin(g, &mut roster, &mut state, b, gm)?
    } else {
        let mut scene = state["scene"].take();
        current(&mut scene, &roster);
        if scene.is_null() || scene["id"] != b["sceneId"] || scene["revision"] != b["revision"] {
            return Err(conflict(
                "The Time-Out changed. Review the current scene and try again.",
            ));
        }
        let mut changed = vec![];
        match op {
            "extend" | "end" => changed = finish(g, world, &mut scene, gm, op == "extend")?,
            "new-recovery-day" => {
                if !gm {
                    return Err(reject(403, "Only the Director advances the recovery day."));
                }
                day(&mut state);
                scene["confidences"] = json!([])
            }
            "add-repair"
            | "remove-repair"
            | "price-personal-ride"
            | "authorize-ride-sale"
            | "withdraw-ride-sale"
            | "set-shop"
            | "add-shop-offer"
            | "remove-shop-offer" => director::apply(g, world, &mut scene, &roster, b, gm)?,
            _ => {
                if let Some(row) =
                    action::apply(g, world, &mut scene, &mut state, &mut roster, b, files)?
                {
                    changed.push(row)
                }
            }
        }
        if scene.is_object() {
            scene["revision"] = json!(n(&scene["revision"]) + 1)
        }
        state["scene"] = scene;
        changed
    };
    save(g, &state)?;
    Ok(changed)
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let (world, gm) = page(g, "Core Time-Out is unavailable here.")?;
    if g.method() == "POST" {
        let b = input(g, "timeout", "Choose a valid Time-Out action.")?;
        let req = Request {
            config: g.r.config,
            db: g.r.db,
            data: g.r.data,
        };
        let rows = uploads::edit(&req, |files| change(g, &world, &b, gm, files))?;
        for row in rows {
            characters::changed(g, &row)?
        }
        if b["type"] == "extend" {
            send(g, ServerEvent::EncountersUpdated)
        }
        send(g, ServerEvent::GroupUpdated);
    }
    view::read(g, &world, gm)
}
