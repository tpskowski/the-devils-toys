//! Only inert system data crosses the worker boundary. The application thread
//! re-authorizes the administrator and checks the *current* installed release
//! inside the write transaction, including for a delayed repository response.
mod network;
mod release;
pub mod swap;
use crate::{
    api::{self, Request, bad, missing, reject},
    app::Output,
    auth::Account,
    author::{content::Content, metadata::Release},
    bridge::{self, Engine},
    registry::Registry,
};
use anyhow::{Context, Result, ensure};
pub use network::Service;
use regex::Regex;
use release::Stored;
use rusqlite::{Connection, Transaction, TransactionBehavior::Immediate, params};
use serde_json::{Value, json};
use std::{collections::BTreeMap, fs, io::Write, path::Path, sync::LazyLock};

pub fn valid_id(id: &str) -> bool {
    static ID: LazyLock<Regex> = LazyLock::new(|| Regex::new("^[a-z][a-z0-9-]{1,31}$").unwrap());
    ID.is_match(id)
}

pub enum Prepared {
    Local,
    Reply(Box<Output>),
    Install(Box<Installation>),
}
impl Prepared {
    fn reply(output: Output) -> Self {
        Self::Reply(Box::new(output))
    }
}
pub struct Installation {
    system: Value,
    release: Release,
    licenses: Value,
    manifest: Value,
    files: BTreeMap<String, Vec<u8>>,
    /// Refuse a stale "update" if the source changed while fetching.
    previous_source: Option<Value>,
}
impl Installation {
    fn prepare(mut content: Content, previous_source: Option<Value>) -> Result<Prepared> {
        content.validate()?;
        let id = content.id()?;
        ensure!(valid_id(id), "Unusable system id.");
        let files = content.installation_files()?;
        let licenses = content.release.header(&content.system, None)?["licenses"].take();
        let mut manifest = content.manifest;
        manifest["breaking"] = json!(content.release.breaking);
        manifest["releaseNotes"] = json!(content.release.release_notes);
        if let Some(version) = &content.release.version {
            manifest["version"] = json!(version);
        }
        Ok(Prepared::Install(Box::new(Self {
            system: content.system,
            release: content.release,
            files,
            licenses,
            manifest,
            previous_source,
        })))
    }
    fn stage(&self, dir: &Path) -> Result<()> {
        for name in ["rules", "tables"] {
            fs::create_dir(dir.join(name))?;
        }
        if self.files.keys().any(|name| name.starts_with("sounds/")) {
            fs::create_dir(dir.join("sounds"))?;
        }
        for (name, bytes) in &self.files {
            let mut file = fs::File::create_new(dir.join(devils_archives::checked_name(name)?))?;
            file.write_all(bytes)?;
            file.sync_all()?;
        }
        Ok(())
    }
}
fn require_admin(r: &Request) -> Result<Account> {
    let user = r.account()?;
    if !user.is_admin {
        return Err(reject(
            403,
            "Only an admin can install or retire a game system.",
        ));
    }
    Ok(user)
}
pub fn handle(
    engine: &Engine,
    registry: &mut Registry,
    data: &Value,
    task: Result<Prepared>,
) -> Result<Output> {
    // Release the RefCell borrow before calling a compatibility reader. It
    // shares this exact connection and must see writes before commit.
    let (config, db) = {
        let host = engine.host.borrow();
        (host.config.clone(), host.store.connection())
    };
    let r = Request {
        config: &config,
        db: &db,
        data,
    };
    api::finish(dispatch(engine, registry, &r, task))
}
fn dispatch(
    engine: &Engine,
    registry: &mut Registry,
    r: &Request,
    task: Result<Prepared>,
) -> Result<Output> {
    if r.resource() == "/api/systems/schema" {
        return Ok(Output::bytes(
            "application/schema+json; charset=utf-8",
            include_bytes!(concat!(env!("OUT_DIR"), "/SYSTEM_SCHEMA")).to_vec(),
        ));
    }
    require_admin(r)?;
    match task? {
        Prepared::Reply(out) => return Ok(*out),
        Prepared::Install(pkg) => return install(engine, registry, r, *pkg),
        Prepared::Local => {}
    }
    if r.resource() == "/api/admin/systems" && r.method() == "GET" {
        let systems = registry.systems(r)?;
        let rows = release::rows(r.db)?
            .iter()
            .map(|row| row.public(systems))
            .collect::<Vec<_>>();
        return Ok(Output::ok(json!({"systems":rows})));
    }
    let id = r.param("systemId");
    let absent = || missing(format!("No such system: {id}."));
    if r.resource().ends_with("/export") {
        if !registry.systems(r)?.iter().any(|sys| sys.id == id) {
            return Err(absent());
        }
        let query = &r.data["query"];
        let rename = query["as"].as_str();
        let name = query["name"].as_str().map(str::trim);
        if name.is_some_and(|s| s.is_empty() || s.encode_utf16().count() > 80)
            || ["name", "as"]
                .iter()
                .any(|key| query.get(*key).is_some_and(|v| !v.is_string()))
        {
            return Err(bad("Invalid export options."));
        }
        let mut content = Content::installed(&r.config.paths, r.db, id)?;
        if let Some(next) = rename {
            if !valid_id(next) {
                return Err(bad(format!(r#""{next}" is not a usable system id."#)));
            }
            content = content.rename(next, name).map_err(|e| bad(e.to_string()))?;
        }
        let file = format!("{}.devilsystem.zip", content.id()?);
        return Ok(Output::bytes("application/zip", content.bundle()?).attachment(&file));
    }
    let tx = Transaction::new_unchecked(r.db, Immediate)?;
    let admin = require_admin(r)?;
    let row = release::find(&tx, id)?.ok_or_else(absent)?;
    if r.method() == "DELETE" {
        row.check_unused(&tx)?;
        let op = swap::Change::prepare(&r.config.paths, &tx, id, false, |_| Ok(()))?;
        let result = (|| -> Result<()> {
            op.apply()?;
            tx.execute("DELETE FROM systems WHERE id=?", [id])?;
            bridge::invoke(
                &engine.ctx,
                "refreshSystem",
                &json!({"id":id,"remove":true}),
                false,
            )?;
            Ok(tx.commit()?)
        })();
        settle(engine, r, id, true, &op, result)?;
        registry.invalidate(id);
        r.config.log(
            "info",
            "System deleted",
            json!({"system":id,"by":admin.username}),
        );
        return Ok(Output::empty(204));
    }
    let retired = match r.resource() {
        "/api/admin/systems/:systemId/retire" => true,
        "/api/admin/systems/:systemId/restore" => false,
        _ => return Err(missing("Not found.")),
    };
    tx.execute(
        "UPDATE systems SET retired=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
        params![retired, id],
    )?;
    tx.commit()?;
    r.config.log(
        "info",
        if retired {
            "System retired"
        } else {
            "System restored"
        },
        json!({"system":id,"by":admin.username}),
    );
    Ok(Output::ok(json!({"system":reported(r,registry,id)?})))
}
fn reported(r: &Request, registry: &mut Registry, id: &str) -> Result<Value> {
    Ok(release::find(r.db, id)?
        .context("Missing installed system")?
        .public(registry.systems(r)?))
}

fn install(
    engine: &Engine,
    registry: &mut Registry,
    r: &Request,
    package: Installation,
) -> Result<Output> {
    let id = package.system["id"].as_str().context("Missing system id")?;
    let name = package.system["name"]
        .as_str()
        .context("Missing system name")?;
    let tx = Transaction::new_unchecked(r.db, Immediate)?;
    let user = require_admin(r)?;
    let previous = release::find(&tx, id)?;
    if let Some(source) = &package.previous_source
        && (r.param("systemId") != id
            || previous.as_ref().and_then(|old| old.source.as_ref()) != Some(source))
    {
        return Err(reject(
            409,
            "The installed system or its source changed during the update. Check for updates again.",
        ));
    }
    let mut accepted = false;
    if let Some(old) = &previous
        && let Some(change) = old.breaking_change(name, &package.release)
    {
        if r.body()["acknowledgeBreaking"] != change["fingerprint"] {
            return Ok(Output::json(
                409,
                json!({
                    "code":"breaking_system_change",
                    "error":format!("{name} declares breaking changes that must be reviewed before it replaces the installed release."),
                    "change":change
                }),
            ));
        }
        accepted = true;
    }
    let plan = bridge::invoke(&engine.ctx, "planSystemChange", &package.system, false)?;
    if let Some(reason) = plan["error"].as_str() {
        return Err(bad(reason));
    }
    let op = swap::Change::prepare(&r.config.paths, &tx, id, true, |dir| package.stage(dir))?;
    let mut replaced = false;
    let result = (|| -> Result<()> {
        replaced = op.apply()?;
        tx.execute(
            "INSERT INTO systems (id,name,origin,retired,manifest_json,installed_by)
             VALUES (?,?,'installed',0,?,?)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, origin='installed',
             manifest_json=excluded.manifest_json, installed_by=excluded.installed_by,
             updated_at=CURRENT_TIMESTAMP",
            params![id, name, package.manifest.to_string(), user.id],
        )?;
        bridge::invoke(
            &engine.ctx,
            "refreshSystem",
            &json!({"id":id,"changes":plan["changes"]}),
            false,
        )?;
        Ok(tx.commit()?)
    })();
    settle(engine, r, id, previous.is_some(), &op, result)?;
    registry.invalidate(id);
    let update = package.previous_source.is_some();
    let mut body = json!({"system":reported(r,registry,id)?,"replaced":replaced,"breakingAcknowledged":accepted,"licenses":package.licenses});
    if let Some(source) = package.manifest.get("source") {
        body["source"] = source.clone();
    }
    if update {
        body["from"] = json!(previous.as_ref().map(Stored::version).unwrap_or_default());
    }
    r.config.log(
        "info",
        "System installed",
        json!({"system":id,"by":user.username,"replaced":replaced,"breakingAcknowledged":accepted}),
    );
    Ok(Output::json(
        if replaced || update { 200 } else { 201 },
        body,
    ))
}

fn settle(
    engine: &Engine,
    r: &Request,
    id: &str,
    installed: bool,
    op: &swap::Change,
    result: Result<()>,
) -> Result<()> {
    if let Err(cause) = result {
        op.settle(r.db)
            .context("System rollback failed. Restart to recover the interrupted operation.")?;
        bridge::invoke(
            &engine.ctx,
            "restoreSystem",
            &json!({"id":id,"installed":installed}),
            false,
        )?;
        r.config.log(
            "warn",
            "System change rolled back",
            json!({"system":id,"error":cause.to_string()}),
        );
        return Err(bad(
            "That change could not be applied. The previous installation was restored.",
        ));
    }
    // A committed operation is durable. Cleanup failure must never be reported
    // as failure to install, as it can safely be retried by the next opener.
    if let Err(cause) = op.settle(r.db) {
        r.config.log(
            "warn",
            "Deferred installed system cleanup",
            json!({"system":id,"error":cause.to_string()}),
        );
    }
    Ok(())
}
