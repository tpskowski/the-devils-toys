//! Fetch catalogue and marker metadata without holding an application write
//! transaction. Download and validation are bounded independently of uploads.
use super::*;
use crate::{
    app::{App, Task},
    author::{content::limits, metadata},
    config::Config,
    download::{Download, Transport},
    store::{DB, connect},
};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    env,
    time::{Duration, Instant},
};
use tokio::{
    sync::{Mutex, OnceCell, Semaphore, oneshot},
    task::spawn_blocking,
};

const DEFAULT_INDEX: &str =
    "https://raw.githubusercontent.com/tpskowski/devils-toys-systems/main/index.json";
const IMPORT_HINT: &str = "Name a catalogue id, or a repository and ref.";
const ACK_HINT: &str = "That breaking-change acknowledgement is invalid.";
const JSON: &str = "application/json";
#[derive(Deserialize)]
struct Index {
    #[serde(rename = "formatVersion")]
    version: u8,
    systems: Vec<Entry>,
}
#[derive(Deserialize, Serialize, Clone)]
struct Entry {
    id: String,
    name: String,
    #[serde(default)]
    tagline: String,
    repository: String,
    #[serde(default = "main_ref", rename = "ref")]
    branch: String,
    #[serde(default)]
    license: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    homepage: String,
}
fn main_ref() -> String {
    "main".into()
}
fn check_repo(repo: &str, branch: &str) -> Result<()> {
    static REPO: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[A-Za-z0-9._-]{1,100}/[A-Za-z0-9._-]{1,100}$").unwrap());
    static BRANCH: LazyLock<Regex> =
        LazyLock::new(|| Regex::new("^[A-Za-z0-9._/-]{1,200}$").unwrap());
    ensure!(
        REPO.is_match(repo) && repo.split('/').all(|s| s != "." && s != ".."),
        r#""{repo}" is not an owner/repository name."#
    );
    ensure!(
        BRANCH.is_match(branch) && !branch.contains(".."),
        r#""{branch}" is not a usable branch, tag, or commit."#
    );
    Ok(())
}
fn update_state(installed: &str, available: &str) -> &'static str {
    let (left, right) = (installed.trim(), available.trim());
    if left.is_empty() || right.is_empty() {
        return "unknown";
    }
    if left == right {
        return "current";
    }
    let parse = |s: &str| {
        s.split('.')
            .map(|part| {
                if part.is_empty() || !part.bytes().all(|c| c.is_ascii_digit()) {
                    return None;
                }
                part.parse::<f64>().ok()
            })
            .collect::<Option<Vec<_>>>()
    };
    let (Some(l), Some(r)) = (parse(left), parse(right)) else {
        return "differs";
    };
    for idx in 0..l.len().max(r.len()) {
        let a = l.get(idx).copied().unwrap_or_default();
        let b = r.get(idx).copied().unwrap_or_default();
        if b > a {
            return "newer";
        }
        if b < a {
            return "differs";
        }
    }
    "current"
}
fn ack_valid(data: &Value) -> bool {
    data.get("acknowledgeBreaking").is_none_or(|value| {
        value.as_str().is_some_and(|s| {
            s.len() == 64
                && s.bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        })
    })
}
/// Keep the exact installed row across a network round trip. Compare it under
/// the install transaction before a download can replace newer local data.
pub(super) struct Update {
    row: Stored,
    decision: Option<&'static str>,
}

impl Update {
    pub(super) fn verify(&self, current: Option<&Stored>, next: &Release) -> Result<()> {
        if let Some(decision) = self.decision {
            if current.is_none_or(|row| !row.same_installation(&self.row)) {
                return Err(bad(
                    "The installed system changed during the download. Check for updates again.",
                ));
            }
            if update_state(
                self.row.version(),
                next.version.as_deref().unwrap_or_default(),
            ) != decision
            {
                return Err(bad(
                    "The repository release changed during the download. Check for updates again.",
                ));
            }
        } else if current.and_then(|row| row.source.as_ref()) != self.row.source.as_ref() {
            return Err(reject(
                409,
                "The installed system or its source changed during the update. Check for updates again.",
            ));
        }
        Ok(())
    }
}

pub struct Service {
    client: OnceCell<Transport>,
    url: String,
    ttl: Duration,
    index: Mutex<Option<(Instant, Vec<Entry>)>>,
    markers: Mutex<HashMap<String, (Instant, Release)>>,
    requests: Semaphore,
    network: Semaphore,
}
impl Default for Service {
    fn default() -> Self {
        Self {
            client: OnceCell::new(),
            url: env::var("DEVILS_TOYS_SYSTEM_CATALOG_URL")
                .unwrap_or_else(|_| DEFAULT_INDEX.to_owned()),
            ttl: Duration::from_secs(
                env::var("DEVILS_TOYS_SYSTEM_CATALOG_TTL")
                    .ok()
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(300),
            ),
            index: Mutex::default(),
            markers: Mutex::default(),
            requests: Semaphore::new(4),
            network: Semaphore::new(6),
        }
    }
}
impl Service {
    async fn download(&self, target: String, accept: &str) -> Result<Vec<u8>> {
        let _slot = self.network.acquire().await?;
        let client = self
            .client
            .get_or_try_init(|| async { Transport::new() })
            .await?;
        client
            .get(Download {
                target,
                accept: accept.into(),
                limit: limits()?.bytes,
                theme: false,
            })
            .await
    }
    async fn catalog(&self) -> Result<Vec<Entry>> {
        if self.url.is_empty() {
            return Ok(vec![]);
        }
        if let Some((when, rows)) = &*self.index.lock().await
            && when.elapsed() < self.ttl
        {
            return Ok(rows.clone());
        }
        let data = self.download(self.url.clone(), JSON).await?;
        let result: Index =
            serde_json::from_slice(&data).context("The catalogue is not a valid system index.")?;
        ensure!(
            result.version == 1,
            "The catalogue is not a valid system index."
        );
        for entry in &result.systems {
            check_repo(&entry.repository, &entry.branch)?;
        }
        if !self.ttl.is_zero() {
            *self.index.lock().await = Some((Instant::now(), result.systems.clone()));
        }
        Ok(result.systems)
    }
    async fn marker(&self, repo: &str, branch: &str) -> Result<Release> {
        check_repo(repo, branch)?;
        let url = format!("https://raw.githubusercontent.com/{repo}/{branch}/devilsystem.json");
        if let Some((when, value)) = self.markers.lock().await.get(&url)
            && when.elapsed() < self.ttl
        {
            return Ok(value.clone());
        }
        let data = self.download(url.clone(), JSON).await?;
        let raw: Value = serde_json::from_slice(&data)
            .with_context(|| format!("{repo} did not answer with a readable devilsystem.json."))?;
        let value = metadata::parse(&raw, false).with_context(|| {
            format!("{repo}'s devilsystem.json at {branch} is not a valid system marker.")
        })?;
        if !self.ttl.is_zero() {
            let mut cache = self.markers.lock().await;
            cache.retain(|_, (time, _)| time.elapsed() < self.ttl);
            if cache.len() < 1024 {
                cache.insert(url, (Instant::now(), value.clone()));
            }
        }
        Ok(value)
    }
    async fn update(&self, row: &Stored) -> Value {
        let mut answer = json!({"id":row.id,"name":row.name,"state":"unsourced","installedVersion":row.version(),
            "availableVersion":"","breaking":false,"releaseNotes":[],"releaseFingerprint":"","repository":"","ref":"","reason":""});
        let Some(s) = &row.source else {
            return answer;
        };
        let repo = s["repository"].as_str().unwrap_or_default();
        let branch = s["ref"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("main");
        answer["repository"] = json!(repo);
        answer["ref"] = json!(branch);
        if (7..=40).contains(&branch.len()) && branch.bytes().all(|c| c.is_ascii_hexdigit()) {
            answer["state"] = json!("pinned");
            return answer;
        }
        match self.marker(repo, branch).await {
            Err(e) => {
                answer["state"] = json!("unreachable");
                answer["reason"] = json!(e.to_string());
            }
            Ok(release) => {
                let version = release.version.as_deref().unwrap_or_default();
                answer["state"] = json!(update_state(row.version(), version));
                answer["availableVersion"] = json!(version);
                answer["breaking"] = json!(release.breaking);
                answer["releaseNotes"] = json!(release.release_notes);
                answer["releaseFingerprint"] = json!(release::fingerprint(&row.id, &release));
            }
        }
        answer
    }
    async fn offers(&self, rows: Vec<Stored>, catalog: bool) -> Result<Prepared> {
        let entries = if catalog {
            if self.url.is_empty() {
                return Ok(Prepared::reply(Output::ok(
                    json!({"configured":false,"systems":[]}),
                )));
            }
            match self.catalog().await {
                Ok(entries) => entries,
                Err(e) => {
                    return Ok(Prepared::reply(Output::json(
                        502,
                        json!({"configured":true,"error":e.to_string(),"systems":[]}),
                    )));
                }
            }
        } else {
            vec![]
        };
        let mut updates = Vec::with_capacity(rows.len());
        for chunk in rows.chunks(6) {
            let tasks = chunk.iter().map(|s| self.update(s)).collect::<Vec<_>>();
            updates.extend(join_all(tasks).await);
        }
        if !catalog {
            return Ok(Prepared::reply(Output::ok(json!({"systems":updates}))));
        }
        let by_id = rows
            .iter()
            .zip(&updates)
            .map(|(r, u)| (r.id.as_str(), u))
            .collect::<HashMap<_, _>>();
        let mut systems = Vec::new();
        for entry in &entries {
            let mut item = serde_json::to_value(entry)?;
            let update = by_id
                .get(entry.id.as_str())
                .copied()
                .unwrap_or(&Value::Null);
            let installed = update["installedVersion"].as_str().unwrap_or_default();
            let version = if update["state"] != "unreachable" {
                update["availableVersion"]
                    .as_str()
                    .unwrap_or(&entry.version)
            } else {
                &entry.version
            };
            let state = update_state(installed, version);
            item["version"] = json!(version);
            item["installed"] = json!(!update.is_null());
            item["installedVersion"] = json!(installed);
            item["breaking"] = json!(update["breaking"] == true);
            item["releaseNotes"] = update
                .get("releaseNotes")
                .cloned()
                .unwrap_or_else(|| json!([]));
            item["releaseFingerprint"] =
                json!(update["releaseFingerprint"].as_str().unwrap_or_default());
            item["updateState"] = json!(state);
            item["updateAvailable"] = json!(!update.is_null() && state == "newer");
            systems.push(item);
        }
        Ok(Prepared::reply(Output::ok(
            json!({"configured":true,"systems":systems}),
        )))
    }
    async fn import(&self, data: &Value, rows: Vec<Stored>, update: bool) -> Result<Prepared> {
        let body = &data["body"];
        let field = |key: &str| body[key].as_str().unwrap_or_default().to_owned();
        let mut repo = field("repository");
        let mut branch = field("ref");
        let mut fallback = String::new();
        let mut previous = None;
        let mut expected = None;
        if update {
            let id = data["params"]["systemId"].as_str().unwrap_or_default();
            let row = rows
                .into_iter()
                .find(|s| s.id == id)
                .ok_or_else(|| missing(format!("No such system: {id}.")))?;
            if (!body.is_null() && !body.is_object())
                || !ack_valid(body)
                || body.get("reinstall").is_some_and(|v| !v.is_boolean())
            {
                return Err(bad(
                    "Check the reinstall option and breaking-change acknowledgement.",
                ));
            }
            let decision = if data.get("cliGrant").is_some() {
                let answer = self.update(&row).await;
                match answer["state"].as_str() {
                    Some("newer") => Some("newer"),
                    Some("differs") if body["reinstall"] == true => Some("differs"),
                    _ => return Ok(Prepared::reply(Output::ok(json!({"update":answer})))),
                }
            } else {
                None
            };
            let source = row.source.as_ref().ok_or_else(|| {
                reject(
                    409,
                    format!(
                        "{} was installed from a file, so there is nothing to update it from.",
                        row.name
                    ),
                )
            })?;
            repo = source["repository"].as_str().unwrap_or_default().to_owned();
            branch = source["ref"].as_str().unwrap_or_default().to_owned();
            previous = Some(Update { row, decision });
            expected = Some(id.to_owned());
        } else {
            if !body.is_object()
                || !ack_valid(body)
                || ["id", "repository", "ref"]
                    .iter()
                    .any(|&k| body.get(k).is_some_and(|v| !v.is_string()))
            {
                return Err(bad(IMPORT_HINT));
            }
            let id = field("id");
            if !id.is_empty() {
                let entry = self
                    .catalog()
                    .await
                    .map_err(|e| reject(502, e.to_string()))?
                    .into_iter()
                    .find(|e| e.id == id)
                    .ok_or_else(|| {
                        missing(format!(r#"The catalogue has no system called "{id}"."#))
                    })?;
                repo = entry.repository;
                branch = entry.branch;
                fallback = entry.version;
                expected = Some(id);
            }
        }
        if repo.is_empty() {
            return Err(bad(IMPORT_HINT));
        }
        if branch.is_empty() {
            branch = main_ref();
        }
        check_repo(&repo, &branch).map_err(refused)?;
        let bytes = self
            .download(
                format!("https://codeload.github.com/{repo}/tar.gz/{branch}"),
                "application/x-gzip",
            )
            .await
            .map_err(refused)?;
        spawn_blocking(move || {
            let (mut content, revision) = Content::repository(&bytes)?;
            if let Some(id) = expected {
                ensure!(
                    content.id()? == id,
                    r#"Expected system "{id}", but the repository supplied "{}"."#,
                    content.id()?
                );
            }
            if content.release.version.as_deref().is_none_or(str::is_empty) && !fallback.is_empty()
            {
                content.release.version = Some(fallback);
            }
            let now = api::iso_now()?;
            let mut manifest = content.release.header(&content.system, Some(&now))?;
            manifest["licenses"] = content.manifest["licenses"].take();
            manifest["source"] =
                json!({"repository":repo,"ref":branch,"revision":revision,"fetchedAt":now});
            content.manifest = manifest;
            Installation::prepare(content, previous)
        })
        .await?
        .map_err(refused)
    }
    async fn prepare(&self, config: &Config, data: &Value) -> Result<Prepared> {
        let resource = data["resource"].as_str().unwrap_or_default();
        let upload = resource == "/api/admin/systems" && data["method"] == "POST";
        if !upload
            && !resource.ends_with("/catalog")
            && !resource.ends_with("/updates")
            && !resource.ends_with("/update")
            && !resource.ends_with("/import")
        {
            return Ok(Prepared::Local);
        }
        let cfg = config.clone();
        let request = data.clone();
        enum Input {
            Remote(Vec<Stored>),
            Upload(Prepared),
        }
        let input = spawn_blocking(move || -> Result<Input> {
            let db = connect(&cfg.paths.data(DB)?)?;
            let r = Request {
                config: &cfg,
                db: &db,
                data: &request,
            };
            require_admin(&r)?;
            if upload {
                if let Some(code) = r.upload_error()? {
                    let msg = if code == "LIMIT_FILE_SIZE" {
                        format!(
                            "A system bundle may be at most {} MB.",
                            limits()?.bytes >> 20
                        )
                    } else {
                        "That upload could not be read.".into()
                    };
                    return Err(reject(413, msg));
                }
                let path = r.upload("Attach a system bundle to install.")?;
                if r.body()["acknowledgeBreaking"] != "" && !ack_valid(r.body()) {
                    return Err(bad(ACK_HINT));
                }
                let content = Content::read(&path).map_err(refused)?;
                return Ok(Input::Upload(
                    Installation::prepare(content, None).map_err(refused)?,
                ));
            }
            Ok(Input::Remote(release::rows(&db)?))
        })
        .await??;
        let rows = match input {
            Input::Remote(rows) => rows,
            Input::Upload(prepared) => return Ok(prepared),
        };
        match resource {
            "/api/admin/systems/catalog" => self.offers(rows, true).await,
            "/api/admin/systems/updates" => self.offers(rows, false).await,
            "/api/admin/systems/import" => self.import(data, rows, false).await,
            "/api/admin/systems/:systemId/update" => self.import(data, rows, true).await,
            _ => Err(missing("Not found.")),
        }
    }
    pub async fn request(
        &self,
        config: &Config,
        app: &App,
        data: Value,
        file: Option<tempfile::TempPath>,
    ) -> Result<Output> {
        let _slot = self.requests.acquire().await?;
        let task = self.prepare(config, &data).await;
        drop(file);
        let (sender, receiver) = oneshot::channel();
        app.tx
            .send(Task::Systems(data, Box::new(task), sender))
            .await
            .map_err(|_| anyhow::anyhow!("Application unavailable"))?;
        receiver.await?
    }
}
fn refused(error: anyhow::Error) -> anyhow::Error {
    bad(error
        .to_string()
        .lines()
        .next()
        .unwrap_or("The system could not be installed."))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_are_declarations() {
        for (a, b, expected) in [
            ("", "2", "unknown"),
            ("1.0", "1.0.0", "current"),
            ("0.9.8", "0.10", "newer"),
            ("v1", "v2", "differs"),
            ("2", "1", "differs"),
            ("v1", " v1", "current"),
        ] {
            assert_eq!(update_state(a, b), expected);
        }
    }
    #[test]
    fn source_contract() {
        assert!(check_repo("some-org/some_repo", "feature/test").is_ok());
        for (repo, branch) in [
            ("a", "main"),
            ("a/b", ".."),
            ("a/b/c", "main"),
            ("a/b", "x?y"),
            ("a/b", ""),
        ] {
            assert!(check_repo(repo, branch).is_err());
        }
        assert!(ack_valid(&json!({})));
        assert!(!ack_valid(&json!({"acknowledgeBreaking":"yes"})));
    }
}
