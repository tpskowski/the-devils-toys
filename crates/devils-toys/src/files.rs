//! File access for the application uses two roots. Nothing in the
//! repository outside the build manifest is reachable from the executable.
use anyhow::{Context, Result, ensure};
use std::path::{Path, PathBuf};

pub static ASSETS: &[(&str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/assets.rs"));
pub fn asset(name: &str) -> Option<&'static [u8]> {
    ASSETS
        .binary_search_by_key(&name, |e| e.0)
        .ok()
        .map(|i| ASSETS[i].1)
}
pub fn system_schema() -> &'static [u8] {
    asset("schema/devilsystem-2.schema.json").expect("generated system schema")
}

#[derive(Clone)]
pub struct Paths {
    pub root: PathBuf,
}
impl Paths {
    pub fn new(path: &Path) -> Result<Self> {
        Ok(Self {
            root: path.canonicalize()?,
        })
    }
    pub fn data(&self, name: &str) -> Result<PathBuf> {
        let mut out = self.root.clone();
        for part in name.split('/') {
            if part.is_empty() {
                continue;
            }
            ensure!(
                part != ".." && part != "." && !part.contains(['\\', ':', '\0']),
                "Invalid data path"
            );
            out.push(part);
            match out.symlink_metadata() {
                Ok(meta) => ensure!(
                    !meta.is_symlink(),
                    "Symlinks are not allowed in this directory"
                ),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(out)
    }
    pub fn resolve(&self, path: &str) -> Result<PathBuf> {
        if path == "/data" {
            return Ok(self.root.clone());
        }
        self.data(
            path.strip_prefix("/data/")
                .context("Outside data directory")?,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn two_roots_are_disjoint() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::new(tmp.path()).unwrap();
        for path in [
            "/app/foo",
            "/data/../../ex",
            "/data/a\\b",
            "/data/C:etc",
            "/data-other/x",
        ] {
            assert!(paths.resolve(path).is_err());
        }
        assert!(asset("devils-tables.md").is_some());
        assert!(asset("server/src/db.ts").is_none());
        assert!(asset(".data/devils-toys.sqlite").is_none());
    }
}
