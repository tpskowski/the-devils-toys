//! Plan every room before touching files. Read the old catalogue while the
//! old books are installed, then check for transfers using the new catalogue
//! before removing any references. The caller owns the install transaction.
use super::*;
use crate::game::{input, library};
use devils_archives::wire::compact;
use devils_rules::composition as books;
use std::collections::HashSet;

pub(super) struct Change {
    room: i64,
    revision: Option<i64>,
    after: Value,
    lost: Vec<String>,
}

struct Room {
    id: i64,
    name: String,
    revision: i64,
    before: Value,
    removed: HashSet<String>,
}

fn keys(r: &Request, d: &Value, state: &Value) -> Result<HashSet<String>> {
    Ok(library::npcs(r, d, state)?
        .iter()
        .map(library::npc_key)
        .collect())
}
impl Room {
    fn change(&self, r: &Request, previous: &Value, incoming: &Value) -> Result<Option<Change>> {
        let after = books::upgrade(&self.before, &incoming["composition"])?;
        books::group::page(incoming, &after)?;
        let revision = (compact(&after["configuration"]) != compact(&self.before["configuration"]))
            .then_some(self.revision + 1);
        let mut lost = Vec::new();
        if !self.removed.is_empty() {
            let retained = self.before["modules"]
                .as_array()
                .context("Missing selected modules")?
                .iter()
                .filter(|m| !self.removed.contains(m["id"].as_str().unwrap_or_default()))
                .collect::<Vec<_>>();
            let state = json!({
                "moduleIds":retained.iter().map(|m|&m["id"]).collect::<Vec<_>>(),
                "contentModuleIds":retained.iter().flat_map(|m|api::strings(&m["contentModules"])).collect::<Vec<_>>()
            });
            let remaining = keys(r, previous, &state)?;
            lost = keys(r, previous, &self.before)?
                .difference(&remaining)
                .cloned()
                .collect();
        }
        Ok((revision.is_some() || !lost.is_empty()).then_some(Change {
            room: self.id,
            revision,
            after,
            lost,
        }))
    }
}

pub(super) fn plan(r: &Request, previous: Option<&Value>, incoming: &Value) -> Result<Vec<Change>> {
    let Some(previous) = previous.filter(|d| d["composition"].is_object()) else {
        return Ok(vec![]);
    };
    let rooms = api::rows(
        r.db,
        "SELECT r.id,r.name,r.archived,c.configuration_json,c.revision FROM rooms r
         LEFT JOIN room_system_configuration c ON c.room_id=r.id WHERE r.system=?",
        [incoming["id"].as_str().context("Missing system")?],
    )?;
    ensure!(
        rooms.is_empty() || incoming["composition"].is_object(),
        "System update removes the rules configuration used by existing rooms."
    );
    let available = incoming["composition"]["modules"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["id"].as_str())
        .collect::<HashSet<_>>();
    let mut actions = vec![];
    let mut blocking = vec![];
    let mut current = vec![];
    for row in rooms {
        let name = row["name"].as_str().context("Missing room name")?;
        let config = match row["configuration_json"].as_str() {
            Some(saved) => input::config(serde_json::from_str(saved)?, "")?,
            None => Value::Null,
        };
        let before = books::resolve(&previous["composition"], &config, &Value::Null, false)?;
        let removed = api::strings(&before["moduleIds"])
            .into_iter()
            .filter(|id| !available.contains(id.as_str()))
            .collect::<HashSet<_>>();
        if row["archived"] == 0 && !removed.is_empty() {
            blocking.push(name.to_owned());
        }
        let explicit = api::strings(&before["configuration"]["modules"]);
        let books = before["modules"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| {
                explicit
                    .iter()
                    .any(|id| removed.contains(id) && m["id"] == *id)
            })
            .filter_map(|m| m["label"].as_str())
            .collect::<Vec<_>>();
        if !books.is_empty() {
            actions.push(format!(r#"In Room Config → Module cleanup for "{name}", disable {} and confirm removal before retrying the installation."#,books.join(", ")));
        }
        current.push(Room {
            id: row["id"].as_i64().context("Missing room id")?,
            name: name.to_owned(),
            revision: row["revision"].as_i64().unwrap_or_default(),
            before,
            removed,
        });
    }
    if !blocking.is_empty() {
        actions.insert(
            0,
            format!(
                "Archive all rooms using the removed modules before installing this release: {}.",
                blocking.join(", ")
            ),
        );
    }
    ensure!(actions.is_empty(), "{}", actions.join(" "));
    let mut changes = vec![];
    for room in current {
        if let Some(change) = room
            .change(r, previous, incoming)
            .map_err(|e| anyhow::anyhow!(r#"Cannot update rules for room "{}": {e}"#, room.name))?
        {
            changes.push(change)
        }
    }
    Ok(changes)
}

pub(super) fn apply(r: &Request, incoming: &Value, changes: Vec<Change>) -> Result<()> {
    ensure!(
        !r.db.is_autocommit(),
        "Room rule upgrades require the system installation transaction."
    );
    for Change {
        room,
        revision,
        after,
        lost,
    } in changes
    {
        if let Some(revision) = revision {
            r.db.execute("INSERT INTO room_system_configuration(room_id,configuration_json,revision) VALUES(?,?,?)
                ON CONFLICT(room_id) DO UPDATE SET configuration_json=excluded.configuration_json,revision=excluded.revision",
                params![room,compact(&after["configuration"]),revision])?;
        }
        if !lost.is_empty() {
            let available = keys(r, incoming, &after)?;
            let mut delete=r.db.prepare_cached("DELETE FROM custom_npcs WHERE room_id=? AND (catalog_key=? OR source_catalog_key=?)")?;
            for key in lost {
                if !available.contains(&key) {
                    delete.execute(params![room, key, key])?;
                }
            }
        }
    }
    Ok(())
}
