use super::*;
fn position(scene: &Value, id: i64) -> Option<usize> {
    list(&scene["heroes"]).iter().position(|h| h["id"] == id)
}
fn condition(h: &Hero, key: &str) -> Option<String> {
    rules::conditions(h.definition())
        .find(|f| f["key"] == key && h.sheet[key] == true)
        .map(|f| text(&f["label"]).to_owned())
}
pub(super) fn spend(scene: &mut Value, i: usize, kind: &str, note: &str) -> Result<()> {
    let actor = &mut scene["heroes"][i];
    let mut action = json!({"kind":kind});
    if !note.is_empty() {
        action["detail"] = json!(note)
    }
    actor["actions"]
        .as_array_mut()
        .context("Missing Time-Out actions")?
        .push(action);
    actor["remaining"] = json!(n(&actor["remaining"]) - 1);
    Ok(())
}
fn ask(scene: &mut Value, state: &Value, h: &Hero, b: &Value) -> Result<()> {
    let key = text(&b["condition"]);
    let listener = n(&b["listenerId"]);
    let label = condition(h, key)
        .filter(|_| needs_listener(key) && listener != h.id() && can_act(scene, listener))
        .ok_or_else(|| conflict("Choose a marked Condition and another Hero with an action."))?;
    if let Some(msg) = blocked(state, h.id(), key) {
        return Err(conflict(msg));
    }
    let mut pending = list(&scene["confidences"]).to_vec();
    if pending.iter().any(|v| v["speakerId"] == h.id()) {
        return Err(conflict("This Hero already invited a listener."));
    }
    pending.push(json!({"id":uuid::Uuid::new_v4().to_string(),"speakerId":h.id(),"listenerId":listener,"condition":key,"label":label}));
    scene["confidences"] = Value::Array(pending);
    Ok(())
}
fn answer(
    g: &Game,
    scene: &mut Value,
    state: &mut Value,
    roster: &mut [Hero],
    b: &Value,
    i: usize,
) -> Result<Option<Value>> {
    let listener = &scene["heroes"][i];
    let mut pending = list(&scene["confidences"]).to_vec();
    let k = pending
        .iter()
        .position(|v| v["id"] == b["id"] && v["listenerId"] == listener["id"])
        .ok_or_else(|| reject(403, "Only the invited Hero can answer."))?;
    let pair = pending.remove(k);
    let mut changed = None;
    if b["accept"] == true {
        let id = n(&pair["speakerId"]);
        let key = text(&pair["condition"]);
        let stale = || conflict("The Hero’s recovery needs changed.");
        let speaker = position(scene, id)
            .filter(|_| can_act(scene, id))
            .ok_or_else(stale)?;
        let target = roster
            .iter_mut()
            .find(|h| h.id() == id && h.sheet[key] == true)
            .ok_or_else(stale)?;
        heal(g, state, target, key, true)?;
        changed = Some(target.row.clone());
        let detail = format!(
            "Confided in {} and cleared {}.",
            text(&listener["name"]),
            text(&pair["label"])
        );
        spend(scene, speaker, "heal", &detail)?;
        spend(
            scene,
            i,
            "heal",
            &format!("Listened to {}.", text(&target.row["name"])),
        )?;
    }
    scene["confidences"] = Value::Array(pending);
    Ok(changed)
}
fn clear(
    g: &Game,
    scene: &mut Value,
    state: &mut Value,
    roster: &mut [Hero],
    b: &Value,
    i: usize,
) -> Result<Value> {
    let key = text(&b["condition"]);
    let invalid = || conflict("Choose a marked Condition on a participating Hero.");
    let h = roster
        .iter_mut()
        .find(|h| b["targetId"] == h.id() && in_scene(scene, h.id()))
        .ok_or_else(invalid)?;
    let label = condition(h, key).ok_or_else(invalid)?;
    if rolled(key).is_some() {
        return Err(conflict("This Condition needs a Healing roll."));
    }
    if needs_listener(key) {
        return Err(conflict(
            "This Condition needs two Heroes to spend an action together.",
        ));
    }
    if rest(key) && scene["heroes"][i]["id"] != h.id() {
        return Err(conflict("This recovery uses the affected Hero’s action."));
    }
    heal(g, state, h, key, true)?;
    spend(
        scene,
        i,
        "heal",
        &format!("{} cleared {label}", text(&h.row["name"])),
    )?;
    Ok(h.row.clone())
}
pub(super) fn apply(
    g: &Game,
    world: &World,
    scene: &mut Value,
    state: &mut Value,
    roster: &mut [Hero],
    b: &Value,
    files: &mut Batch,
) -> Result<Option<Value>> {
    let denied = || {
        reject(
            403,
            "Only a participating Hero’s player can take their actions.",
        )
    };
    let hero = roster
        .iter_mut()
        .find(|h| h.row["owner_account_id"] == g.user.id)
        .ok_or_else(denied)?;
    let i = position(scene, hero.id()).ok_or_else(denied)?;
    let op = text(&b["type"]);
    if op == "vote" {
        if scene["showdown"] == true {
            return Err(conflict("A Showdown Time-Out cannot be extended."));
        }
        scene["heroes"][i]["extend"] = b["agree"].clone();
        return Ok(None);
    }
    if scene["heroes"][i]["remaining"] == 0 {
        return Err(conflict("This Hero has no actions left in this Time-Out."));
    }
    match op {
        "pass" => scene["heroes"][i]["remaining"] = json!(0),
        "fix-object" => {
            let name = scene["heroes"][i]["name"].clone();
            let job = scene["repairs"]
                .as_array_mut()
                .into_iter()
                .flatten()
                .find(|j| {
                    j["id"] == b["id"] && j["repairedBy"].is_null() && j["difficulty"].is_null()
                })
                .ok_or_else(|| conflict("Choose an open object repair that needs no roll."))?;
            job["repairedBy"] = name.clone();
            let note = format!("{} repaired {}.", text(&name), text(&job["name"]));
            spend(scene, i, "fix", &note)?;
        }
        "ask-to-confide" => ask(scene, state, hero, b)?,
        "answer-confide" => return answer(g, scene, state, roster, b, i),
        "heal" => return Ok(Some(clear(g, scene, state, roster, b, i)?)),
        _ if (matches!(op, "buy" | "sell") || b["kind"] == "shop") && scene["shop"].is_null() => {
            return Err(conflict("The Director needs to open access to a seller."));
        }
        "buy" | "sell" => {
            let detail = if op == "buy" {
                shopping::buy(g, world, hero, &scene["shop"], b)?
            } else {
                shopping::sell(g, world, hero, &mut scene["shop"], b, files)?
            };
            spend(scene, i, "shop", &detail)?;
            return Ok(Some(hero.row.clone()));
        }
        _ => spend(scene, i, text(&b["kind"]), text(&b["detail"]))?,
    }
    Ok(None)
}
