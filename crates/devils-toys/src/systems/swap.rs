//! Atomic replacement of a system directory paired with a SQLite transaction.
//!
//! Stage and fsync the new content, then write intent before moving either
//! directory. Include a receipt in the same SQLite transaction as the system
//! row and room upgrades. At startup an intent with no receipt rolls back,
//! and one with a receipt finishes cleanup. No timestamp/manifest heuristics:
//! an author may replace the same version twice within one second.
use crate::files::Paths;
use anyhow::{Context, Result, ensure};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

#[derive(Deserialize, Serialize)]
struct Intent {
    system: String,
    install: bool,
}
pub struct Change {
    nonce: Uuid,
    intent: Intent,
    stage: PathBuf,
    active: PathBuf,
}
fn sync(dir: &Path) -> Result<()> {
    #[cfg(unix)]
    fs::File::open(dir)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}
fn receipt_table(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='rust_system_receipts')",[],|r|r.get(0))?)
}
fn committed(db: &Connection, key: Uuid) -> Result<bool> {
    if !receipt_table(db)? {
        return Ok(false);
    }
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM rust_system_receipts WHERE nonce=?)",
        [key.to_string()],
        |r| r.get(0),
    )?)
}
fn clear(db: &Connection, key: Uuid) -> Result<()> {
    if receipt_table(db)? {
        db.execute(
            "DELETE FROM rust_system_receipts WHERE nonce=?",
            [key.to_string()],
        )?;
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM rust_system_receipts)",
            [],
            |r| r.get::<_, bool>(0),
        )? {
            db.execute_batch("DROP TABLE rust_system_receipts")?;
        }
    }
    Ok(())
}
impl Change {
    fn paths(root: &Paths, nonce: Uuid, intent: Intent) -> Result<Self> {
        ensure!(
            super::valid_id(&intent.system),
            "Bad system id in pending operation"
        );
        Ok(Self {
            stage: root.data(&format!("systems/.operation-{nonce}"))?,
            active: root.data(&format!("systems/{}", intent.system))?,
            intent,
            nonce,
        })
    }
    /// The caller holds BEGIN IMMEDIATE through all renames and the receipt.
    pub fn prepare(
        root: &Paths,
        db: &Connection,
        id: &str,
        install: bool,
        build: impl FnOnce(&Path) -> Result<()>,
    ) -> Result<Self> {
        ensure!(
            !db.is_autocommit(),
            "A system change needs a write transaction"
        );
        let item = Self::paths(
            root,
            Uuid::new_v4(),
            Intent {
                system: id.to_owned(),
                install,
            },
        )?;
        let parent = item.active.parent().context("Missing systems directory")?;
        fs::create_dir_all(parent)?;
        let scratch = tempfile::Builder::new()
            .prefix(".preparing-")
            .tempdir_in(parent)?;
        if install {
            let incoming = scratch.path().join("incoming");
            fs::create_dir(&incoming)?;
            build(&incoming)?;
            for folder in ["rules", "tables", "sounds"] {
                let dir = incoming.join(folder);
                if dir.exists() {
                    sync(&dir)?;
                }
            }
            sync(&incoming)?;
        }
        let mut journal = fs::File::create_new(scratch.path().join("intent.json"))?;
        journal.write_all(&serde_json::to_vec(&item.intent)?)?;
        journal.sync_all()?;
        drop(journal);
        sync(scratch.path())?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS rust_system_receipts(nonce TEXT PRIMARY KEY)",
        )?;
        db.execute(
            "INSERT INTO rust_system_receipts(nonce) VALUES(?)",
            [item.nonce.to_string()],
        )?;
        // A process stopped during preparation has not touched the live tree.
        fs::rename(scratch.path(), &item.stage)?;
        drop(scratch);
        sync(parent)?;
        Ok(item)
    }
    pub fn apply(&self) -> Result<bool> {
        let replaced = self.active.try_exists()?;
        if replaced {
            fs::rename(&self.active, self.stage.join("previous"))?;
            self.flush()?;
        }
        if self.intent.install {
            fs::rename(self.stage.join("incoming"), &self.active)?;
            self.flush()?;
        }
        Ok(replaced)
    }
    fn flush(&self) -> Result<()> {
        sync(&self.stage)?;
        sync(self.active.parent().context("No parent")?)
    }
    fn undo(&self) -> Result<()> {
        let incoming = self.stage.join("incoming");
        let previous = self.stage.join("previous");
        if self.intent.install && !incoming.try_exists()? && self.active.try_exists()? {
            fs::rename(&self.active, incoming)?;
            self.flush()?;
        }
        if previous.try_exists()? {
            ensure!(
                !self.active.try_exists()?,
                "Recovery found unrelated system content"
            );
            fs::rename(previous, &self.active)?;
            self.flush()?;
        }
        Ok(())
    }
    fn cleanup(&self) -> Result<()> {
        // Removing the journal piecemeal could make a later restart retry an
        // already completed rollback. Rename the whole directory first.
        let garbage = self
            .stage
            .with_file_name(format!(".finished-{}", self.nonce));
        fs::rename(&self.stage, &garbage)?;
        sync(self.active.parent().context("No parent")?)?;
        fs::remove_dir_all(garbage)?;
        Ok(())
    }
    pub fn settle(&self, db: &Connection) -> Result<()> {
        // A concurrently starting editor may already have recovered this operation.
        let locked =
            rusqlite::Transaction::new_unchecked(db, rusqlite::TransactionBehavior::Immediate)?;
        if self.stage.try_exists()? {
            if !committed(&locked, self.nonce)? {
                self.undo()?;
            }
            self.cleanup()?;
        }
        clear(&locked, self.nonce)?;
        locked.commit()?;
        Ok(())
    }
}

pub fn recover(root: &Paths, db: &Connection) -> Result<()> {
    let systems = root.data("systems")?;
    if !systems.try_exists()? {
        return Ok(());
    }
    ensure!(!db.is_autocommit(), "Recovery needs a transaction");
    for entry in fs::read_dir(systems)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(suffix) = name.strip_prefix(".finished-")
            && Uuid::parse_str(suffix).is_ok()
        {
            fs::remove_dir_all(entry.path())?;
            continue;
        }
        let Some(token) = name.strip_prefix(".operation-") else {
            continue;
        };
        let Ok(nonce) = Uuid::parse_str(token) else {
            continue;
        };
        let path = root.data(&format!("systems/{name}/intent.json"))?;
        let intent: Intent = serde_json::from_slice(&fs::read(path)?)?;
        let item = Change::paths(root, nonce, intent)?;
        if !committed(db, nonce)? {
            item.undo()?;
        }
        item.cleanup()?;
    }
    if receipt_table(db)? {
        db.execute_batch("DROP TABLE rust_system_receipts")?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::TransactionBehavior::Immediate;
    // Drop the SQLite connection on either side of COMMIT, with recovery and
    // cleanup deliberately never invoked. Reopen twice to prove idempotence.
    #[test]
    fn restart_recovers_new_replaced_and_deleted_systems() -> Result<()> {
        for exists in [false, true] {
            for install in [false, true] {
                for commit in [false, true] {
                    let temp = tempfile::tempdir()?;
                    let root = Paths::new(temp.path())?;
                    let active = root.data("systems/test")?;
                    if exists {
                        fs::create_dir_all(&active)?;
                        fs::write(active.join("record"), "old")?;
                    }
                    {
                        let mut db = crate::migrations::open(&root)?;
                        let tx = db.transaction_with_behavior(Immediate)?;
                        let change = Change::prepare(&root, &tx, "test", install, |dir| {
                            Ok(fs::write(dir.join("record"), "new")?)
                        })?;
                        assert_eq!(change.apply()?, exists);
                        if commit {
                            tx.commit()?;
                        }
                    }
                    for _ in 0..2 {
                        let db = crate::migrations::open(&root)?;
                        assert!(!receipt_table(&db)?);
                        let expected = if commit {
                            install.then_some("new")
                        } else {
                            exists.then_some("old")
                        };
                        assert_eq!(
                            fs::read_to_string(active.join("record")).ok().as_deref(),
                            expected
                        );
                    }
                }
            }
        }
        Ok(())
    }
}
