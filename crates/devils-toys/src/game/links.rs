//! Reading a linked sheet overlays shared fields. Never save that merged
//! object as a second copy. Reconcile submitted changes against the caller's
//! original values and compare the link revision inside the write transaction.
use super::*;
pub(super) fn read(db: &Connection, id: i64) -> Result<Option<Value>> {
    Ok(api::rows(
        db,
        "SELECT * FROM character_links WHERE real_character_id=? OR avatar_character_id=?",
        [id, id],
    )?
    .pop())
}
fn object(v: &Value) -> Value {
    v.as_str()
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}
fn equal(a: &Value, b: &Value) -> bool {
    // JSON.stringify treats object insertion order as significant.
    if a.is_object() || a.is_array() {
        serde_json::to_vec(a).ok() == serde_json::to_vec(b).ok()
    } else {
        a == b
    }
}
pub(super) struct Change {
    pub sheet: Value,
    update: Option<(Value, Value)>,
}
pub(super) fn prepare(
    db: &Connection,
    id: i64,
    mut sheet: Value,
    expected: Option<&Value>,
) -> Result<Change> {
    let Some(link) = read(db, id)? else {
        return Ok(Change {
            sheet,
            update: None,
        });
    };
    let old = object(&link["shared_json"]);
    let mut shared = old.clone();
    let keys: Vec<String> = serde_json::from_str(
        link["shared_fields_json"]
            .as_str()
            .context("Missing shared keys")?,
    )?;
    for key in keys {
        let Some(value) = sheet
            .as_object_mut()
            .context("Invalid character sheet")?
            .remove(&key)
        else {
            continue;
        };
        if let Some(before) = expected.and_then(|v| v.get(&key)) {
            if !equal(before, &value) {
                if !equal(&shared[&key], before) && !equal(&shared[&key], &value) {
                    return Err(reject(
                        409,
                        "Shared fields changed on the other sheet. Reload before saving your changes.",
                    ));
                }
                shared[key] = value
            }
        } else if !equal(&shared[&key], &value) {
            return Err(reject(
                409,
                "Reload this linked character before changing its shared fields.",
            ));
        }
    }
    Ok(Change {
        sheet,
        update: (!equal(&old, &shared)).then_some((link, shared)),
    })
}
impl Change {
    pub fn apply(&self, db: &Connection) -> Result<()> {
        let Some((link, shared)) = &self.update else {
            return Ok(());
        };
        let n=db.execute("UPDATE character_links SET shared_json=?,revision=revision+1 WHERE id=? AND revision=?",params![shared.to_string(),link["id"].as_i64(),link["revision"].as_i64()])?;
        if n != 1 {
            return Err(reject(409, "Shared fields changed. Reload before saving."));
        }
        db.execute(
            "UPDATE characters SET updated_at=CURRENT_TIMESTAMP WHERE id IN (?,?)",
            [
                link["real_character_id"].as_i64(),
                link["avatar_character_id"].as_i64(),
            ],
        )?;
        Ok(())
    }
}

/// Detaching materializes the sole shared copy on the remaining sheet.
/// The caller owns the transaction, including when deleting an entire room.
pub(super) fn detach(db: &Connection, id: i64) -> Result<()> {
    let Some(link) = read(db, id)? else {
        return Ok(());
    };
    let other = if link["real_character_id"] == id {
        &link["avatar_character_id"]
    } else {
        &link["real_character_id"]
    };
    if let Some(row) = api::rows(
        db,
        "SELECT sheet_json FROM characters WHERE id=?",
        [other.as_i64()],
    )?
    .pop()
    {
        let mut sheet = object(&row["sheet_json"]);
        if let Some(fields) = object(&link["shared_json"]).as_object() {
            sheet
                .as_object_mut()
                .context("Expected character sheet")?
                .extend(fields.clone());
        }
        db.execute(
            "UPDATE characters SET sheet_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
            params![sheet.to_string(), other.as_i64()],
        )?;
    }
    db.execute(
        "DELETE FROM character_links WHERE id=?",
        [link["id"].as_i64()],
    )?;
    Ok(())
}
