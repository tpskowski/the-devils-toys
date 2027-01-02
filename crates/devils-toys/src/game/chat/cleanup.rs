//! Persist the same history boundary that a live recipient may see. A
//! returned player must never learn the room-wide counter from a GM seat.
use super::*;
use devils_contracts::PrivateRollClearPreview;
use std::collections::BTreeMap;

pub(super) fn boundary(g: &Game, role: &str) -> Result<i64> {
    let room = g.room();
    let data = if role == "gm" {
        g.db.query_row(
            "SELECT private_rolls_cleared_through FROM rooms WHERE id=?",
            [room],
            |r| r.get(0),
        )
    } else {
        g.db.query_row("SELECT private_rolls_cleared_through FROM memberships WHERE room_id=? AND account_id=?",[room,g.user.id],|r|r.get(0))
    };
    Ok(data.optional()?.unwrap_or(0))
}
fn counts(g: &Game) -> Result<PrivateRollClearPreview> {
    Ok(g.db.query_row(
        "SELECT r.id,r.name,COALESCE(MAX(p.id),0),
        COUNT(p.id) FILTER(WHERE json_extract(p.result,'$.visibility') IS NOT 'invisible'),
        COUNT(p.id) FILTER(WHERE json_extract(p.result,'$.visibility')='invisible')
        FROM rooms r LEFT JOIN private_rolls p ON p.room_id=r.id WHERE r.id=? GROUP BY r.id",
        [g.room()],
        |r| {
            Ok(PrivateRollClearPreview {
                room_id: r.get(0)?,
                room_name: r.get(1)?,
                last_id: r.get(2)?,
                private_count: r.get(3)?,
                invisible_count: r.get(4)?,
            })
        },
    )?)
}
pub(super) fn preview(g: &Game) -> Result<Output> {
    if g.role(g.room())?.as_deref() != Some("gm") {
        return Err(reject(
            403,
            "Only the room GM can review private roll history.",
        ));
    }
    Ok(Output::serialized(&counts(g)?)?.header("cache-control", "no-store"))
}

fn confirmation(input: &Value, room: i64) -> Result<PrivateRollClearPreview> {
    let invalid = || bad("Review and confirm this room’s private and invisible roll history.");
    let mut body = input.clone();
    if body.as_object_mut().and_then(|m| m.remove("confirm")) != Some(Value::Bool(true)) {
        return Err(invalid());
    }
    let v: PrivateRollClearPreview = serde_json::from_value(body).map_err(|_| invalid())?;
    if v.room_id != room
        || v.room_id <= 0
        || v.last_id <= 0
        || v.private_count < 0
        || v.invisible_count < 0
    {
        return Err(invalid());
    }
    Ok(v)
}

pub(super) fn clear(g: &Game) -> Result<Output> {
    let room = g.room();
    let tx = Transaction::new_unchecked(g.db, Immediate)?;
    if g.role(room)?.as_deref() != Some("gm") {
        return Err(reject(
            403,
            "Only the room GM can clear private roll history.",
        ));
    }
    let expected = confirmation(g.body(), room)?;
    if counts(g)? != expected {
        return Err(reject(
            409,
            "The room or its roll history changed. Review the counts again.",
        ));
    }
    if g.registry.rolls.has_private(room) {
        return Err(reject(
            409,
            "A private or invisible roll is still pending. Wait for it to be kept, then review the counts again.",
        ));
    }
    // A GM pushing on behalf of a player changes the author, not the recipient.
    let seats = tx
        .prepare(
            "SELECT COALESCE(json_extract(result,'$.recipientId'),account_id) AS recipient,MAX(id)
         FROM private_rolls WHERE room_id=? GROUP BY recipient",
        )?
        .query_map([room], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<BTreeMap<i64, i64>>>()?;
    tx.execute(
        "UPDATE rooms SET private_rolls_cleared_through=? WHERE id=?",
        [expected.last_id, room],
    )?;
    for (account, id) in &seats {
        tx.prepare_cached("UPDATE memberships SET private_rolls_cleared_through=? WHERE room_id=? AND account_id=?")?.execute([*id,room,*account])?;
    }
    // Retain the receipt key to prevent replay charging the character twice.
    tx.execute(r#"UPDATE core_roll_spends SET response_json='{"cleared":true}'
        WHERE room_id=? AND (json_extract(response_json,'$.private')=1 OR json_extract(response_json,'$.message.private')=1)"#,[room])?;
    tx.execute("DELETE FROM private_rolls WHERE room_id=?", [room])?;
    tx.commit()?;
    g.send(
        "private-clear",
        room,
        json!({"gm":expected.last_id,"recipients":seats}),
    );
    Ok(Output::empty(204))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_confirmation_and_exact_values() {
        let mut body =
            json!({"roomId":42,"roomName":"One", "invisibleCount":1,"privateCount":3,"lastId":6});
        assert!(confirmation(&body, 42).is_err());
        body["confirm"] = json!(true);
        assert!(confirmation(&body, 42).is_ok());
        assert!(confirmation(&body, 41).is_err());
        for (key, value) in [
            ("new", json!(1)),
            ("privateCount", json!(-1)),
            ("lastId", json!(0)),
            ("confirm", json!(1)),
            ("invisibleCount", json!("0")),
        ] {
            let mut broken = body.clone();
            broken[key] = value;
            assert!(confirmation(&broken, 42).is_err());
        }
    }
}
