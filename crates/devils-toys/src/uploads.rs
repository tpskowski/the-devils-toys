//! Recoverable publication and removal of room uploads.
//!
//! Pin the exact file behind a same-volume hard link *before* publishing a
//! fresh UUID or dropping an existing reference. The DB references after
//! commit/rollback determine whether the original should remain. Recovery
//! never unlinks a different file that happens to have reused the same name.
use crate::{
    api::{Request, reject},
    files::Paths,
};
use anyhow::{Result, ensure};
use rusqlite::{Connection, Transaction, TransactionBehavior::Immediate};
use std::{
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

const JOURNAL: &str = "uploads/.pending";
const STORED: &str = "SELECT COALESCE((SELECT SUM(size) FROM media),0)
  + COALESCE((SELECT SUM(portrait_size) FROM characters),0)
  + COALESCE((SELECT SUM(portrait_size) FROM group_hirelings),0)
  + COALESCE((SELECT SUM(portrait_size) FROM group_assets),0)";
const USED: &str = "SELECT EXISTS(SELECT 1 FROM media WHERE stored_name=?1
   UNION ALL SELECT 1 FROM characters WHERE portrait_stored_name=?1
   UNION ALL SELECT 1 FROM group_hirelings WHERE portrait_stored_name=?1
   UNION ALL SELECT 1 FROM group_assets WHERE portrait_stored_name=?1)";

pub fn path(paths: &Paths, name: &str) -> Result<PathBuf> {
    ensure!(
        !name.is_empty() && !name.contains(['/', '\\']) && name != ".pending",
        "Invalid upload name"
    );
    paths.data(&format!("uploads/{name}"))
}
fn journal(paths: &Paths, name: &str) -> Result<PathBuf> {
    paths.data(&format!("{JOURNAL}/{name}"))
}
fn sync(dir: &Path) -> Result<()> {
    #[cfg(unix)]
    fs::File::open(dir)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}
fn cleanup(paths: &Paths, db: &Connection, name: &str) -> Result<()> {
    let target = path(paths, name)?;
    let link = journal(paths, name)?;
    if !link.try_exists()? {
        return Ok(());
    }
    ensure!(link.is_file(), "Invalid upload journal");
    if target.try_exists()?
        && same_file::is_same_file(&link, &target)?
        && !db
            .prepare_cached(USED)?
            .query_row([name], |r| r.get::<_, bool>(0))?
    {
        fs::remove_file(&target)?;
        sync(&paths.data("uploads")?)?;
    }
    fs::remove_file(&link)?;
    Ok(())
}
pub fn recover(paths: &Paths, db: &Connection) -> Result<()> {
    let dir = paths.data(JOURNAL)?;
    if dir.try_exists()? {
        for item in fs::read_dir(&dir)? {
            let name = item?
                .file_name()
                .into_string()
                .map_err(|_| anyhow::anyhow!("Invalid upload journal"))?;
            cleanup(paths, db, &name)?;
        }
        sync(&dir)?;
    }
    Ok(())
}
pub fn limit_mb(r: &Request, key: &str, default: f64) -> f64 {
    r.config.settings[key]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n >= 0.)
        .unwrap_or(default)
}
pub fn check(r: &Request, extra: i64) -> Result<()> {
    let used: i64 = r.db.query_row(STORED, [], |row| row.get(0))?;
    let limit = (limit_mb(r, "DEVILS_TOYS_UPLOAD_LIMIT_MB", 1024.) * 1048576.) as i64;
    if used.saturating_add(extra) > limit {
        return Err(reject(
            413,
            "The server upload-storage allowance has been reached.",
        ));
    }
    Ok(())
}
pub struct Batch<'a> {
    paths: &'a Paths,
    names: Vec<String>,
}
impl Batch<'_> {
    fn pin(&mut self, source: &Path, name: &str) -> Result<PathBuf> {
        let link = journal(self.paths, name)?;
        if self.names.is_empty() {
            fs::create_dir_all(self.paths.data(JOURNAL)?)?;
        }
        fs::hard_link(source, &link)?;
        self.names.push(name.into());
        sync(&self.paths.data(JOURNAL)?)?;
        Ok(link)
    }
    pub fn add(&mut self, source: &Path, extension: &str) -> Result<String> {
        ensure!(
            extension.bytes().all(|c| c.is_ascii_alphanumeric()),
            "Invalid upload extension"
        );
        let mut name = Uuid::new_v4().to_string();
        if !extension.is_empty() {
            name.push('.');
            name.push_str(extension)
        }
        let target = path(self.paths, &name)?;
        ensure!(
            !target.try_exists()? && source.symlink_metadata()?.is_file(),
            "Invalid incoming file"
        );
        fs::OpenOptions::new()
            .write(true)
            .open(source)?
            .sync_all()?;
        let link = self.pin(source, &name)?;
        fs::hard_link(link, &target)?;
        sync(&self.paths.data("uploads")?)?;
        Ok(name)
    }
    pub fn remove(&mut self, name: &str) -> Result<()> {
        if let Ok(source) = path(self.paths, name)
            && source.is_file()
            && !self.names.iter().any(|n| n == name)
        {
            self.pin(&source, name)?;
        }
        Ok(())
    }
}
pub fn edit<T>(r: &Request, f: impl FnOnce(&mut Batch) -> Result<T>) -> Result<T> {
    let tx = Transaction::new_unchecked(r.db, Immediate)?;
    let mut files = Batch {
        paths: &r.config.paths,
        names: Vec::new(),
    };
    let result = match f(&mut files) {
        Ok(value) => tx.commit().map(|()| value).map_err(anyhow::Error::from),
        Err(e) => {
            drop(tx);
            Err(e)
        }
    };
    // Once committed, never signal failure to the caller on a cleanup
    // error: it would invite a duplicate upload on retry. Restart retries
    // any left-over links while holding the same database write lock.
    if !files.names.is_empty() {
        let clean = || -> Result<()> {
            let guard = Transaction::new_unchecked(r.db, Immediate)?;
            for name in files.names {
                cleanup(files.paths, r.db, &name)?;
            }
            sync(&files.paths.data(JOURNAL)?)?;
            guard.commit()?;
            Ok(())
        };
        if clean().is_err() {
            r.config.log(
                "warn",
                "Upload cleanup deferred until restart",
                serde_json::Value::Null,
            );
        }
    }
    result
}

/// Validate incrementally. A UTF-8 scalar may be split across two reads.
pub fn markdown(source: &Path) -> bool {
    use std::io::Read;
    let Ok(mut f) = fs::File::open(source) else {
        return false;
    };
    let mut buf = vec![0u8; 64 * 1024];
    let mut pending = 0;
    loop {
        let Ok(n) = f.read(&mut buf[pending..]) else {
            return false;
        };
        if n == 0 {
            return pending == 0;
        }
        let end = pending + n;
        if buf[..end].contains(&0) {
            return false;
        }
        pending = match std::str::from_utf8(&buf[..end]) {
            Ok(_) => 0,
            Err(e) if e.error_len().is_none() => {
                buf.copy_within(e.valid_up_to()..end, 0);
                end - e.valid_up_to()
            }
            _ => return false,
        };
    }
}
pub fn signature(path: &Path, mime: &str) -> bool {
    use std::io::Read;
    let mut bytes = [0u8; 12];
    if fs::File::open(path)
        .and_then(|mut file| file.read(&mut bytes))
        .is_err()
    {
        return false;
    }
    match mime {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(&[255, 216, 255]),
        "image/webp" => bytes.starts_with(b"RIFF") && &bytes[8..] == b"WEBP",
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_publish_remove_and_filename_reuse() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let paths = Paths::new(tmp.path())?;
        let db = Connection::open_in_memory()?;
        db.execute_batch("CREATE TABLE media(stored_name TEXT); CREATE TABLE characters(portrait_stored_name TEXT);
            CREATE TABLE group_assets(portrait_stored_name TEXT);CREATE TABLE group_hirelings(portrait_stored_name TEXT);")?;
        fs::create_dir(paths.data("uploads")?)?;
        let scratch = paths.data("source")?;
        fs::write(&scratch, "test")?;
        for commit in [false, true] {
            let tx = Transaction::new_unchecked(&db, Immediate)?;
            let mut b = Batch {
                paths: &paths,
                names: vec![],
            };
            let name = b.add(&scratch, "jpg")?;
            tx.execute("INSERT INTO media VALUES(?)", [&name])?;
            if commit {
                tx.commit()?
            } else {
                tx.rollback()?
            }
            recover(&paths, &db)?;
            let file = path(&paths, &name)?;
            assert_eq!(file.exists(), commit);
            if !commit {
                continue;
            }
            for delete in [false, true] {
                let tx = Transaction::new_unchecked(&db, Immediate)?;
                let mut b = Batch {
                    paths: &paths,
                    names: vec![],
                };
                b.remove(&name)?;
                tx.execute("DELETE FROM media WHERE stored_name=?", [&name])?;
                if delete {
                    tx.commit()?
                } else {
                    tx.rollback()?
                }
                recover(&paths, &db)?;
                assert_eq!(file.exists(), !delete);
            }
        }
        let mut b = Batch {
            paths: &paths,
            names: vec![],
        };
        let name = b.add(&scratch, "jpg")?;
        let file = path(&paths, &name)?;
        fs::remove_file(&file)?;
        fs::write(&file, "unrelated")?;
        recover(&paths, &db)?;
        recover(&paths, &db)?;
        assert_eq!(fs::read_to_string(&file)?, "unrelated");
        assert_eq!(fs::read_dir(paths.data(JOURNAL)?)?.count(), 0);
        Ok(())
    }
}
