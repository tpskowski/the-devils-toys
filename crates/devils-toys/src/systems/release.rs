//! Read old or sparse manifests without changing their declared version.
use super::*;
use crate::registry::System;
use rusqlite::OptionalExtension;
use sha2::{Digest, Sha256};

pub(super) struct Stored {
    pub id: String,
    pub name: String,
    origin: String,
    retired: bool,
    pub release: Release,
    pub source: Option<Value>,
    installed: String,
    updated: String,
    manifest_json: String,
    rooms: i64,
    characters: i64,
}
const SELECT: &str = "SELECT id,name,origin,retired,manifest_json,installed_at,updated_at,
    (SELECT COUNT(*) FROM rooms WHERE system=systems.id),
    (SELECT COUNT(*) FROM characters WHERE system=systems.id) FROM systems";
fn stored(row: &rusqlite::Row) -> rusqlite::Result<Stored> {
    let manifest_json: String = row.get(4)?;
    let metadata: Value = serde_json::from_str(&manifest_json).unwrap_or_default();
    let release = Release {
        version: metadata["version"].as_str().map(str::to_owned),
        breaking: metadata["breaking"].as_bool().unwrap_or_default(),
        release_notes: serde_json::from_value(metadata["releaseNotes"].clone()).unwrap_or_default(),
    };
    let s = &metadata["source"];
    let source=s["repository"].as_str().map(|repo|json!({"repository":repo,
      "ref":s["ref"].as_str().unwrap_or_default(),"revision":s["revision"].as_str().unwrap_or_default(),
      "fetchedAt":s["fetchedAt"].as_str().unwrap_or_default(),"version":release.version.as_deref().unwrap_or_default(),
      "breaking":release.breaking,"releaseNotes":release.release_notes}));
    Ok(Stored {
        id: row.get(0)?,
        name: row.get(1)?,
        origin: row.get(2)?,
        retired: row.get(3)?,
        release,
        source,
        installed: row.get(5)?,
        updated: row.get(6)?,
        manifest_json,
        rooms: row.get(7)?,
        characters: row.get(8)?,
    })
}
pub(super) fn rows(db: &Connection) -> Result<Vec<Stored>> {
    Ok(db
        .prepare_cached(&format!("{SELECT} ORDER BY origin,id"))?
        .query_map([], stored)?
        .collect::<rusqlite::Result<_>>()?)
}
pub(super) fn find(db: &Connection, id: &str) -> Result<Option<Stored>> {
    Ok(db
        .query_row(&format!("{SELECT} WHERE id=?"), [id], stored)
        .optional()?)
}
pub(super) fn fingerprint(id: &str, release: &Release) -> String {
    let words = json!([
        id,
        release.version.as_deref().unwrap_or_default(),
        release.breaking,
        release.release_notes
    ]);
    hex::encode(Sha256::digest(words.to_string().as_bytes()))
}
impl Stored {
    pub fn same_installation(&self, other: &Self) -> bool {
        self.id == other.id
            && self.manifest_json == other.manifest_json
            && self.updated == other.updated
    }
    pub fn public(&self, systems: &[System]) -> Value {
        let loaded = systems.iter().find(|s| s.id == self.id);
        let tagline = loaded
            .and_then(|s| s.definition["tagline"].as_str())
            .unwrap_or_default();
        let mut row = json!({"id":self.id,"name":self.name,"origin":self.origin,"retired":self.retired,
        "loaded":loaded.is_some(),"tagline":tagline,"rooms":self.rooms,"characters":self.characters,
        "version":self.version(),"installedAt":self.installed,"updatedAt":self.updated});
        if let Some(source) = &self.source {
            row["source"] = source.clone();
        }
        row
    }
    pub fn version(&self) -> &str {
        self.release.version.as_deref().unwrap_or_default()
    }
    pub fn breaking_change(&self, name: &str, next: &Release) -> Option<Value> {
        if !next.breaking {
            return None;
        }
        let key = fingerprint(&self.id, next);
        (key != fingerprint(&self.id, &self.release)).then(|| {
            json!({"systemId":self.id,"systemName":name,
            "fromVersion":self.version(),"toVersion":next.version.as_deref().unwrap_or_default(),
            "notes":next.release_notes,"fingerprint":key})
        })
    }
    pub fn check_unused(&self, db: &Connection) -> Result<()> {
        if self.origin == "builtin" {
            return Err(reject(
                409,
                format!(
                    "{} ships with this application and cannot be removed.",
                    self.name
                ),
            ));
        }
        if self.rooms == 0 && self.characters == 0 {
            return Ok(());
        }
        let names = db
            .prepare_cached("SELECT name FROM rooms WHERE system=? ORDER BY name LIMIT 5")?
            .query_map([&self.id], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut rooms = if self.rooms == 1 {
            "1 room".into()
        } else {
            format!("{} rooms", self.rooms)
        };
        if !names.is_empty() {
            rooms.push_str(&format!(
                " ({}{})",
                names.join(", "),
                if self.rooms > names.len() as i64 {
                    ", …"
                } else {
                    ""
                }
            ));
        }
        Err(reject(
            409,
            format!(
                "{} is still in use by {rooms} and {} character{}. Retire it instead.",
                self.name,
                self.characters,
                if self.characters == 1 { "" } else { "s" }
            ),
        ))
    }
}
