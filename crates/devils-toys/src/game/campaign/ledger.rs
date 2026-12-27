//! Each path has two independent digests. A changed local row always wins
//! over a new upstream revision unless this particular import replaces it.
//! Keys and digests are compatible with server/src/campaign-ledger.ts.
use super::*;
use sha2::{Digest, Sha256};

pub fn digest(parts: &[&str]) -> String {
    let mut sha = Sha256::new();
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            sha.update([0])
        }
        sha.update(part.as_bytes());
    }
    format!("{:x}", sha.finalize())
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Verdict {
    Fresh,
    Unchanged(i64),
    Updatable(i64),
    Edited(i64),
}
impl Verdict {
    pub fn id(self) -> Option<i64> {
        match self {
            Self::Fresh => None,
            Self::Unchanged(id) | Self::Updatable(id) | Self::Edited(id) => Some(id),
        }
    }
}
#[derive(Clone)]
struct Entry {
    id: i64,
    source: String,
    state: String,
}
#[derive(Default)]
pub struct Ledger {
    import: Option<i64>,
    pub previous: Option<Value>,
    before: HashMap<String, HashMap<String, Entry>>,
    written: Vec<(String, String, Entry)>,
}
impl Ledger {
    pub fn read(db: &Connection, room: i64, c: &Campaign) -> Result<Self> {
        let Some(mut row)=api::rows(db,"SELECT id,campaign_id AS campaignId,name,version,imported_at AS importedAt FROM room_imports WHERE room_id=? AND campaign_id=?",params![room,c.id()])?.pop()else{return Ok(Self::default())};
        let id = n(&row["id"]);
        row.as_object_mut().unwrap().shift_remove("id");
        let mut ledger = Self {
            import: Some(id),
            previous: Some(row),
            ..Default::default()
        };
        let mut stmt=db.prepare("SELECT kind,path,row_id,source_digest,state_digest FROM room_import_entries WHERE import_id=?")?;
        let mut rows = stmt.query([id])?;
        while let Some(r) = rows.next()? {
            ledger.before.entry(r.get(0)?).or_default().insert(
                r.get(1)?,
                Entry {
                    id: r.get(2)?,
                    source: r.get(3)?,
                    state: r.get(4)?,
                },
            );
        }
        Ok(ledger)
    }
    fn previous(&self, kind: &str, path: &str) -> Option<&Entry> {
        self.before.get(kind)?.get(path)
    }
    pub fn verdict(
        &self,
        kind: &str,
        path: &str,
        source: &str,
        held: impl FnOnce(i64) -> Result<Option<String>>,
    ) -> Result<Verdict> {
        self.compare(kind, path, source, held, None, |_| Ok(None))
    }
    pub fn compare(
        &self,
        kind: &str,
        path: &str,
        source: &str,
        held: impl FnOnce(i64) -> Result<Option<String>>,
        old: Option<&str>,
        legacy: impl FnOnce(i64) -> Result<Option<String>>,
    ) -> Result<Verdict> {
        use Verdict::*;
        let Some(entry) = self.previous(kind, path) else {
            return Ok(Fresh);
        };
        let id = entry.id;
        let Some(state) = held(id)? else {
            return Ok(Fresh);
        };
        if state != entry.state {
            return Ok(
                if old.is_none() || legacy(id)?.as_deref() != Some(&entry.state) {
                    Edited(id)
                } else if old == Some(&entry.source) {
                    Unchanged(id)
                } else {
                    Updatable(id)
                },
            );
        }
        // A legacy source digest that included a portrait path, but a state
        // without an image, also represents a deliberate local edit.
        Ok(if old == Some(&entry.source) {
            Edited(id)
        } else if source == entry.source {
            Unchanged(id)
        } else {
            Updatable(id)
        })
    }
    pub fn record(&mut self, kind: &str, path: &str, id: i64, source: &str, state: &str) {
        self.written.push((
            kind.into(),
            path.into(),
            Entry {
                id,
                source: source.into(),
                state: state.into(),
            },
        ))
    }
    pub fn keep(&mut self, kind: &str, path: &str) {
        if let Some(old) = self.previous(kind, path).cloned() {
            self.written.push((kind.into(), path.into(), old))
        }
    }
    pub fn commit(self, g: &Game, c: &Campaign, partial: bool) -> Result<()> {
        if self.import.is_none() && self.written.is_empty() {
            return Ok(());
        }
        let version = text(&c.manifest["version"]);
        let manifest = wire::compact(&c.manifest);
        let id = if let Some(id) = self.import {
            g.db.execute("UPDATE room_imports SET name=?,version=?,manifest_json=?,imported_by=?,imported_at=CURRENT_TIMESTAMP WHERE id=?",params![c.name(),version,manifest,g.user.id,id])?;
            if !partial {
                g.db.execute("DELETE FROM room_import_entries WHERE import_id=?", [id])?;
            }
            id
        } else {
            g.db.execute("INSERT INTO room_imports(room_id,campaign_id,name,version,manifest_json,imported_by) VALUES(?,?,?,?,?,?)",params![g.room(),c.id(),c.name(),version,manifest,g.user.id])?;
            g.db.last_insert_rowid()
        };
        let mut insert=g.db.prepare("INSERT OR REPLACE INTO room_import_entries(import_id,kind,path,row_id,source_digest,state_digest) VALUES(?,?,?,?,?,?)")?;
        for (kind, path, entry) in self.written {
            insert.execute(params![id, kind, path, entry.id, entry.source, entry.state])?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decide_using_both_digests() -> Result<()> {
        use Verdict::*;
        let mut l = Ledger::default();
        l.before.entry("npcs".into()).or_default().insert(
            "a".into(),
            Entry {
                id: 2,
                source: "file".into(),
                state: "room".into(),
            },
        );
        let check = |src: &str, cur: Option<&str>| {
            l.verdict("npcs", "a", src, |_| Ok(cur.map(str::to_owned)))
        };
        assert_eq!(check("file", None)?, Fresh);
        assert_eq!(check("file", Some("room"))?, Unchanged(2));
        assert_eq!(check("update", Some("room"))?, Updatable(2));
        assert_eq!(check("file", Some("edit"))?, Edited(2));
        assert_eq!(check("update", Some("edit"))?, Edited(2));
        assert_eq!(
            l.compare(
                "npcs",
                "a",
                "file+portrait",
                |_| Ok(Some("new state".into())),
                Some("file"),
                |_| Ok(Some("room".into()))
            )?,
            Unchanged(2)
        );
        assert_eq!(
            l.compare(
                "npcs",
                "a",
                "file+portrait",
                |_| Ok(Some("room".into())),
                Some("file"),
                |_| Ok(None)
            )?,
            Edited(2)
        );
        Ok(())
    }
}
