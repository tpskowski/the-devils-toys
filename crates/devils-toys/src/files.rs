//! File access for the application uses two roots. Nothing in the
//! repository outside the build manifest is reachable from the executable.
use crate::bridge::Reply;
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub static ASSETS: &[(&str, &[u8])] = include!(concat!(env!("OUT_DIR"), "/assets.rs"));
pub fn asset(name: &str) -> Option<&'static [u8]> {
    ASSETS
        .binary_search_by_key(&name, |e| e.0)
        .ok()
        .map(|i| ASSETS[i].1)
}
fn asset_folder(name: &str) -> bool {
    let prefix = format!("{name}/");
    ASSETS.iter().any(|(n, _)| n.starts_with(&prefix))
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
    fn app(&self, op: &str, name: &str) -> Result<Reply> {
        let body = asset(name);
        let is_dir = body.is_none() && asset_folder(name);
        let result = match op {
            "exists" => json!(body.is_some() || is_dir),
            "stat" => {
                ensure!(body.is_some() || is_dir, "Asset not found");
                json!({"kind":if is_dir{"dir"}else{"file"},"size":body.map_or(0,<[u8]>::len),"mtimeMs":0})
            }
            "read" => return Ok(Reply::Bytes(body.context("Unknown asset")?.to_vec())),
            "text" => json!(std::str::from_utf8(body.context("Unknown asset")?)?),
            "readdir" => {
                let prefix = format!("{name}/");
                let names = ASSETS
                    .iter()
                    .filter_map(|(n, _)| n.strip_prefix(&prefix)?.split('/').next())
                    .collect::<std::collections::BTreeSet<_>>();
                json!(names)
            }
            _ => bail!("The application directory is read only"),
        };
        Ok(Reply::Data(result))
    }
    pub fn io(&self, op: &str, args: &Value, bytes: &[u8]) -> Result<Reply> {
        let raw = args
            .as_str()
            .or_else(|| args[0].as_str())
            .context("Missing path")?;
        if let Some(name) = raw.strip_prefix("/app/") {
            return self.app(op, name);
        }
        let path = self.resolve(raw)?;
        let data = match op {
            "exists" => json!(path.try_exists()?),
            "stat" => {
                let meta = path.symlink_metadata()?;
                let kind = if meta.is_dir() {
                    "dir"
                } else if meta.is_file() {
                    "file"
                } else {
                    "link"
                };
                let time = meta
                    .modified()?
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64;
                json!({"kind":kind,"size":meta.len(),"mtimeMs":time})
            }
            "mkdir" => {
                if args[1] == true {
                    fs::create_dir_all(path)?;
                } else {
                    fs::create_dir(path)?;
                }
                Value::Null
            }
            "mkdirTemp" => {
                let parent = path.parent().context("Unknown parent")?;
                let dir = tempfile::Builder::new()
                    .prefix(path.file_name().context("Missing name")?)
                    .tempdir_in(parent)?
                    .keep();
                json!(format!(
                    "/data/{}",
                    dir.strip_prefix(&self.root)?
                        .to_string_lossy()
                        .replace('\\', "/")
                ))
            }
            "readdir" => {
                let mut names = fs::read_dir(path)?
                    .map(|f| {
                        f?.file_name()
                            .into_string()
                            .map_err(|_| anyhow::anyhow!("Invalid filename"))
                    })
                    .collect::<Result<Vec<_>>>()?;
                names.sort();
                json!(names)
            }
            "text" => json!(String::from_utf8_lossy(&fs::read(path)?)),
            "read" => return Ok(Reply::Bytes(fs::read(path)?)),
            "slice" => {
                let mut file = File::open(path)?;
                file.seek(SeekFrom::Start(args[1].as_u64().unwrap_or(0)))?;
                let mut part = Vec::new();
                file.take(args[2].as_u64().context("Missing size")?)
                    .read_to_end(&mut part)?;
                return Ok(Reply::Bytes(part));
            }
            "write" => {
                let mut opts = OpenOptions::new();
                opts.write(true);
                match args[1].as_str() {
                    Some("a") => opts.create(true).append(true),
                    Some("wx") => opts.create_new(true),
                    Some("w") => opts.create(true).truncate(true),
                    _ => bail!("Invalid file operation"),
                };
                opts.open(path)?.write_all(bytes)?;
                Value::Null
            }
            "remove" => {
                ensure!(path != self.root, "Cannot remove root directory");
                let result = if args[1] == true && path.is_dir() {
                    fs::remove_dir_all(path)
                } else {
                    fs::remove_file(path)
                };
                if let Err(e) = result
                    && !(args[2] == true && e.kind() == std::io::ErrorKind::NotFound)
                {
                    return Err(e.into());
                }
                Value::Null
            }
            "link" | "copy" | "rename" => {
                let target = self.resolve(args[1].as_str().context("Missing destination")?)?;
                ensure!(path != self.root && target != self.root, "Invalid filename");
                match op {
                    "rename" => fs::rename(path, target)?,
                    "link" => fs::hard_link(path, target)?,
                    _ => {
                        if args[2] == 1 {
                            std::io::copy(&mut File::open(path)?, &mut File::create_new(target)?)?;
                        } else {
                            fs::copy(path, target)?;
                        }
                    }
                }
                Value::Null
            }
            _ => bail!("Unknown file operation: {op}"),
        };
        Ok(Reply::Data(data))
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
