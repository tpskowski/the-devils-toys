use super::*;
pub(super) struct Scope {
    pub room: i64,
    pub player: Account,
    prefix: String,
}
pub(super) fn authorize(r: &Request) -> Result<Option<Scope>> {
    if r.data["preview"] != true {
        return Ok(None);
    }
    let denied = || reject(403, "Player preview is limited to this room.");
    let mut parts = r.data["path"].as_str().ok_or_else(denied)?.splitn(6, '/');
    let room = parts
        .nth(3)
        .and_then(|s| s.parse::<i64>().ok())
        .ok_or_else(denied)?;
    let viewer = parts.next().ok_or_else(denied)?;
    let target = parts.next().ok_or_else(denied)?;
    let gm = || reject(403, "Only this room's GM can preview players.");
    let actual = auth::lookup(r.db, r.session())?.ok_or_else(gm)?;
    if auth::role(r.db, actual.id, room, r.session())?.as_deref() != Some("gm") {
        return Err(gm());
    }
    let (id, username) = if viewer == "generic" {
        (-1, "Generic player".to_owned())
    } else {
        let id = viewer.parse::<i64>().map_err(|_| denied())?;
        let name =
            r.db.query_row(
                "SELECT a.username FROM accounts a JOIN memberships m ON m.account_id=a.id
          WHERE a.id=? AND m.room_id=? AND m.role='player'",
                [id, room],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| missing("That player is no longer in this room."))?;
        (id, name)
    };
    if r.method() != "GET" {
        return Err(reject(
            403,
            "Player preview is read-only. Changes must be made from the GM tab.",
        ));
    }
    let base = format!("rooms/{room}");
    let file = target
        .strip_prefix("media/")
        .and_then(|s| s.split_once('/'))
        .is_some_and(|(id, kind)| {
            !id.is_empty()
                && id.bytes().all(|c| c.is_ascii_digit())
                && matches!(kind, "file" | "thumbnail")
        });
    if !(matches!(target, "status" | "me")
        || target == base
        || target.starts_with(&format!("{base}/"))
        || file)
    {
        return Err(denied());
    }
    Ok(Some(Scope {
        room,
        player: Account {
            id,
            username,
            role: devils_contracts::AccountRole::Player,
            is_admin: false,
        },
        prefix: format!("/api/player-preview/{room}/{viewer}"),
    }))
}
impl Scope {
    fn scoped(&self, value: &mut Value) {
        match value {
            Value::String(text) if text.starts_with("/api/") => {
                text.replace_range(0..4, &self.prefix)
            }
            Value::Array(items) => items.iter_mut().for_each(|value| self.scoped(value)),
            Value::Object(items) => items.values_mut().for_each(|value| self.scoped(value)),
            _ => {}
        }
    }
    pub fn rewrite(&self, mut output: Output) -> Result<Output> {
        if let Some(text) = &mut output.body
            && output
                .headers
                .get("content-type")
                .is_some_and(|kind| kind.starts_with("application/json"))
        {
            let mut body: Value = serde_json::from_str(text)?;
            self.scoped(&mut body);
            *text = body.to_string();
        }
        Ok(output.header("cache-control", "private, no-store"))
    }
}
