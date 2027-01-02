//! Resolve rolls against the current scene. A prompt can outlive an action,
//! the whole Time-Out, or a failed recovery's daily restriction.
use super::*;
use rules::difficulty::assess;

fn participants<'a>(roster: &'a [Hero], scene: &Value) -> Vec<&'a Hero> {
    roster.iter().filter(|h| in_scene(scene, h.id())).collect()
}
pub(in crate::game::core) fn options(g: &Game, world: &World) -> Result<Value> {
    let state = saved(g)?;
    let scene = &state["scene"];
    let mut result = json!({});
    if !scene.is_object() {
        return Ok(result);
    }
    let roster = ready(g, world)?;
    let heroes = participants(&roster, scene);
    let Some(actor) = heroes
        .iter()
        .find(|h| h.row["owner_account_id"] == g.user.id && can_act(scene, h.id()))
    else {
        return Ok(result);
    };
    let mut repairs = view::repairs(g, &heroes)?;
    for r in list(&scene["repairs"])
        .iter()
        .filter(|r| r["difficulty"].is_string() && r["repairedBy"].is_null())
    {
        repairs.push(
            json!({"kind":"object","id":r["id"],"name":r["name"],"difficulty":r["difficulty"]}),
        )
    }
    for (key, targets) in [
        ("treatment", supporting::targets(g)?),
        ("heroHealing", view::healing(&state, &heroes, actor.id())),
        ("repair", repairs),
    ] {
        if !targets.is_empty() {
            result[key] = json!({"sceneId":scene["id"],"targets":targets})
        }
    }
    Ok(result)
}

pub(in crate::game::core) fn prepare(
    g: &Game,
    world: &World,
    request: &Value,
    roll: &mut Value,
) -> Result<()> {
    let Some(k) = ["treatment", "heroHealing", "repair"]
        .into_iter()
        .find(|key| request[*key].is_object())
    else {
        return Ok(());
    };
    let input = &request[k];
    let hero = &request["hero"];
    let (attr, skill) = (text(&hero["attribute"]), text(&hero["skill"]));
    let invalid = match k {
        "treatment" => {
            if (attr, skill) != ("focus", "heal") {
                return Err(bad("Use Focus + Heal to treat a Supporting Character."));
            }
            "This treatment target or available Time-Out action changed."
        }
        "repair" => {
            if (attr, skill) != ("focus", "fix") {
                return Err(bad("Use Focus + Fix for this repair."));
            }
            "The repair or available Time-Out action changed."
        }
        _ => "The Condition or available Time-Out action changed.",
    };
    if !group::core(&world.def, &world.state) {
        return Err(conflict(invalid));
    }
    let choices = &options(g, world)?[k];
    let target = list(&choices["targets"])
        .iter()
        .find(|t| {
            choices["sceneId"] == input["sceneId"]
                && match k {
                    "repair" => {
                        t["kind"] == input["target"]["kind"] && t["id"] == input["target"]["id"]
                    }
                    "heroHealing" => {
                        t["id"] == input["targetId"] && t["condition"] == input["condition"]
                    }
                    _ => t["id"] == input["targetId"],
                }
        })
        .ok_or_else(|| conflict(invalid))?;
    let mut out = match k {
        "treatment" => json!({"targetId":target["id"],"name":target["name"]}),
        "repair" => {
            json!({"target":input["target"],"name":target["name"],"difficulty":target["difficulty"].as_str().unwrap_or("critical")})
        }
        _ => {
            if skill != "heal" || target["attribute"] != attr {
                return Err(bad(
                    "Use the prescribed Attribute and Heal for this Condition.",
                ));
            }
            let mut out = target.clone();
            out["day"] = json!(saved(g)?["recoveryDay"].as_i64().unwrap_or(1));
            out
        }
    };
    out["heroId"] = hero["id"].clone();
    out["sceneId"] = input["sceneId"].clone();
    roll[k] = out;
    Ok(())
}

fn repair(
    g: &Game,
    roster: &mut [Hero],
    scene: &mut Value,
    actor: usize,
    order: &Value,
    result: &Value,
) -> Result<(String, Value)> {
    let target = &order["target"];
    if target["kind"] == "object" {
        let name = scene["heroes"][actor]["name"].clone();
        let job = scene["repairs"]
            .as_array_mut()
            .and_then(|v| {
                v.iter_mut().find(|job| {
                    job["id"] == target["id"]
                        && job["repairedBy"].is_null()
                        && job["difficulty"] == order["difficulty"]
                })
            })
            .ok_or_else(|| conflict("The object repair is no longer available."))?;
        let check = assess(result, text(&order["difficulty"]));
        let note = if check["met"] == check["required"] {
            job["repairedBy"] = name.clone();
            format!("{} repaired {}.", text(&name), text(&job["name"]))
        } else {
            format!("Repair of {} failed.", text(&job["name"]))
        };
        return Ok((note, Value::Null));
    }
    let missing = || conflict("The Ride is no longer available or needs no Armor repair.");
    let ride = view::repairs(g, &participants(roster, scene))?
        .into_iter()
        .find(|v| v["kind"] == target["kind"] && v["id"] == target["id"])
        .ok_or_else(missing)?;
    let lost = n(&ride["armorLost"]);
    let pass = |kind| n(&assess(result, kind)["met"]) > 0;
    let restored = lost.min(if pass("impossible") {
        lost
    } else if pass("extreme") {
        2
    } else {
        i64::from(pass("critical"))
    });
    let name = text(&ride["name"]);
    let mut owner = Value::Null;
    if restored == 0 {
        return Ok((format!("Repair of {name} failed."), owner));
    }
    if target["kind"] == "shared" {
        let mut asset = rides::available(g)?
            .into_iter()
            .find(|r| r.id() == target["id"])
            .ok_or_else(missing)?;
        asset.sheet["armor-lost"] = json!(lost - restored);
        rides::store(g, &asset)?;
    } else {
        let h = roster
            .iter_mut()
            .find(|r| r.id() == target["id"])
            .ok_or_else(missing)?;
        h.sheet["ride.armor-lost"] = json!(lost - restored);
        h.save(g)?;
        owner = h.row.clone()
    }
    Ok((format!("{name} recovered {restored} Armor."), owner))
}

pub(in crate::game::core) fn keep(
    g: &Game,
    world: &World,
    roll: &Value,
) -> Result<Option<(String, Value)>> {
    let Some(k) = ["treatment", "heroHealing", "repair"]
        .into_iter()
        .find(|key| roll[*key].is_object())
    else {
        return Ok(None);
    };
    if !group::core(&world.def, &world.state) {
        return Err(conflict("The room no longer uses Core Time-Out rules."));
    }
    let mut state = saved(g)?;
    let mut roster = ready(g, world)?;
    let order = &roll[k];
    let result = &roll["result"];
    let scene = &state["scene"];
    let actor = list(&scene["heroes"]).iter().position(|v| {
        v["id"] == order["heroId"]
            && n(&v["remaining"]) > 0
            && roster
                .iter()
                .any(|h| h.id() == v["id"] && h.row["owner_account_id"] == g.user.id)
    });
    let valid_day =
        k != "heroHealing" || order["day"] == state["recoveryDay"].as_i64().unwrap_or(1);
    let Some(i) = actor.filter(|_| scene["id"] == order["sceneId"] && valid_day) else {
        return Err(conflict(if k == "heroHealing" {
            "The Time-Out, recovery day, or available action changed."
        } else {
            "This Hero no longer has an available Time-Out action."
        }));
    };
    let (note, row) = match k {
        "treatment" => {
            let check = assess(result, "critical");
            (
                supporting::treat(g, &order["targetId"], check["met"] == check["required"])?,
                Value::Null,
            )
        }
        "heroHealing" => {
            let id = n(&order["heroId"]);
            let h = roster
                .iter_mut()
                .find(|h| {
                    h.id() == order["id"]
                        && in_scene(scene, h.id())
                        && view::healing(&state, &[h], id)
                            .iter()
                            .any(|v| v["condition"] == order["condition"])
                })
                .ok_or_else(|| {
                    conflict("This Condition is no longer available for Time-Out recovery.")
                })?;
            let success = n(&assess(result, text(&order["difficulty"]))["met"]) > 0;
            heal(g, &mut state, h, text(&order["condition"]), success)?;
            let label = text(&order["label"]);
            let name = text(&h.row["name"]);
            if success {
                (format!("{name} cleared {label}."), h.row.clone())
            } else {
                (
                    format!("Recovery from {label} failed for {name}."),
                    Value::Null,
                )
            }
        }
        _ => repair(g, &mut roster, &mut state["scene"], i, order, result)?,
    };
    let scene = &mut state["scene"];
    action::spend(scene, i, if k == "repair" { "fix" } else { "heal" }, &note)?;
    scene["revision"] = json!(n(&scene["revision"]) + 1);
    save(g, &state)?;
    Ok(Some((note, row)))
}
