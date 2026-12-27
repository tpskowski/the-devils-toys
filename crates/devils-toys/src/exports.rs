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
    collections::HashSet,
    fs::{self, File},
    io::{BufWriter, Seek, Write},
};
use tempfile::TempDir;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Export {
    pub files: Plan,
    pub room_id: i64,
}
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
        let mut linked = HashSet::new();
        let files = directory.path().join("files");
        fs::create_dir(&files)?;
        for source in export.files.values() {
            if let Source::Upload { upload, .. } = source
                && linked.insert(upload.as_str())
            {
                ensure!(!checked_name(upload)?.contains('/'), "Invalid upload name");
                let path = config.paths.data(&format!("uploads/{upload}"))?;
                ensure!(path.is_file(), "Missing export file");
                fs::hard_link(path, files.join(upload))?;
            }
        }
        Ok(Self {
            directory,
            export,
            session: session.to_owned(),
            grant: crate::cli_keys::Grant::read(r.data)?,
            account: user.id,
        })
    }
    pub fn pack(self, config: &Config) -> Result<Option<(File, TempDir)>> {
        let root = self.directory.path();
        let mut zip = BufWriter::new(
            File::options()
                .read(true)
                .write(true)
                .create_new(true)
                .open(root.join("campaign.zip"))?,
        );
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
            Ok(Some((zip.into_inner()?, self.directory)))
        } else {
            Ok(None)
        }
    }
}
