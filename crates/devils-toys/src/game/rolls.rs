//! Ordinary rolls, saving throws, attacks, opposed checks and pushes.
//! A roll never mutates a sheet before all throws are prepared. Matching
//! pools share their own pending state with combat, reactions and chases.
use super::*;
mod crew;
use devils_rules::dice as rules;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
use sha2::{Digest, Sha256};

pub(super) fn supports(data: &Value) -> bool {
    matches!(
        data["resource"].as_str(),
        Some("/api/rooms/:roomId/rolls" | "/api/rooms/:roomId/rolls/:visibility/:messageId/push")
    )
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_default()
}
fn invalid(e: anyhow::Error) -> anyhow::Error {
    bad(e.to_string())
}
fn rules_for(g: &mut Game, custom: &Value) -> Result<(String, Value, Value, bool)> {
    let room = g.room();
    let id: String =
        g.db.query_row("SELECT system FROM rooms WHERE id=?", [room], |r| r.get(0))?;
    let d = &g
        .registry
        .systems(&g.r)?
        .iter()
        .find(|s| s.id == id)
        .context("Missing system")?
        .definition;
    let die = if custom.is_string() {
        d["dice3d"]["dice"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|v| v["id"] == *custom)
            .ok_or_else(|| bad("That die is not declared by this room's system."))?
            .clone()
    } else {
        Value::Null
    };
    let push = if let Some(module) = d["dice"]["save"]["push"]["module"].as_str() {
        composition::modules(g.r.db, d, Some(room))?.contains(module)
    } else {
        false
    };
    Ok((text(d, "name").to_owned(), d["dice"].clone(), die, push))
}
struct Sheet {
    row: Value,
    sheet: Value,
    fields: Vec<Value>,
}
fn sheet(g: &mut Game, role: &str, id: i64) -> Result<Option<Sheet>> {
    if !characters::visible(g, g.room(), id, role, true)? {
        return Ok(None);
    }
    let row = characters::row(g, id)?;
    let world = characters::World::new(g)?;
    let link = links::read(g.db, id)?.unwrap_or_default();
    let sheet = world.sheet(g, &row, &link)?;
    let rules = world.rules(&row, &sheet, &link, None)?;
    let fields = devils_rules::composition::sheets::fields(&rules["sheetDefinition"])
        .cloned()
        .collect();
    Ok(Some(Sheet { row, sheet, fields }))
}
#[derive(Default)]
struct Side {
    sheet: Value,
    penalty: Option<String>,
    name: Option<String>,
}
fn source(g: &mut Game, role: &str, b: &Value, rules: &Value, side: &Value) -> Result<Side> {
    let Some(s) = side.get("source") else {
        return Ok(Side::default());
    };
    if b["check"].is_object() || b["attack"].is_object() {
        return Err(bad("Roll the sheet check separately."));
    }
    let key = text(s, "field");
    if let Some(usage) = s.get("use")
        && !rules["save"]["push"]["excludedUses"][key]
            .as_array()
            .is_some_and(|uses| uses.contains(usage))
    {
        return Err(bad("Choose a listed use of this sheet check."));
    }
    let actor = sheet(g, role, s["characterId"].as_i64().unwrap_or_default())?
        .ok_or_else(|| missing("Character not found."))?;
    let no = || bad("Choose a configured check on the character sheet.");
    let field = actor
        .fields
        .iter()
        .find(|v| v["key"] == key && v["roll"].is_object())
        .ok_or_else(no)?;
    let condition = actor
        .fields
        .iter()
        .find(|v| v["kind"] == "checkbox" && v["key"] == field["roll"]["unfavorableWhen"])
        .ok_or_else(no)?;
    if !rules["save"]["poolLabels"].is_object() {
        return Err(no());
    }
    let rating = actor.sheet[key]
        .as_f64()
        .or_else(|| actor.sheet[key].as_str()?.trim().parse().ok());
    if field["roll"]["label"] != side["label"] || rating != side["target"].as_f64() {
        return Err(reject(
            409,
            "Reopen the check from the sheet to use its current rating.",
        ));
    }
    let penalty =
        (actor.sheet[text(condition, "key")] == true).then(|| text(condition, "label").to_owned());
    Ok(Side {
        sheet: actor.sheet,
        penalty,
        name: Some(text(&actor.row, "name").to_owned()),
    })
}

pub(super) fn active_sheet(g: &mut Game, role: &str, dice: &Value, crew: bool) -> Result<Value> {
    if !crew
        && ![&dice["results"], &dice["skillCheck"]["results"]]
            .into_iter()
            .any(|items| {
                items
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|v| v.get("equalsField").is_some())
            })
    {
        return Ok(Value::Null);
    }
    let id: Option<i64> = g.db.query_row(
        "SELECT active_character_id FROM memberships WHERE room_id=? AND account_id=?",
        [g.room(), g.user.id],
        |r| r.get(0),
    )?;
    if let Some(id) = id
        && let Some(actor) = owned(g, role, id)?
    {
        return Ok(actor.sheet);
    }
    Ok(Value::Null)
}
fn owned(g: &mut Game, role: &str, id: i64) -> Result<Option<Sheet>> {
    let Some(actor) = sheet(g, role, id)? else {
        return Ok(None);
    };
    let world = characters::World::new(g)?;
    Ok((actor.row["owner_account_id"] == g.user.id
        && actor.row["system"] == world.def["id"]
        && actor.row["creation_json"].is_null()
        && world
            .admission(&actor.row, &links::read(g.db, id)?.unwrap_or_default())
            .is_none())
    .then_some(actor))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    if g.resource().ends_with("/push") {
        return push(g);
    }
    let role = g.member()?;
    let mut body = input::parse("roll", g.body())?;
    let crew = crew::read(g, &role, &body)?;
    let modes = [
        "check",
        "attack",
        "save",
        "matchingPool",
        "matchingFollowUp",
    ]
    .iter()
    .filter(|k| body[**k].is_object())
    .count();
    let mut declared = None;
    if let Some(button) = body.get("sheetRoll") {
        let def = g.room_definition()?;
        let entry = def["dice"]["sheetRolls"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|r| r["id"] == button["id"])
            .filter(|_| {
                modes == 0
                    && [
                        "expression",
                        "crewCharacterId",
                        "resultMode",
                        "count",
                        "customDie",
                    ]
                    .iter()
                    .all(|k| body.get(k).is_none())
            })
            .ok_or_else(|| bad("Choose a single declared sheet roll."))?;
        let actor = owned(g, &role, button["characterId"].as_i64().unwrap_or_default())?
            .ok_or_else(|| reject(403, "Choose your own finished character in this room."))?;
        declared = Some((
            format!("{} · {}", text(&actor.row, "name"), text(entry, "label")),
            actor.sheet,
        ));
        body["expression"] = entry["expression"].clone();
    }
    let result_mode = body["resultMode"].as_str();
    if modes > 1 || (modes != 0 && result_mode.is_some()) {
        return Err(bad(
            "Choose one roll type. Result modes apply only to free rolls.",
        ));
    }
    if result_mode.is_some_and(|mode| mode != "separate") && body["customDie"].is_null() {
        return Err(bad(
            "For standard dice, put keep or drop in the dice expression.",
        ));
    }
    if body["matchingPool"].is_object() || body["matchingFollowUp"].is_object() {
        return core::matching::begin(g, &role, &body);
    }
    let custom = &body["customDie"];
    let save = &body["save"];
    let check = &body["check"];
    let attack = &body["attack"];
    if body["expression"].is_null() && attack.is_null() && custom.is_null() {
        return Err(bad("Give a dice expression to roll."));
    }
    if custom.is_string()
        && ["expression", "attack", "save", "check"]
            .iter()
            .any(|k| body.get(*k).is_some())
    {
        return Err(bad(
            "Roll a custom die separately from standard checks and attacks.",
        ));
    }
    let invisible = body["invisible"] == true;
    let hidden = invisible || body["private"] == true;
    if invisible && role != "gm" {
        return Err(reject(403, "Invisible rolls are reserved for the GM."));
    }
    let (name, rules, die, push_enabled) = rules_for(g, custom)?;
    let sr = &rules["save"];
    if check.is_object() && rules["skillCheck"].is_null() {
        return Err(bad(format!("{name} does not define skill checks.")));
    }
    if save.is_object() && sr.is_null() {
        return Err(bad(format!("{name} does not define saving throws.")));
    }
    let pool = &save["pool"];
    let opp = &save["opposition"];
    if opp.is_object() && (sr["opposedBest"].is_null() || attack.is_object() || check.is_object()) {
        return Err(bad("Choose an opposed check supported by this system."));
    }
    if pool.is_object() && sr["poolLabels"].is_null() {
        return Err(bad("This system has no extra dice for saves."));
    }
    let crew_system = g.room_definition()?["id"] == "boy-problems";
    if check.is_object()
        && rules["skillCheck"]["tiers"].is_null()
        && rules["skillCheck"]["results"].is_null()
        && !(1..=30).contains(&check["difficulty"].as_i64().unwrap_or_default())
    {
        return Err(bad("Check difficulties must be between 1 and 30."));
    }
    let mut first = source(g, &role, &body, &rules, save)?;
    let second = source(g, &role, &body, &rules, opp)?;
    if first.sheet.is_null() {
        first.sheet = if let Some(c) = &crew {
            json!({"number":c.target})
        } else if let Some((_, v)) = &declared {
            v.clone()
        } else {
            active_sheet(g, &role, &rules, crew_system)?
        };
    }
    let oppose_net =
        opp["netDice"].as_i64().unwrap_or_default() - i64::from(second.penalty.is_some());
    if oppose_net.abs() > 19 {
        return Err(bad("The opposing pool can contain up to 20 dice."));
    }
    let favorable = pool["favorable"].as_i64().unwrap_or_default();
    let unfavorable =
        pool["unfavorable"].as_i64().unwrap_or_default() + i64::from(first.penalty.is_some());
    let net = favorable - unfavorable;
    if net.abs() > 19 {
        return Err(bad("The remaining pool can contain up to 20 dice."));
    }
    let pos = text(save, "position");
    if save.is_object() && pos != "normal" && sr["outcomes"][pos].is_null() {
        return Err(bad(format!("{name} does not define {pos} for saves.")));
    }
    let damage = text(attack, "damage");
    let expr = if save.is_object() {
        rules::save_pool(text(sr, "success"), net)
    } else if attack.is_object() {
        rules::damage_expression(damage, rules["damage"]["multipleRolls"] == "keep-highest")
            .ok_or_else(|| {
                bad(format!(
                    "{damage} is not one roll; roll it in the dice builder."
                ))
            })?
    } else if result_mode.is_none() && custom.is_null() {
        rules::prepare_check(
            text(&body, "expression"),
            &rules["skillCheck"],
            check.get("difficulty"),
        )
        .map_err(invalid)?
    } else {
        text(&body, "expression").to_owned()
    };
    let digest = Sha256::digest(serde_json::to_vec(&(
        &rules,
        &body,
        push_enabled,
        &first.penalty,
        &second.penalty,
        &second.name,
        &crew,
        &declared,
        &first.sheet,
        &second.sheet,
    ))?);
    let mut roller = dice::Roller::new(g, &json!(digest[..]))?;
    let mut roll = if die.is_object() {
        roller.custom(g, &die, body["count"].as_i64().unwrap_or(1))?
    } else {
        roller.standard(g, &expr)?
    };
    let v = &mut roll.value;
    if let Some(mode) = body["resultMode"].as_str()
        && save.is_null()
        && check.is_null()
        && attack.is_null()
        && (mode == "separate" || die.is_object())
    {
        rules::free(v, mode).map_err(invalid)?;
    }
    let mut detail = text(v, "detail").to_owned();
    if attack.is_object() && save.is_null() {
        detail += &format!(" · {damage}")
    }
    let mut critical = false;
    let mut outcome = None;
    let mut recorded = None;
    let label = if save.is_object() {
        if pool.is_object() || first.penalty.is_some() {
            let labels = &sr["poolLabels"];
            detail += &format!(
                " · {} {favorable}, {} {unfavorable}",
                text(labels, "favorable"),
                text(labels, "unfavorable")
            );
            if let Some(p) = first.penalty {
                detail += &format!(" ({p})")
            }
        }
        v["outcome"] =
            rules::save_with_sheet(&v["total"], &save["target"], pos, &rules, &first.sheet)
                .map_err(invalid)?;
        let result = text(&v["outcome"], "label").to_owned();
        detail += &format!(
            " · {} {} · {result}",
            save["source"]["use"]
                .as_str()
                .unwrap_or_else(|| text(save, "label")),
            save["target"]
        );
        outcome = Some(result);
        let record = push_enabled
            && (save["source"].is_object() || opp["source"].is_object())
            && attack.is_null()
            && check.is_null();
        let mut state = if record {
            json!({"first":snapshot(save,v,pos)})
        } else {
            Value::Null
        };
        if opp.is_object() {
            let second_expr = rules::save_pool(text(sr, "success"), oppose_net);
            let opposing = roller.standard(g, &second_expr)?.value;
            let other = rules::save_with_sheet(
                &opposing["total"],
                &opp["target"],
                "normal",
                &rules,
                &second.sheet,
            )
            .map_err(invalid)?;
            if record {
                state["mode"] = opp["mode"].clone();
                state["second"] = snapshot(opp, &opposing, "normal");
                state["second"]["passed"] = other["passed"].clone();
            }
            let a = json!({"total":v["total"],"passed":v["outcome"]["passed"]});
            let b = json!({"total":opposing["total"],"passed":other["passed"]});
            let winner = rules::opposed(&a, &b, text(opp, "mode"), text(sr, "opposedBest"));
            let label = winner_label(winner);
            outcome = Some(label.to_owned());
            let mut battle = opp.clone();
            battle["netDice"] = json!(oppose_net);
            battle["winner"] = json!(winner);
            battle["label"] = json!(label);
            detail += if opp["mode"] == "open" {
                " · Open opposed check · "
            } else {
                " · Active opposed check · "
            };
            if let Some(name) = second.name {
                detail += &format!("{name} · ")
            }
            detail += &format!(
                "{} {}: {} = {} ({})",
                opp["source"]["use"]
                    .as_str()
                    .unwrap_or_else(|| text(opp, "label")),
                opp["target"],
                text(&opposing, "detail"),
                opposing["total"],
                text(&other, "label")
            );
            if let Some(p) = second.penalty {
                detail += &format!(" · {p}")
            }
            detail += &format!(" · {label}");
            battle["roll"] = opposing;
            battle["outcome"] = other;
            v["opposition"] = battle;
        }
        if record {
            state["review"] = json!(review(&state, sr));
            recorded = Some(state);
        }
        format!(
            "{} save{}",
            text(save, "label"),
            match pos {
                "normal" => "",
                "advantage" => " (ADV)",
                _ => " (DIS)",
            }
        )
    } else if attack.is_null()
        && die.is_null()
        && let Some(result) = rules::resolve_result(
            v,
            &rules,
            if declared.is_some() || crew.is_some() {
                "sheet"
            } else if check.is_object() {
                "skill"
            } else if v.get("separateValues").is_some() {
                "separate"
            } else {
                "free"
            },
            &first.sheet,
            crew_system,
        )
    {
        outcome = Some(text(&result, "label").to_owned());
        v["outcome"] = result;
        if let Some((name, _)) = &declared {
            format!("{name} · {}", text(v, "expression"))
        } else if let Some(c) = &crew {
            c.label.clone()
        } else if check.is_object() {
            text(check, "label").to_owned()
        } else {
            text(v, "expression").to_owned()
        }
    } else if check.is_object() {
        let result = rules::check(
            v["total"].as_f64().context("Missing total")?,
            &check["difficulty"],
        )
        .map_err(invalid)?;
        detail += &format!(
            " · difficulty {} · {}",
            check["difficulty"],
            text(&result, "label")
        );
        outcome = Some(text(&result, "label").to_owned());
        v["outcome"] = result;
        text(check, "label").to_owned()
    } else if attack.is_object() {
        text(attack, "label").to_owned()
    } else if let Some((name, _)) = &declared {
        format!("{name} · {}", text(v, "expression"))
    } else if let Some(crew) = crew {
        let (help, matched) = crew.result(v["total"].as_i64().context("Missing crew roll total")?);
        outcome = Some(help);
        critical = matched;
        crew.label
    } else {
        text(v, "expression").to_owned()
    };
    v["detail"] = json!(detail);
    roller.finish(g)?;
    let animations: Vec<_> = roller
        .animation(g, &roll, Some(&label))?
        .into_iter()
        .collect();
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let visibility = Visibility {
        hidden,
        invisible,
        recipient: g.user.id,
    };
    let message = visibility.write(
        g,
        &label,
        &roll.value,
        RollNote {
            outcome: outcome.as_deref(),
            pair: if hidden || attack.is_object() || save.is_object() {
                None
            } else {
                dice::public_pair(animations.first(), check.is_object())
            },
            record: recorded.as_ref(),
            source: None,
            critical,
        },
    )?;
    let notice = if hidden && !invisible {
        Some(chat::insert(g, "roll", "Rolled privately", None)?)
    } else {
        None
    };
    tx.commit()?;
    if let Some(m) = notice {
        publish(g, "room", &m)
    }
    if !hidden {
        publish(g, "room", &message)
    } else if role != "gm" {
        publish(g, "gm", &message)
    }
    dice::animate(
        g,
        if !hidden {
            "room"
        } else if role == "gm" {
            "roller"
        } else {
            "roller-and-gms"
        },
        &animations,
    );
    Ok(Output::json(
        201,
        json!({"roll":roll.value,"message":message,"private":hidden,"diceAnimations":animations}),
    ))
}
fn winner_label(winner: &str) -> &'static str {
    match winner {
        "reroll" => "Reroll both sides",
        "first" => "First side wins",
        _ => "Opposing side wins",
    }
}
fn snapshot(side: &Value, v: &Value, pos: &str) -> Value {
    let mut record = api::select(&side["source"], &["characterId", "field", "use"]);
    for k in ["target", "label"] {
        record[k] = side[k].clone()
    }
    record["position"] = json!(pos);
    for k in ["expression", "rolls", "total"] {
        record[k] = v[k].clone()
    }
    record["passed"] = v["outcome"]["passed"].clone();
    record
}
fn review(state: &Value, save: &Value) -> bool {
    rules::eligible(&state["first"], &save["automaticFailure"])
        || (state["mode"] == "open" && rules::eligible(&state["second"], &save["automaticFailure"]))
}
fn publish(g: &Game, target: &str, m: &Value) {
    g.send(target, g.room(), chat_frame(m))
}
#[derive(Default)]
struct RollNote<'a> {
    pair: Option<Value>,
    outcome: Option<&'a str>,
    record: Option<&'a Value>,
    source: Option<i64>,
    critical: bool,
}
struct Visibility {
    hidden: bool,
    invisible: bool,
    recipient: i64,
}
impl Visibility {
    fn write(&self, g: &Game, label: &str, value: &Value, note: RollNote<'_>) -> Result<Value> {
        let RollNote {
            pair,
            outcome,
            record,
            source,
            critical,
        } = note;
        if self.hidden {
            let mut stored = value.clone();
            stored["visibility"] = json!(if self.invisible {
                "invisible"
            } else {
                "private"
            });
            if let Some(v) = record {
                stored["saveCheck"] = v.clone()
            }
            if let Some(id) = source {
                stored["pushSourceId"] = json!(id)
            }
            if self.recipient != g.user.id {
                stored["recipientId"] = json!(self.recipient)
            }
            return chat::record(g, label, &stored);
        }
        let score = value["separateValues"]
            .as_array()
            .map(|values| {
                values
                    .iter()
                    .map(Value::to_string)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .unwrap_or_else(|| value["total"].to_string());
        let mut message = format!("{label} → {score}");
        if let Some(result) = outcome {
            message += &format!(" · {result}")
        }
        g.db.execute("INSERT INTO messages(room_id,account_id,kind,body,detail,save_check_json,push_source_id,roll_class,dice_pair_json) VALUES(?,?,'roll',?,?,?,?,?,?)",params![g.room(),g.user.id,message,text(value,"detail"),record.map(Value::to_string),source,value["outcome"]["style"].as_str().or(critical.then_some("crit")),pair.map(|v|v.to_string())])?;
        chat::by_id(g, g.db.last_insert_rowid())
    }
}

struct Push {
    rules: Value,
    original: Value,
    visibility: Visibility,
    options: Vec<Choice>,
}
struct Choice {
    key: &'static str,
    actor: Sheet,
    conditions: Vec<Value>,
}
fn context(g: &mut Game, id: i64) -> Result<Option<Push>> {
    let room = g.room();
    let Some(role) = g.role(room)? else {
        return Ok(None);
    };
    let hidden = match g.param("visibility") {
        "private" => true,
        "public" => false,
        _ => return Ok(None),
    };
    if g.db
        .query_row("SELECT archived FROM rooms WHERE id=?", [room], |r| {
            r.get::<_, bool>(0)
        })?
    {
        return Ok(None);
    }
    let (_, rules, _, enabled) = rules_for(g, &Value::Null)?;
    if !enabled {
        return Ok(None);
    }
    let row = if hidden {
        api::rows(
            g.db,
            "SELECT json_extract(result,'$.saveCheck') AS original,account_id AS roller,json_extract(result,'$.visibility')='invisible' AS invisible FROM private_rolls WHERE id=? AND room_id=? AND (account_id=? OR ?='gm')",
            params![id, room, g.user.id, role],
        )?
    } else {
        api::rows(
            g.db,
            "SELECT save_check_json AS original,account_id AS roller,0 AS invisible FROM messages WHERE id=? AND room_id=?",
            [id, room],
        )?
    };
    let Some(record) = row.first() else {
        return Ok(None);
    };
    let Some(value) = record["original"].as_str() else {
        return Ok(None);
    };
    let original: Value = serde_json::from_str(value)?;
    let save = &rules["save"];
    let mut options = vec![];
    for key in ["first", "second"] {
        let side = &original[key];
        if key == "second" && original["mode"] != "open"
            || !rules::eligible(side, &save["automaticFailure"])
        {
            continue;
        }
        let Some(id) = side["characterId"].as_i64() else {
            continue;
        };
        let Some(actor) = sheet(g, &role, id)? else {
            continue;
        };
        let conditions: Vec<_> = actor
            .fields
            .iter()
            .filter(|f| {
                f["kind"] == "checkbox"
                    && save["push"]["conditions"]
                        .as_array()
                        .is_some_and(|keys| keys.contains(&f["key"]))
                    && actor.sheet[text(f, "key")] != true
            })
            .map(|v| api::select(v, &["key", "label"]))
            .collect();
        if !conditions.is_empty() {
            options.push(Choice {
                key,
                actor,
                conditions,
            })
        }
    }
    let visibility = Visibility {
        hidden,
        invisible: record["invisible"] == 1,
        recipient: record["roller"].as_i64().context("Missing roller")?,
    };
    Ok(Some(Push {
        rules,
        original,
        visibility,
        options,
    }))
}
fn push(g: &mut Game) -> Result<Output> {
    let id = g.id("messageId");
    if g.method() == "GET" {
        let p = context(g, id)?.ok_or_else(|| missing("This check is unavailable."))?;
        let options=p.options.iter().map(|c|json!({"key":c.key,"label":format!("{} · {}",text(&c.actor.row,"name"),text(&p.original[c.key],"label")),"conditions":c.conditions})).collect::<Vec<_>>();
        return Ok(Output::ok(json!({"options":options})));
    }
    let invalid = || bad("Choose a side and a condition, and explain the push.");
    let b = g.body().clone();
    if !b.as_object().is_some_and(|o| o.len() == 3)
        || !matches!(text(&b, "side"), "first" | "second")
        || text(&b, "condition").is_empty()
    {
        return Err(invalid());
    }
    let reason = api::bounded(&b["reason"], 1, 300).map_err(|_| invalid())?;
    let db = g.r.db;
    let tx = Transaction::new_unchecked(db, Immediate)?;
    let no = "This check or condition is no longer available to push.";
    let mut p = context(g, id)?.ok_or_else(|| missing(no))?;
    let choice = p
        .options
        .into_iter()
        .find(|o| b["side"] == o.key)
        .ok_or_else(|| reject(409, no))?;
    let condition = choice
        .conditions
        .iter()
        .find(|c| c["key"] == b["condition"])
        .ok_or_else(|| reject(409, no))?;
    let mut actor = choice.actor;
    let side = &p.original[choice.key];
    let mut roll =
        rules::parse(text(side, "expression"))?.roll(|n| Ok(random::random(n as u64)? as i64))?;
    let outcome = rules::save_with_sheet(
        &roll["total"],
        &side["target"],
        text(side, "position"),
        &p.rules,
        &actor.sheet,
    )?;
    roll["outcome"] = outcome.clone();
    let mut label = text(&outcome, "label");
    let save = &p.rules["save"];
    if p.original["second"].is_object()
        && p.original["mode"].is_string()
        && save["opposedBest"].is_string()
    {
        let replacement = json!({"total":roll["total"],"passed":outcome["passed"]});
        let resolve = |key: &str| {
            let s = &p.original[key];
            if key == choice.key {
                &replacement
            } else {
                s.get("pushResult").unwrap_or(s)
            }
        };
        label = winner_label(rules::opposed(
            resolve("first"),
            resolve("second"),
            text(&p.original, "mode"),
            text(save, "opposedBest"),
        ));
    }
    let vs = if p.original["mode"].is_string() {
        format!(" · {label}")
    } else {
        String::new()
    };
    roll["detail"] = json!(format!(
        "{} · {} {} · {}{vs} · {} · {reason}",
        text(&roll, "detail"),
        text(side, "label"),
        side["target"],
        text(&outcome, "label"),
        text(condition, "label")
    ));
    let visibility = p.visibility;
    let message = visibility.write(
        g,
        &format!("{} pushed #{id}", text(&actor.row, "name")),
        &roll,
        RollNote {
            outcome: Some(label),
            source: Some(id),
            ..RollNote::default()
        },
    )?;
    p.original[choice.key]["pushResult"] = json!({"messageId":message["id"],"total":roll["total"],"passed":outcome["passed"],"condition":condition["key"]});
    p.original["review"] = json!(review(&p.original, save));
    let query = if visibility.hidden {
        "UPDATE private_rolls SET result=json_set(result,'$.saveCheck',json(?)) WHERE id=?"
    } else {
        "UPDATE messages SET save_check_json=? WHERE id=?"
    };
    tx.execute(query, params![p.original.to_string(), id])?;
    actor.sheet[text(condition, "key")] = json!(true);
    let who = actor.row["id"].as_i64().context("Missing character id")?;
    let change = links::prepare(&tx, who, actor.sheet, None)?;
    tx.execute(
        "UPDATE characters SET sheet_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
        params![change.sheet.to_string(), who],
    )?;
    change.apply(&tx)?;
    let notice = if visibility.hidden && !visibility.invisible {
        Some(chat::insert(g, "roll", "Rolled privately", None)?)
    } else {
        None
    };
    tx.commit()?;
    characters::changed(g, &actor.row)?;
    if visibility.hidden {
        g.send_to(visibility.recipient, g.room(), chat_frame(&message));
        publish(g, "gm", &message);
        if let Some(m) = notice {
            publish(g, "room", &m)
        }
    } else {
        publish(g, "room", &message)
    }
    Ok(Output::json(
        201,
        json!({"message":message,"roll":roll,"outcome":outcome,"label":label}),
    ))
}
