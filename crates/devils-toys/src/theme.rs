mod bundle;
mod cli;
use crate::{api, registry::Registry};
use anyhow::Result;
pub use cli::Commands;
use serde_json::{Value, json};

use crate::{
    api::{Request, bad, reject},
    app::{App, Output, Task},
    download::{Download, Transport},
};
use anyhow::{Context, ensure};
use bundle::{Asset, Package};
use rusqlite::{OptionalExtension, Transaction, TransactionBehavior::Immediate, params};
use std::{
    collections::{HashSet, VecDeque},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::{OnceCell, Semaphore, oneshot};

const ADMIN: &str = "Only admins can manage themes.";
const EXPIRED: &str = "Theme preview expired. Preview the bundle again.";
const MISMATCH: &str = "The theme id must match the installed theme.";
const STALE: &str =
    "This theme changed in another session. Review the installed themes and try again.";
const IN_USE: &str = "A room still uses this palette. Change its room or dice theme first.";
const URL: &str = "https://raw.githubusercontent.com/tpskowski/the-devils-themes/main/index.json";
const TTL: Duration = Duration::from_secs(600);
#[derive(Default)]
pub struct Cache(VecDeque<Preview>);
struct Preview {
    since: Instant,
    owner: i64,
    package: Arc<Package>,
}
impl Cache {
    fn purge(&mut self) {
        while self.0.front().is_some_and(|p| p.since.elapsed() >= TTL) {
            self.0.pop_front();
        }
    }
    pub fn asset(&mut self, user: i64, hash: &str) -> Option<&Asset> {
        self.purge();
        self.0
            .iter()
            .filter(|p| p.owner == user)
            .flat_map(|p| &p.package.assets)
            .find(|a| a.hash == hash)
    }
    fn forget(&mut self, user: i64, key: &str) {
        self.0
            .retain(|p| p.owner != user || p.package.theme["design"]["hash"] != key);
    }
    fn stage(&mut self, owner: i64, package: Arc<Package>) {
        self.purge();
        self.forget(
            owner,
            package.theme["design"]["hash"].as_str().unwrap_or_default(),
        );
        if self.0.len() >= 4 {
            self.0.pop_front();
        }
        self.0.push_back(Preview {
            owner,
            since: Instant::now(),
            package,
        });
    }
    fn get(&mut self, owner: i64, key: &str) -> Result<Arc<Package>> {
        self.purge();
        self.0
            .iter()
            .find(|p| p.owner == owner && p.package.theme["design"]["hash"] == key)
            .map(|p| p.package.clone())
            .ok_or_else(|| bad(EXPIRED))
    }
}
pub enum Prepared {
    Design(Arc<Package>),
    Response(Box<Output>),
}
fn invalid(error: anyhow::Error) -> anyhow::Error {
    bad(error
        .to_string()
        .split("\n    at ")
        .next()
        .unwrap_or_default()
        .chars()
        .take(1000)
        .collect::<String>())
}
pub struct Service {
    client: OnceCell<Transport>,
    slots: Semaphore,
}
impl Default for Service {
    fn default() -> Self {
        Self {
            client: OnceCell::new(),
            slots: Semaphore::new(2),
        }
    }
}
impl Service {
    async fn fetch(&self, url: &str, limit: u64) -> Result<Vec<u8>> {
        ensure!(
            !url.is_empty() && url.encode_utf16().count() <= 2048,
            "Provide a theme URL."
        );
        let client = self
            .client
            .get_or_try_init(|| async { Transport::new() })
            .await?;
        client
            .get(Download {
                target: url.to_owned(),
                limit,
                accept: "*/*".into(),
                theme: true,
            })
            .await
    }
    async fn prepare(&self, data: &Value, file: Option<tempfile::TempPath>) -> Result<Prepared> {
        let body = &data["body"];
        if data["resource"] == "/api/management/themes/image" {
            let bytes = self
                .fetch(
                    body["url"].as_str().context("Provide an image URL.")?,
                    1 << 20,
                )
                .await?;
            let image = tokio::task::spawn_blocking(move || Asset::image(&bytes, None)).await??;
            return Ok(Prepared::Response(Box::new(
                Output::bytes(&image.mime, image.data).header("x-content-type-options", "nosniff"),
            )));
        }
        ensure!(
            data["uploadError"].is_null(),
            "Invalid theme upload. The ZIP limit is 8 MiB."
        );
        let listing = if let Some(value) = body.get("entry").filter(|v| !v.is_null()) {
            let raw = value.clone();
            let listing = tokio::task::spawn_blocking(move || {
                Registry::default().validate("checkListing", &raw)
            })
            .await??;
            bundle::check_api(&listing)?;
            Some(listing)
        } else {
            None
        };
        let uploaded = file.is_some();
        let bytes = if let Some(path) = file {
            tokio::fs::read(&path).await?
        } else {
            let catalog =
                std::env::var("DEVILS_TOYS_THEME_CATALOG_URL").unwrap_or_else(|_| URL.to_owned());
            let url = listing
                .as_ref()
                .map(|v| &v["url"])
                .or_else(|| body.get("url"));
            let source = match url {
                Some(Value::Null) | None => &catalog,
                Some(v) => v.as_str().context("Provide a theme URL.")?,
            };
            self.fetch(source, bundle::LIMIT).await?
        };
        tokio::task::spawn_blocking(move || {
            let mut validator = Registry::default();
            if let Some(entry) = &listing {
                ensure!(
                    entry["sha256"] == bundle::digest(&bytes),
                    "Theme SHA-256 mismatch. Refresh the catalogue."
                );
            }
            if uploaded || listing.is_some() || bytes.first() == Some(&b'P') {
                let package = Package::read(&bytes, &mut validator)?;
                if let Some(entry) = listing {
                    ensure!(
                        entry["id"] == package.theme["id"]
                            && entry["version"] == package.theme["design"]["version"],
                        "Catalogue id or version differs from the bundle."
                    );
                }
                return Ok(Prepared::Design(Arc::new(package)));
            }
            ensure!(bytes.len() <= 512 << 10, "Theme JSON exceeds 512 KiB.");
            let input: Value = serde_json::from_slice(&bytes)?;
            let mut ids = HashSet::new();
            let mut listings = vec![];
            let mut themes = vec![];
            let items = input
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_else(|| std::slice::from_ref(&input));
            for item in items {
                if item["url"].as_str().is_some_and(|s| !s.is_empty()) {
                    listings.push(validator.validate("checkListing", item)?);
                } else {
                    themes.push(bundle::palette(item)?);
                }
                ensure!(
                    ids.len() < 200 && ids.insert(item["id"].as_str().context("Invalid theme id")?),
                    "Use up to 200 distinct theme ids."
                );
            }
            Ok(Prepared::Response(Box::new(Output::ok(
                json!({"themes":themes,"listings":listings}),
            ))))
        })
        .await?
    }
    pub async fn request(
        &self,
        app: &App,
        data: Value,
        file: Option<tempfile::TempPath>,
    ) -> Result<Output> {
        let _slot = self.slots.acquire().await?;
        let item = self.prepare(&data, file).await.map_err(invalid);
        let (tx, rx) = oneshot::channel();
        app.tx
            .send(Task::PreviewTheme(data, item, tx))
            .await
            .map_err(|_| anyhow::anyhow!("Application unavailable"))?;
        rx.await?
    }
}
pub fn stage(r: &Request, registry: &mut Registry, prepared: Result<Prepared>) -> Result<Output> {
    let account = r.account()?;
    if !account.is_admin {
        return Err(reject(403, ADMIN));
    }
    match prepared? {
        Prepared::Design(package) => {
            let out = Output::ok(json!({"themes":[package.theme]}));
            registry.previews.stage(account.id, package);
            Ok(out)
        }
        Prepared::Response(output) => Ok(*output),
    }
}

pub fn installed(input: &Value) -> Result<Value> {
    bundle::installed(input)
}
/// Compare and replace the palette, assets and pinned compiler source as one
/// transaction. A stale editor cannot overwrite a subsequent admin's change.
pub fn change(r: &Request, registry: &mut Registry) -> Result<Output> {
    let user = r.account()?;
    if !user.is_admin {
        return Err(reject(403, ADMIN));
    }
    let data = r.body();
    let expected = match r.method() {
        "POST" => Value::Null,
        _ if data["expected"].as_str().is_some_and(bundle::valid_hash) => data["expected"].clone(),
        _ => bundle::palette(&data["expected"]).map_err(invalid)?,
    };
    let package = if r.method() != "DELETE"
        && let Some(key) = data["bundle"].as_str().filter(|s| !s.is_empty())
    {
        Some(registry.previews.get(user.id, key)?)
    } else {
        None
    };
    let theme = if r.method() == "DELETE" {
        Value::Null
    } else if let Some(p) = &package {
        p.theme.clone()
    } else {
        bundle::palette(if expected.is_null() {
            data
        } else {
            &data["theme"]
        })
        .map_err(invalid)?
    };
    let id = if r.method() == "POST" {
        theme["id"].as_str().context("Missing id")?
    } else {
        r.param("id")
    };
    if !theme.is_null() && theme["id"] != id || expected.is_object() && expected["id"] != id {
        return Err(bad(MISMATCH));
    }
    let compiler = if package.is_some() {
        registry
            .validate("compilerRevision", &Value::Null)?
            .as_i64()
            .context("Missing compiler revision")?
    } else {
        0
    };
    let tx = Transaction::new_unchecked(r.db, Immediate)?;
    let current = tx
        .query_row(
            "SELECT definition FROM theme_bundles WHERE id=?",
            [id],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    let stored = if let Some(raw) = current {
        installed(&serde_json::from_str(&raw)?)?
    } else {
        Value::Null
    };
    let key = stored["designRef"]
        .get("hash")
        .or_else(|| stored["design"].get("hash"))
        .unwrap_or(&stored);
    if key != &expected || theme.is_null() && stored.is_null() {
        return Err(reject(409, STALE));
    }
    let result = (|| -> Result<()> {
        if theme.is_null() {
            tx.execute("DELETE FROM theme_bundles WHERE id=?", [id])?;
        } else {
            let mut record = api::select(&theme, &["id", "name", "room", "dice"]);
            if package.is_some() {
                record["designRef"] =
                    api::select(&theme["design"], &["hash", "version", "author", "preview"]);
                record["designRef"]["compiler"] = json!(compiler);
            }
            tx.execute("INSERT INTO theme_bundles(id,definition) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET definition=excluded.definition",params![id,record.to_string()])?;
            tx.execute("DELETE FROM theme_designs WHERE theme_id=?", [id])?;
            if let Some(p) = &package {
                tx.execute("INSERT INTO theme_designs(theme_id,hash,compiler,source,compiled) VALUES(?,?,?,?,?)",
                    params![id,theme["design"]["hash"].as_str(),compiler,p.source.to_string(),theme["design"].to_string()])?;
            }
        }
        tx.execute("DELETE FROM theme_assets WHERE theme_id=?", [id])?;
        if let Some(p) = &package {
            let mut save = tx.prepare_cached(
                "INSERT OR IGNORE INTO theme_assets(theme_id,hash,mime,bytes) VALUES(?,?,?,?)",
            )?;
            for item in &p.assets {
                save.execute(params![id, item.hash, item.mime, item.data])?;
            }
        }
        for (table, enabled) in [
            ("themes", theme["room"].is_object()),
            ("dice_themes", theme["dice"].is_object()),
        ] {
            let query = if enabled {
                format!("INSERT OR IGNORE INTO {table}(id) VALUES(?)")
            } else {
                format!("DELETE FROM {table} WHERE id=?")
            };
            tx.execute(&query, [id])?;
        }
        Ok(tx.commit()?)
    })();
    if let Err(error) = result {
        if error
            .downcast_ref::<rusqlite::Error>()
            .and_then(|e| e.sqlite_error())
            .is_some_and(|e| e.extended_code.get() == rusqlite::ffi::SQLITE_CONSTRAINT_FOREIGNKEY)
        {
            return Err(reject(409, IN_USE));
        }
        return Err(error);
    }
    if let Some(key) = theme["design"]["hash"].as_str() {
        registry.previews.forget(user.id, key);
    }
    Ok(if theme.is_null() {
        Output::empty(204)
    } else {
        Output::ok(json!({"theme":theme}))
    })
}
