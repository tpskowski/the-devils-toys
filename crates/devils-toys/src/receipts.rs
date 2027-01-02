//! Couple a same-volume rename to the app's current SQLite transaction.
//! The tables exist only between commit and cleanup or crash recovery.
//! All names are constants, all keys are bound and recovery runs under
//! BEGIN IMMEDIATE so a second process cannot guess the commit outcome.
use anyhow::{Result, ensure};
use rusqlite::Connection;
use std::path::Path;
use uuid::Uuid;

pub(crate) fn sync(dir: &Path) -> Result<()> {
    #[cfg(unix)]
    std::fs::File::open(dir)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

pub(crate) struct Receipts(&'static str);
pub(crate) const SYSTEM: Receipts = Receipts("rust_system_receipts");
pub(crate) const CAMPAIGN: Receipts = Receipts("rust_campaign_receipts");
impl Receipts {
    pub fn exists(&self, db: &Connection) -> Result<bool> {
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
            [self.0],
            |r| r.get(0),
        )?)
    }
    pub fn record(&self, db: &Connection, key: Uuid) -> Result<()> {
        ensure!(
            !db.is_autocommit(),
            "A file receipt needs a write transaction"
        );
        db.execute_batch(&format!(
            "CREATE TABLE IF NOT EXISTS {}(nonce TEXT PRIMARY KEY)",
            self.0
        ))?;
        db.execute(
            &format!("INSERT INTO {}(nonce) VALUES(?)", self.0),
            [key.to_string()],
        )?;
        Ok(())
    }
    pub fn committed(&self, db: &Connection, key: Uuid) -> Result<bool> {
        if !self.exists(db)? {
            return Ok(false);
        }
        Ok(db.query_row(
            &format!("SELECT EXISTS(SELECT 1 FROM {} WHERE nonce=?)", self.0),
            [key.to_string()],
            |r| r.get(0),
        )?)
    }
    pub fn clear(&self, db: &Connection, key: Uuid) -> Result<()> {
        if self.exists(db)? {
            db.execute(
                &format!("DELETE FROM {} WHERE nonce=?", self.0),
                [key.to_string()],
            )?;
            if !db.query_row(
                &format!("SELECT EXISTS(SELECT 1 FROM {})", self.0),
                [],
                |r| r.get::<_, bool>(0),
            )? {
                self.finish_recovery(db)?;
            }
        }
        Ok(())
    }
    pub fn finish_recovery(&self, db: &Connection) -> Result<()> {
        ensure!(!db.is_autocommit(), "Recovery needs a transaction");
        db.execute_batch(&format!("DROP TABLE IF EXISTS {}", self.0))?;
        Ok(())
    }
}
