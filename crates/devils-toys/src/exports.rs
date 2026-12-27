//! Pin immutable uploads while the request is serialized, then release the
//! application thread before doing compression. The ZIP is private until every
//! entry completes and the caller's session and room grant are checked again.
use crate::{
    auth,
    config::Config,
    store::{DB, connect},
};
use anyhow::{Result, ensure};
use devils_archives::{Plan, Source, checked_name, write_plan};
use serde::Deserialize;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, BufWriter, Seek, Write},
};
use tempfile::TempDir;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Export {
    pub files: Plan,
    pub room_id: i64,
}
// A dropped HTTP request cannot cancel a blocking task. Stop between
// buffered writes instead of finishing a large archive that nobody can read.
struct ArchiveFile<F> {
    file: File,
    cancelled: F,
}
impl<F: Fn() -> bool> Write for ArchiveFile<F> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        if (self.cancelled)() {
            return Err(io::Error::from(io::ErrorKind::ConnectionAborted));
        }
        self.file.write(data)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}
impl<F> Seek for ArchiveFile<F> {
    fn seek(&mut self, at: io::SeekFrom) -> io::Result<u64> {
        self.file.seek(at)
    }
}
pub const SPACE_ERROR: &str = "Not enough free space for a campaign export.";
pub struct Snapshot {
    pub directory: TempDir,
    export: Export,
    session: String,
    grant: Option<crate::cli_keys::Grant>,
    account: i64,
}
impl Snapshot {
    pub fn pin(r: &crate::api::Request, export: Export) -> Result<Self> {
        let (config, db, session) = (r.config, r.db, r.session());
        let user = r.account()?;
        ensure!(
            auth::can_configure(db, &user, export.room_id, session)?,
            "No room access"
        );
        let directory = tempfile::Builder::new()
            .prefix("job-")
            .tempdir_in(config.paths.data("exports")?)?;
        let mut linked = HashMap::new();
        let files = directory.path().join("files");
        fs::create_dir(&files)?;
        // Stored uploads occupy their full size for every occurrence in
        // the ZIP. Avoid guessing the compressed size of text or markdown.
        let mut required = 22u64; // minimum end-of-directory record
        for (name, source) in &export.files {
            required = required.saturating_add(76 + 2 * name.len() as u64);
            if let Source::Upload { upload, stored } = source {
                let bytes = if let Some(bytes) = linked.get(upload.as_str()) {
                    *bytes
                } else {
                    ensure!(!checked_name(upload)?.contains('/'), "Invalid upload name");
                    let path = config.paths.data(&format!("uploads/{upload}"))?;
                    let meta = path.symlink_metadata()?;
                    ensure!(meta.is_file(), "Missing export file");
                    fs::hard_link(path, files.join(upload))?;
                    linked.insert(upload.as_str(), meta.len());
                    meta.len()
                };
                if *stored {
                    required = required.saturating_add(bytes);
                }
            }
        }
        if fs4::available_space(directory.path())? < required {
            return Err(crate::api::reject(507, SPACE_ERROR));
        }
        Ok(Self {
            directory,
            export,
            session: session.to_owned(),
            grant: crate::cli_keys::Grant::read(r.data)?,
            account: user.id,
        })
    }
    pub fn pack(
        self,
        config: &Config,
        cancelled: impl Fn() -> bool,
    ) -> Result<Option<(File, TempDir)>> {
        let root = self.directory.path();
        let file = File::options()
            .read(true)
            .write(true)
            .create_new(true)
            .open(root.join("campaign.zip"))?;
        let mut zip = BufWriter::new(ArchiveFile { file, cancelled });
        write_plan(&self.export.files, &root.join("files"), &mut zip)?;
        zip.flush()?;
        zip.rewind()?;
        let db = connect(&config.paths.data(DB)?)?;
        let user = match self.grant {
            Some(grant) => grant.resolve(&db)?,
            None => auth::lookup(&db, &self.session)?,
        };
        if let Some(account) = user
            && account.id == self.account
            && auth::can_configure(&db, &account, self.export.room_id, &self.session)?
        {
            if !account.is_admin {
                let state = crate::maintenance::read(&db)?;
                if state.enabled {
                    return Err(crate::api::paused(&state.message));
                }
            }
            Ok(Some((
                zip.into_inner().map_err(|e| e.into_error())?.file,
                self.directory,
            )))
        } else {
            Ok(None)
        }
    }
}
