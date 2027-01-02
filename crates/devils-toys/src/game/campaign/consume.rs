//! Apply is single-use even on an abrupt shutdown during upload cleanup.
//! Rename the stage out of BOTH readers' namespaces before SQL commit. If
//! the transaction aborts, put the original directory back for retry.
use super::stage::record;
use crate::{
    files::Paths,
    receipts::{CAMPAIGN, sync},
};
use anyhow::{Result, ensure};
use rusqlite::{Connection, Transaction, TransactionBehavior::Immediate};
use std::fs;
use uuid::Uuid;

const PREFIX: &str = ".applying-";
pub(super) fn hide(root: &Paths, db: &Connection, token: &str) -> Result<()> {
    let key = Uuid::parse_str(token)?;
    let from = root.data(&format!("imports/{key}"))?;
    let pending = root.data(&format!("imports/{PREFIX}{key}"))?;
    ensure!(
        !pending.try_exists()? && record(&from).is_some_and(|v| v["token"] == token),
        "Campaign stage changed."
    );
    CAMPAIGN.record(db, key)?;
    fs::rename(from, pending)?;
    sync(&root.data("imports")?)
}
fn finish(root: &Paths, db: &Connection, key: Uuid) -> Result<()> {
    let pending = root.data(&format!("imports/{PREFIX}{key}"))?;
    if !pending.try_exists()? {
        return Ok(());
    }
    let dir = root.data("imports")?;
    ensure!(
        record(&pending).is_some_and(|v| v["token"] == key.to_string()),
        "Unrecognized pending campaign."
    );
    if CAMPAIGN.committed(db, key)? {
        // Cleanup can be retried by the TTL reaper even if interrupted
        // partway through a recursive removal.
        let expired = root.data(&format!("imports/.campaign-used-{key}"))?;
        ensure!(!expired.try_exists()?, "Campaign cleanup conflict.");
        fs::rename(pending, &expired)?;
        sync(&dir)?;
        fs::remove_dir_all(expired)?;
    } else {
        let live = root.data(&format!("imports/{key}"))?;
        ensure!(!live.try_exists()?, "Campaign restore conflict.");
        fs::rename(pending, live)?;
        sync(&dir)?;
    }
    Ok(())
}
pub(super) fn settle(root: &Paths, db: &Connection, token: &str) -> Result<()> {
    let key = Uuid::parse_str(token)?;
    let tx = Transaction::new_unchecked(db, Immediate)?;
    finish(root, &tx, key)?;
    CAMPAIGN.clear(&tx, key)?;
    tx.commit()?;
    Ok(())
}
pub(crate) fn recover(root: &Paths, db: &Connection) -> Result<()> {
    ensure!(!db.is_autocommit(), "Recovery needs a transaction");
    let dir = root.data("imports")?;
    if dir.try_exists()? {
        for entry in fs::read_dir(dir)? {
            let e = entry?;
            if !e.file_type()?.is_dir() {
                continue;
            }
            let name = e.file_name();
            let Some(suffix) = name.to_str().and_then(|s| s.strip_prefix(PREFIX)) else {
                continue;
            };
            if let Ok(key) = Uuid::parse_str(suffix)
                && key.to_string() == suffix
            {
                finish(root, db, key)?;
            }
        }
    }
    CAMPAIGN.finish_recovery(db)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn apply_crash_before_or_after_commit() -> Result<()> {
        for commit in [false, true] {
            let temp = tempfile::tempdir()?;
            let root = Paths::new(temp.path())?;
            let key = Uuid::new_v4().to_string();
            let live = root.data(&format!("imports/{key}"))?;
            fs::create_dir_all(live.join("files"))?;
            fs::write(
                live.join("stage.json"),
                serde_json::json!({"roomId":1,"token":key}).to_string(),
            )?;
            fs::write(live.join("files/manifest.json"), "original")?;
            {
                let mut db = crate::migrations::open(&root)?;
                let tx = db.transaction_with_behavior(Immediate)?;
                hide(&root, &tx, &key)?;
                assert!(!live.exists());
                if commit {
                    tx.commit()?
                }
            }
            for _ in 0..2 {
                let db = crate::migrations::open(&root)?;
                assert!(!CAMPAIGN.exists(&db)?);
                assert_eq!(
                    fs::read_dir(root.data("imports")?)?.count(),
                    usize::from(!commit)
                );
                assert_eq!(
                    fs::read_to_string(live.join("files/manifest.json")).ok(),
                    (!commit).then_some("original".to_owned())
                );
            }
        }
        Ok(())
    }
}
