use super::*;
use devils_rules::calendar::{Cadence, Calendar, Event};
use rusqlite::{Transaction, TransactionBehavior::Immediate};

pub(super) fn message(g: &Game, room: i64, text: &str) -> Result<Value> {
    g.db.execute(
        "INSERT INTO messages(room_id,account_id,kind,body) VALUES(?,?,'system',?)",
        params![room, g.user.id, text],
    )?;
    let id = g.db.last_insert_rowid();
    let stamp =
        g.db.query_row("SELECT created_at FROM messages WHERE id=?", [id], |r| {
            r.get::<_, String>(0)
        })?;
    let members = roster::members(g.engine, g.registry, room, false)?;
    let name = members
        .as_array()
        .into_iter()
        .flatten()
        .find(|v| v["accountId"] == g.user.id)
        .and_then(|v| v["displayName"].as_str())
        .unwrap_or(&g.user.username);
    Ok(
        json!({"id":id,"roomId":room,"accountId":g.user.id,"username":g.user.username,
        "displayName":name,"kind":"system","body":text,"detail":null,"createdAt":stamp}),
    )
}
pub(super) fn handle(g: &Game) -> Result<Output> {
    let room = g.room();
    let path = g.resource();
    let role = g.role(room)?;
    let mut gm = role.as_deref() == Some("gm");
    if g.method() == "PUT" {
        if !gm && !g.can_configure(room)? {
            return Err(reject(403, "Only the room GM can configure the calendar."));
        }
        gm = true;
    } else if path.ends_with("/events") {
        if role.is_none() {
            return Err(missing("Room not found."));
        }
    } else if !gm {
        return Err(reject(
            403,
            if path.ends_with("/advance") {
                "Only the room GM can advance time."
            } else {
                "Only the room GM can set time."
            },
        ));
    }
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    let raw = tx
        .query_row("SELECT calendar_json FROM rooms WHERE id=?", [room], |r| {
            r.get::<_, Option<String>>(0)
        })
        .optional()?
        .ok_or_else(|| missing("Room not found."))?;
    let mut c = Calendar::read(raw.as_deref());
    let data = g.body();
    let mut response = json!({});
    let mut announce = false;
    let mut status = 200;
    if g.method() == "PUT" {
        let value = Calendar::parse(data.clone()).map_err(|e| bad(e.to_string()))?;
        if c.revision != value.revision {
            return Err(reject(
                409,
                "The calendar changed while you were editing. Review the latest calendar and try again.",
            ));
        }
        c = value;
    } else if path.ends_with("/advance") {
        let empty = json!({});
        let step = input::parse(
            "calendarAdvance",
            if data.is_null() { &empty } else { data },
        )?;
        let count = step["count"].as_i64().unwrap_or(1);
        let per_unit = if step["unit"] == "day" {
            c.segments_per_day
        } else {
            1
        };
        c.advance(u32::try_from(count * per_unit)?);
        if c.year > 99_999 {
            return Err(bad("That date exceeds the calendar's year range."));
        }
        announce = true;
    } else {
        let year = api::integer(&data["year"], -99999, 99999)?;
        let month = api::integer(&data["month"], 0, 99)?;
        let day = api::integer(&data["day"], 1, 400)?;
        let invalid = month >= c.month_names.len() as i64 || day > c.days_per_month;
        if path.ends_with("/events") {
            let name = api::bounded(&data["name"], 1, 100)?;
            if data.get("hidden").is_some_and(|v| !v.is_boolean()) {
                return Err(bad("Invalid hidden flag."));
            }
            let hidden = data["hidden"] == true;
            if hidden && !gm {
                return Err(reject(
                    403,
                    "Only the room GM can add a hidden calendar entry.",
                ));
            }
            if invalid {
                return Err(bad("That date does not exist on this calendar."));
            }
            if c.events.len() >= 500 {
                return Err(reject(
                    409,
                    "This calendar already has the maximum number of entries.",
                ));
            }
            let event = Event {
                id: uuid::Uuid::new_v4().to_string(),
                name: name.into(),
                cadence: Cadence::Once,
                start_year: Some(year),
                month: Some(month),
                day,
                interval_days: c.days_per_week,
                duration_days: 1,
                hidden,
            };
            response["entry"] = json!(event);
            c.events.push(event);
            status = 201;
        } else {
            let segment = api::integer(&data["segment"], 0, 99)?;
            if invalid || segment >= c.segments_per_day {
                return Err(bad("That time does not exist on this calendar."));
            }
            (c.year, c.month, c.day, c.segment) = (year, month, day, segment);
            announce = true;
        }
    }
    c.revision += 1;
    tx.execute(
        "UPDATE rooms SET calendar_json=? WHERE id=?",
        params![serde_json::to_string(&c)?, room],
    )?;
    if announce {
        response["message"] = message(g, room, &c.message())?;
    }
    tx.commit()?;
    let event = |gm| ServerEvent::CalendarUpdated {
        calendar: c.visible(gm),
    };
    g.send(
        "role",
        room,
        json!({"gm":event(true),"player":event(false)}),
    );
    if announce {
        g.send("room", room, chat_frame(&response["message"]));
    }
    response["calendar"] = c.view(gm);
    Ok(Output::json(status, response))
}
