//! Only the game accepts multipart files and creates campaign exports.
//! Acquire its lifetime lock before touching scratch files. The editor and
//! offline commands can open the same database without reclaiming live work.
use crate::config::{Config, Mode};
use anyhow::{Context, Result};
use std::fs::{self, File};

pub fn start(config: &Config) -> Result<Option<File>> {
    if config.mode != Mode::Game {
        return Ok(None);
    }
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(config.paths.data(".game-transfers.lock")?)?;
    lock.try_lock().context(
        "Cannot claim transfers for this data directory. Check for another game process.",
    )?;
    for (folder, prefix, directory) in [("incoming", "request-", false), ("exports", "job-", true)]
    {
        for entry in fs::read_dir(config.paths.data(folder)?)? {
            let entry = entry?;
            // Match only the private tempfile names used by this host.
            if !entry
                .file_name()
                .to_str()
                .and_then(|s| s.strip_prefix(prefix))
                .is_some_and(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
            {
                continue;
            }
            let kind = entry.file_type()?;
            if directory && kind.is_dir() {
                // Older builds left no marker. A user directory such as
                // job-backup must survive even though its name also matches.
                let mut known = true;
                for child in fs::read_dir(entry.path())? {
                    let child = child?;
                    let ty = child.file_type()?;
                    if !(child.file_name() == "campaign.zip" && ty.is_file()
                        || child.file_name() == "files" && ty.is_dir())
                    {
                        known = false;
                        break;
                    }
                }
                if known {
                    fs::remove_dir_all(entry.path())?;
                }
            } else if !directory && kind.is_file() {
                fs::remove_file(entry.path())?;
            }
        }
    }
    Ok(Some(lock))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_new_game_can_reclaim_abandoned_transfers() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let root = tmp.path();
        let load = |mode| Config::load(mode, Some(root.to_owned()), None, None);
        let game = load(Mode::Game)?;
        let lease = start(&game)?;
        let job = tempfile::Builder::new()
            .prefix("job-")
            .tempdir_in(root.join("exports"))?
            .keep();
        let (_, upload) = tempfile::Builder::new()
            .prefix("request-")
            .tempfile_in(root.join("incoming"))?
            .keep()?;
        let original = root.join("uploads/original");
        fs::write(&original, b"media")?;
        fs::create_dir(job.join("files"))?;
        fs::hard_link(&original, job.join("files/copy"))?;
        fs::write(job.join("campaign.zip"), b"partial")?;
        fs::write(root.join("incoming/request-notes.txt"), b"keep")?;
        fs::create_dir(root.join("exports/job-backup"))?;
        fs::write(root.join("exports/job-backup/notes"), b"keep")?;
        assert!(start(&load(Mode::Tables)?)?.is_none());
        assert!(start(&game).is_err());
        assert!(job.exists() && upload.exists());
        drop(lease);
        let _next = start(&game)?;
        assert!(!job.exists() && !upload.exists());
        assert_eq!(fs::read(original)?, b"media");
        assert!(root.join("incoming/request-notes.txt").exists());
        assert!(root.join("exports/job-backup/notes").exists());
        Ok(())
    }
}
