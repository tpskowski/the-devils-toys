//! Public chat and private roll history have independent limits and audiences.
//! Queries use the authenticated viewer, including scoped player previews.
mod cleanup;
use super::*;
use rusqlite::{Transaction, TransactionBehavior::Immediate};
pub(super) const NOTICE: &str = "Rolled on a random table";
const PUBLIC:&str="SELECT m.id,m.room_id AS roomId,m.account_id AS accountId,a.username,m.kind,m.body,m.detail,m.roll_class AS rollClass,m.dice_pair_json AS dicePair,m.created_at AS createdAt,
json_extract(m.save_check_json,'$.review') AS review,m.push_source_id AS source,
m.matching_result_json AS keptMatchingResult,m.dcc_attack_json AS dccAttack,m.dcc_skill_json AS dccSkill,m.dcc_cast_json AS dccCast,
m.mercurial_message_id AS mid,m.mercurial_effect_index AS effect,m.mercurial_option AS choice,m.mercurial_target AS target,
json_extract(m.mercurial_result_json,'$.spellLost') AS loss,(SELECT result_json FROM meter_checks WHERE message_id=m.id) AS meterCheck
FROM messages m JOIN accounts a ON a.id=m.account_id";
const PRIVATE:&str="SELECT p.id,p.room_id AS roomId,p.account_id AS accountId,a.username,p.expression,p.result,p.created_at AS createdAt
FROM private_rolls p JOIN accounts a ON a.id=p.account_id";

fn base(row: &Value, seats: &Value) -> Value {
    let mut message = api::select(row, &["id", "roomId", "accountId", "username", "createdAt"]);
    message["displayName"] = seats
        .as_array()
        .into_iter()
        .flatten()
        .find(|m| m["accountId"] == row["accountId"])
        .map(|m| &m["displayName"])
        .unwrap_or(&row["username"])
        .clone();
    message
}
fn public(row: &Value, seats: &Value) -> Result<Value> {
    let mut m = base(row, seats);
    for k in ["kind", "body", "detail"] {
        m[k] = row[k].clone()
    }
    for k in [
        "dicePair",
        "keptMatchingResult",
        "dccSkill",
        "dccAttack",
        "dccCast",
        "meterCheck",
    ] {
        if let Some(v) = row[k].as_str().filter(|s| !s.is_empty()) {
            m[k] = serde_json::from_str(v)?
        }
    }
    if let Some(style) = row["rollClass"].as_str() {
        m["rollClass"] = json!(style);
    }
    if row["review"] == 1 {
        m["pushReview"] = json!(true)
    }
    if !row["source"].is_null() {
        m["pushSourceId"] = row["source"].clone()
    }
    if row["mid"].as_i64().is_some_and(|n| n != 0) && !row["effect"].is_null() {
        let mut s = json!({"messageId":row["mid"],"index":row["effect"],"option":row["choice"].as_i64().unwrap_or(0)});
        if row["target"].as_str().is_some_and(|s| !s.is_empty()) {
            s["target"] = row["target"].clone()
        }
        if row["loss"] == 0
            || row["loss"].is_null()
                && row["detail"]
                    .as_str()
                    .is_some_and(|s| s.ends_with("\nNo spell lost."))
        {
            s["noSpellLost"] = json!(true)
        }
        m["mercurialSource"] = s;
    }
    Ok(m)
}
fn private(row: &Value, seats: &Value) -> Result<Value> {
    let mut m = base(row, seats);
    let r: Value = serde_json::from_str(row["result"].as_str().context("Missing private roll")?)?;
    let expression = row["expression"].as_str().unwrap_or_default();
    let result = if let Some(label) = r["matchingPool"]["label"].as_str() {
        label.to_owned()
    } else if let Some(values) = r["separateValues"].as_array() {
        values
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join(", ")
    } else {
        r["total"].to_string()
    };
    m["kind"] = json!("roll");
    m["private"] = json!(true);
    if let Some(style) = r["outcome"].get("style") {
        m["rollClass"] = style.clone();
    }
    let suffix = tier_suffix(&r);
    m["body"] = json!(format!("{expression} → {result}{suffix}"));
    for k in ["detail", "keptMatchingResult", "pushSourceId"] {
        if let Some(v) = r.get(k) {
            m[k] = v.clone()
        }
    }
    if r["saveCheck"]["review"] == true {
        m["pushReview"] = json!(true)
    }
    m["rollVisibility"] = json!(r["visibility"].as_str().unwrap_or("private"));
    Ok(m)
}
fn tier_suffix(roll: &Value) -> String {
    let outcome = &roll["outcome"];
    if outcome["tier"].is_string()
        && let Some(label) = outcome["label"].as_str()
    {
        return format!(" · {label}");
    }
    String::new()
}
pub(super) fn insert(g: &Game, kind: &str, body: &str, detail: Option<&str>) -> Result<Value> {
    insert_with_pair(g, kind, body, detail, None, None)
}
fn insert_with_pair(
    g: &Game,
    kind: &str,
    body: &str,
    detail: Option<&str>,
    pair: Option<Value>,
    style: Option<String>,
) -> Result<Value> {
    g.db.execute(
        "INSERT INTO messages(room_id,account_id,kind,body,detail,dice_pair_json,roll_class) VALUES(?,?,?,?,?,?,?)",
        params![g.room(), g.user.id, kind, body, detail,pair.map(|v|v.to_string()),style],
    )?;
    by_id(g, g.db.last_insert_rowid())
}
pub(super) fn by_id(g: &Game, id: i64) -> Result<Value> {
    let rows = api::rows(
        g.db,
        &format!("{PUBLIC} WHERE m.id=? AND m.room_id=?"),
        [id, g.room()],
    )?;
    public(
        rows.first().context("Missing message")?,
        &members(g.engine, g.registry, g.room(), false)?,
    )
}
pub(super) fn record(g: &Game, expr: &str, r: &Value) -> Result<Value> {
    g.db.execute(
        "INSERT INTO private_rolls(room_id,account_id,expression,result) VALUES(?,?,?,?)",
        params![g.room(), g.user.id, expr, r.to_string()],
    )?;
    let rows = api::rows(
        g.db,
        &format!("{PRIVATE} WHERE p.id=?"),
        [g.db.last_insert_rowid()],
    )?;
    private(
        rows.first().context("Missing private message")?,
        &members(g.engine, g.registry, g.room(), false)?,
    )
}
fn history(g: &Game) -> Result<Output> {
    let room = g.room();
    let role = g.member()?;
    let seats = members(g.engine, g.registry, room, false)?;
    let mut messages = Vec::new();
    for row in api::rows(
        g.db,
        &format!("{PUBLIC} WHERE m.room_id=? ORDER BY m.id DESC LIMIT 200"),
        [room],
    )?
    .iter()
    .rev()
    {
        if role != "gm" || row["body"] != NOTICE {
            messages.push(public(row, &seats)?)
        }
    }
    for row in api::rows(g.db,&format!("{PRIVATE} WHERE p.room_id=? AND (COALESCE(json_extract(p.result,'$.recipientId'),p.account_id)=? OR ?='gm') ORDER BY p.id DESC LIMIT 200"),params![room,g.user.id,role])?.iter().rev(){
        messages.push(private(row,&seats)?)
    }
    messages.sort_by(|a, b| a["createdAt"].as_str().cmp(&b["createdAt"].as_str()));
    Ok(Output::ok(
        json!({"messages":&messages[messages.len().saturating_sub(200)..],"clearedPrivateThrough":cleanup::boundary(g,&role)?}),
    ))
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    let room = g.room();
    if g.resource().ends_with("/private-rolls/clear-preview") {
        return cleanup::preview(g);
    }
    if g.resource().ends_with("/private-rolls") {
        if g.method() == "DELETE" {
            return cleanup::clear(g);
        }
        if g.role(room)?.as_deref() != Some("gm") {
            return Err(reject(403, "Only the room GM can view private rolls."));
        }
        let mut rows = api::rows(
            g.db,
            "SELECT id,expression,result,created_at AS createdAt FROM private_rolls WHERE room_id=? ORDER BY id DESC LIMIT 100",
            [room],
        )?;
        for row in &mut rows {
            row["result"] = serde_json::from_str(row["result"].as_str().context("Missing roll")?)?
        }
        return Ok(Output::ok(json!({"rolls":rows})));
    }
    match g.method() {
        "GET" => return history(g),
        "DELETE" => {
            if g.role(room)?.as_deref() != Some("gm") {
                return Err(reject(403, "Only the room GM can clear chat history."));
            }
            g.db.execute("DELETE FROM messages WHERE room_id=?", [room])?;
            g.send("room", room, json!(ServerEvent::MessagesCleared));
            return Ok(Output::empty(204));
        }
        _ => {}
    }
    let role = g.member()?;
    let mut style = None;
    if let Some(v) = g.body().get("body")
        && !v.is_string()
    {
        return Err(bad(format!("Expected string, received {}", api::kind(v))));
    }
    let body = api::bounded(&g.body()["body"], 1, 2000)?.to_owned();
    let mut animations = vec![];
    let (kind, text, detail) = if let Some(expr) = devils_rules::dice::command(&body) {
        let system: String =
            g.db.query_row("SELECT system FROM rooms WHERE id=?", [room], |r| r.get(0))?;
        let rules = g
            .systems()?
            .iter()
            .find(|s| s.id == system)
            .map(|s| s.definition["dice"].clone())
            .unwrap_or_default();
        let check = &rules["skillCheck"];
        let sheet = rolls::active_sheet(g, &role, &rules, system == "boy-problems")?;
        let effective =
            devils_rules::dice::prepare_check(expr, check, None).map_err(|e| bad(e.to_string()))?;
        let mut roller = dice::Roller::new(g, &json!([effective, rules, sheet]))?;
        let mut roll = roller.standard(g, &effective)?;
        if let Some(outcome) = devils_rules::dice::resolve_result(
            &roll.value,
            &rules,
            "free",
            &sheet,
            system == "boy-problems",
        ) {
            style = outcome["style"].as_str().map(str::to_owned);
            roll.value["outcome"] = outcome;
        }
        roller.finish(g)?;
        animations.extend(roller.animation(g, &roll, None)?);
        (
            "roll",
            format!(
                "{} → {}{}",
                roll.value["expression"].as_str().unwrap_or_default(),
                roll.value["total"],
                tier_suffix(&roll.value)
            ),
            roll.value["detail"].as_str().map(str::to_owned),
        )
    } else {
        ("chat", body, None)
    };
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let message = insert_with_pair(
        g,
        kind,
        &text,
        detail.as_deref(),
        dice::public_pair(animations.first(), false),
        style,
    )?;
    tx.commit()?;
    g.send("room", room, chat_frame(&message));
    dice::animate(g, "room", &animations);
    Ok(Output::json(
        201,
        json!({"message":message,"diceAnimations":animations}),
    ))
}
