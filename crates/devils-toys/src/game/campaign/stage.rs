//! One serialized importer per process. The application thread can answer
//! other requests while this worker inflates, checks and hashes the files.
//! The permit travels into the commit task, even if the client disconnects.
use super::*;
use crate::{
    app::{App, Task},
    config::Config,
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};
use tempfile::{TempDir, TempPath};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};
use uuid::Uuid;

fn uuid(token: &str) -> bool {
    token.len() == 36 && Uuid::parse_str(token).is_ok_and(|id| id.to_string() == token)
}
fn root(config: &Config, token: &str) -> Result<PathBuf> {
    if !uuid(token) {
        return Err(expired(false));
    }
    config.paths.data(&format!("imports/{token}"))
}
fn expired(delete: bool) -> anyhow::Error {
    missing(if delete {
        "That upload has expired."
    } else {
        "That upload has expired. Upload the campaign again."
    })
}
pub(super) fn record(dir: &Path) -> Option<Value> {
    let path = dir.join("stage.json");
    let m = path.symlink_metadata().ok()?;
    if !m.is_file() || m.len() > 1024 * 1024 {
        return None;
    }
    let v: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    v["roomId"].as_i64().map(|_| v)
}
fn reap(config: &Config, imports: &Path) -> Result<()> {
    let hours = config.settings["DEVILS_TOYS_CAMPAIGN_STAGE_TTL_HOURS"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|v| v.is_finite() && *v >= 0.)
        .unwrap_or(24.);
    let now = OffsetDateTime::now_utc();
    for entry in fs::read_dir(imports)? {
        let e = entry?;
        let name = e.file_name().to_string_lossy().into_owned();
        if !e.file_type()?.is_dir() || (!uuid(&name) && !name.starts_with(".campaign-")) {
            continue;
        }
        let dir = e.path();
        let when = record(&dir)
            .and_then(|r| OffsetDateTime::parse(text(&r["createdAt"]), &Rfc3339).ok())
            .or_else(|| e.metadata().ok()?.modified().ok().map(OffsetDateTime::from));
        if when.is_some_and(|at| (now - at).as_seconds_f64() >= hours * 3600.) {
            fs::remove_dir_all(dir)?
        }
    }
    Ok(())
}
pub struct Stage {
    pub directory: PathBuf,
    pub record: Value,
    scratch: Option<TempDir>,
}
impl Stage {
    pub fn token(&self) -> &str {
        text(&self.record["token"])
    }
    pub fn publish(&mut self, g: &Game) -> Result<()> {
        let Some(dir) = self.scratch.take() else {
            return Ok(());
        };
        let dest = root(g.config, self.token())?;
        self.record["accountId"] = json!(g.user.id);
        self.record["createdAt"] = json!(api::iso_now()?);
        fs::write(dir.path().join("stage.json"), wire::pretty(&self.record))?;
        anyhow::ensure!(!dest.try_exists()?, "Campaign stage already exists.");
        fs::rename(dir.path(), dest)?;
        Ok(())
    }
    pub fn discard(&self) {
        if self.scratch.is_none() {
            let _ = fs::remove_dir_all(&self.directory);
        }
    }
}
pub struct Job {
    pub(super) stage: Stage,
    pub(super) campaign: Campaign,
    pub(super) proofs: HashMap<String, bundle::Proof>,
    _guard: OwnedSemaphorePermit,
}
fn read(
    config: Config,
    data: &Value,
    file: Option<TempPath>,
    guard: OwnedSemaphorePermit,
) -> Result<Job> {
    use bundle::{Caps, Inventory, Source};
    let caps = Caps::from(&config);
    let room = text(&data["params"]["roomId"])
        .parse::<i64>()
        .unwrap_or_default();
    let delete = data["method"] == "DELETE";
    let (stage, source) = if let Some(archive) = file {
        let imports = config.paths.data("imports")?;
        fs::create_dir_all(&imports)?;
        reap(&config, &imports)?;
        let scratch = tempfile::Builder::new()
            .prefix(".campaign-")
            .tempdir_in(&imports)?;
        let directory = scratch.path().to_path_buf();
        let dir = directory.join("files");
        let index = Inventory::extract(&archive, &dir, &caps).map_err(public)?;
        let record = json!({"token":Uuid::new_v4().to_string(),"roomId":room,"archiveName":data["upload"]["originalname"],"bytes":index.bytes});
        (
            Stage {
                record,
                directory,
                scratch: Some(scratch),
            },
            Source { dir, index },
        )
    } else {
        let token = text(&data["params"]["token"]);
        let directory = root(&config, token).map_err(|_| expired(delete))?;
        let record = record(&directory)
            .filter(|v| v["roomId"] == room && v["token"] == token)
            .ok_or_else(|| expired(delete))?;
        let dir = config.paths.data(&format!("imports/{token}/files"))?;
        let index = if delete {
            Inventory::default()
        } else {
            if !dir.is_dir() {
                return Err(expired(false));
            }
            Inventory::inspect(&dir, &caps).map_err(public)?
        };
        (
            Stage {
                directory,
                record,
                scratch: None,
            },
            Source { dir, index },
        )
    };
    let campaign = if delete {
        Campaign::default()
    } else {
        source
            .campaign(text(&stage.record["archiveName"]))
            .map_err(public)?
    };
    let proofs = source.proofs(&campaign)?;
    Ok(Job {
        _guard: guard,
        stage,
        campaign,
        proofs,
    })
}

pub async fn request(
    app: &App,
    config: &Config,
    slots: Arc<Semaphore>,
    data: Value,
    file: Option<TempPath>,
) -> Result<Output> {
    let preflight = app.request(data.clone(), None).await?;
    if preflight.status != 204 {
        return Ok(preflight);
    }
    let guard = slots.acquire_owned().await?;
    let cfg = config.clone();
    let (data, work) = tokio::task::spawn_blocking(move || {
        let work = read(cfg, &data, file, guard);
        (data, work)
    })
    .await?;
    let (send, recv) = oneshot::channel();
    app.tx
        .send(Task::Campaign(data, Box::new(work), send))
        .await
        .map_err(|_| anyhow::anyhow!("Server stopped"))?;
    recv.await?
}
