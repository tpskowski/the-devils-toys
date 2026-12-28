//! Per-account bearer credentials. The allowlist narrows the ordinary game
//! API. It never grants a seat, a browser session or temporary GM access.
use crate::{
    api::{self, Request, bad, missing, reject},
    app::Output,
    auth::{self, Account},
    config::Config,
    random::random_bytes,
    store::{DB, connect},
};
use anyhow::Result;
use axum::http::{HeaderMap, header};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;
use time::{Duration, OffsetDateTime, macros::format_description};

pub const PATH: &str = "/api/account/cli-keys";
pub const CURRENT: &str = "/api/cli-keys/current";
const BAD_HEADER: &str = "Use a valid API key without a browser session.";
const REVOKED: &str = "API key is invalid, expired or revoked.";
const PRIVATE: &str = "Reviewing another GM's private room requires --view-private.";

mod permissions;
use permissions::Scope;
pub use permissions::copy_request;

fn digest(key: &str) -> String {
    hex::encode(Sha256::digest(key.as_bytes()))
}
fn has(headers: &HeaderMap, name: &str, expected: &str) -> bool {
    headers.get(name).is_some_and(|h| h == expected)
}
pub fn bearer(headers: &HeaderMap) -> bool {
    static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?i-u:bearer)\b").unwrap());
    headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|value| SCHEME.is_match(value))
}
pub fn browser(headers: &HeaderMap) -> Value {
    if !has(headers, "x-tdt-keys", "1") || has(headers, "sec-fetch-site", "cross-site") {
        return Value::Null;
    }
    json!(
        headers
            .get("x-tdt-account")
            .and_then(|h| h.to_str().ok())
            .unwrap_or_default()
    )
}

/// Generated only by HTTP authentication and passed separately from the body.
/// Recheck the current key owner and privacy gate after a queued upload or export.
#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Grant {
    pub key: i64,
    pub owner: i64,
    check_room: Option<i64>,
    scope: Scope,
}
impl Grant {
    pub fn read(data: &Value) -> Result<Option<Self>> {
        Ok(data.get("cliGrant").map(Self::deserialize).transpose()?)
    }
    fn private(&self, db: &Connection, user: &Account) -> Result<bool> {
        let Some(room) = self.check_room else {
            return Ok(false);
        };
        Ok(user.is_admin && auth::role(db, user.id, room, "")?.is_none())
    }
    pub fn resolve(&self, db: &Connection) -> Result<Option<Account>> {
        let mut q = db.prepare_cached(
            "SELECT a.id,a.username,a.is_admin,a.account_role FROM cli_keys k
             JOIN accounts a ON a.id=k.account_id WHERE k.id=? AND k.account_id=?
             AND k.revoked_at IS NULL AND julianday(k.expires_at)>julianday('now')",
        )?;
        let user = q
            .query_row([self.key, self.owner], auth::account)
            .optional()?;
        if let Some(ref user) = user
            && (self.private(db, user)? || !self.scope.permits(db, user)?)
        {
            return Ok(None);
        }
        Ok(user)
    }
    pub fn require(&self, db: &Connection) -> Result<Account> {
        self.resolve(db)?.ok_or_else(|| reject(401, REVOKED))
    }
    pub fn audit(self, cfg: &Config, method: &str, path: &str, status: u16) {
        if method == "GET" {
            return;
        }
        let operation = permissions::audit_path(path);
        cfg.log("info","CLI operation",json!({"keyId":self.key,"by":self.owner,"method":method,"operation":operation,"status":status}));
    }
}
pub enum Access {
    Allow(Grant, Account),
    Paused(Grant, String),
    Deny(u16, &'static str),
}
pub async fn authenticate(
    config: &Config,
    headers: &HeaderMap,
    method: &str,
    path: &str,
    destination: Option<i64>,
) -> Result<Access> {
    static TOKEN: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^(?i-u:bearer) ((?i-u:tdt_)[A-Za-z0-9_-]{43})$").unwrap());
    if auth::session(headers).is_some() {
        return Ok(Access::Deny(401, BAD_HEADER));
    }
    let Some(key) = headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| TOKEN.captures(h))
    else {
        return Ok(Access::Deny(401, BAD_HEADER));
    };
    let scope = Scope::for_operation(method, path, destination);
    let hash = digest(&key[1]);
    let db_path = config.paths.data(DB)?;
    let check_room = if has(headers, "x-tdt-view-private", "1") {
        None
    } else {
        path.strip_prefix("/rooms/")
            .or_else(|| path.strip_prefix("/room-config/"))
            .and_then(|s| s.split('/').next()?.parse::<i64>().ok())
    };
    tokio::task::spawn_blocking(move || {
        let db = connect(&db_path)?;
        let row = db
            .query_row(
                "SELECT a.id,a.username,a.is_admin,a.account_role,k.id
             FROM cli_keys k JOIN accounts a ON a.id=k.account_id
             WHERE k.secret_hash=? AND k.revoked_at IS NULL
               AND julianday(k.expires_at)>julianday('now')",
                [hash],
                |row| Ok((auth::account(row)?, row.get(4)?)),
            )
            .optional()?;
        let Some((account, key)) = row else {
            return Ok(Access::Deny(401, REVOKED));
        };
        let Some(scope) = scope else {
            return Ok(Access::Deny(403, permissions::DENIED));
        };
        if !scope.permits(&db, &account)? {
            return Ok(Access::Deny(403, scope.denial()));
        }
        let grant = Grant {
            key,
            owner: account.id,
            check_room,
            scope,
        };
        if grant.private(&db, &account)? {
            return Ok(Access::Deny(403, PRIVATE));
        }
        if !account.is_admin {
            let state = crate::maintenance::read(&db)?;
            if state.enabled {
                return Ok(Access::Paused(grant, state.message));
            }
        }
        let changed = db.execute(
            "UPDATE cli_keys SET last_used_at=? WHERE id=? AND revoked_at IS NULL
             AND julianday(expires_at)>julianday('now')",
            params![api::iso_now()?, key],
        )?;
        if changed != 1 {
            return Ok(Access::Deny(401, REVOKED));
        }
        Ok(Access::Allow(grant, account))
    })
    .await?
}

pub fn require_browser(
    session: &str,
    browser: &Value,
    user: &Account,
) -> std::result::Result<(), (u16, &'static str)> {
    if session.is_empty() || browser.is_null() {
        return Err((403, "Manage API keys from your account page."));
    }
    let expected = user.id.to_string();
    if browser.as_str() != Some(expected.as_str()) {
        return Err((
            409,
            "Your signed-in account changed. Reload the API Keys page.",
        ));
    }
    Ok(())
}
pub fn handle(r: &Request, user: &Account) -> Result<Output> {
    if r.resource() == CURRENT {
        let grant = Grant::read(r.data)?.ok_or_else(|| reject(403, "An API key is required."))?;
        return revoke(r, user.id, grant.key);
    }
    if let Err((code, message)) = require_browser(r.session(), &r.data["cliBrowser"], user) {
        return Err(reject(code, message));
    }
    match r.method() {
        "GET" => {
            let keys = api::rows(
                r.db,
                "SELECT id,label,created_at AS createdAt,expires_at AS expiresAt,last_used_at AS lastUsedAt FROM cli_keys WHERE account_id=? AND revoked_at IS NULL ORDER BY id DESC",
                [user.id],
            )?;
            Ok(Output::ok(json!({"keys":keys,"account":user})))
        }
        "POST" => {
            let body = r.body();
            let invalid = || bad("Name the key and choose an expiry of 1 to 365 days.");
            if body.as_object().is_none_or(|o| o.len() != 2) {
                return Err(invalid());
            }
            let label = api::bounded(&body["label"], 1, 80).map_err(|_| invalid())?;
            let days = body["days"]
                .as_f64()
                .filter(|d| (1.0..=365.0).contains(d) && d.fract() == 0.0)
                .ok_or_else(invalid)? as i64;
            let key = format!("tdt_{}", URL_SAFE_NO_PAD.encode(random_bytes(32)?));
            let now = OffsetDateTime::now_utc();
            let stamp = format_description!(
                "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
            );
            let expires = (now + Duration::days(days)).format(stamp)?;
            // Another process can reset this password while the page is open.
            let issued=r.db.execute("INSERT INTO cli_keys(account_id,secret_hash,label,created_at,expires_at)
                SELECT account_id,?,?,?,? FROM sessions WHERE id=? AND account_id=? AND julianday(expires_at)>julianday('now')",
                params![digest(&key),label,now.format(stamp)?,expires,r.session(),user.id])?;
            if issued == 0 {
                return Err(reject(401, "Sign in required."));
            }
            let id = r.db.last_insert_rowid();
            r.config
                .log("info", "API key created", json!({"by":user.id,"keyId":id}));
            Ok(Output::json(
                201,
                json!({"id":id,"key":key,"expiresAt":expires}),
            ))
        }
        _ => {
            let id = r.param("id").parse::<i64>().unwrap_or(0);
            revoke(r, user.id, id)
        }
    }
}
fn revoke(r: &Request, owner: i64, key: i64) -> Result<Output> {
    if r.db.execute(
        "UPDATE cli_keys SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL",
        params![api::iso_now()?, key, owner],
    )? == 0
    {
        return Err(missing("API key not found."));
    }
    r.config
        .log("info", "API key revoked", json!({"by":owner,"keyId":key}));
    Ok(Output::empty(204))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        config::Mode,
        exports::{Export, Snapshot},
        migrations,
    };

    #[test]
    fn only_the_published_http_operations_are_enabled() {
        for (method, path) in [
            ("GET", "/me"),
            ("GET", "/rooms/1/media"),
            ("GET", "/admin/systems/updates"),
            ("GET", "/admin/systems/catalog"),
            ("POST", "/admin/systems"),
            ("POST", "/admin/systems/import"),
            ("POST", "/admin/systems/demo/update"),
            ("POST", "/admin/systems/demo/retire"),
            ("POST", "/rooms/11/campaign/stage"),
            ("PATCH", "/rooms/42/media/5/visibility"),
            ("DELETE", "/cli-keys/current"),
        ] {
            assert!(Scope::for_operation(method, path, None).is_some());
        }
        for (method, path) in [
            ("POST", "/account/cli-keys"),
            ("GET", "/rooms/1/messages"),
            ("PATCH", "/accounts/1/password"),
            ("DELETE", "/admin/systems/demo"),
            ("DELETE", "/rooms/11"),
            ("GET", "/player-preview/1/generic/rooms/1"),
            ("PUT", "/rooms/42/admin-access"),
            ("GET", "/rooms/5/campaign/export/more"),
        ] {
            assert!(Scope::for_operation(method, path, None).is_none());
        }
    }

    #[test]
    fn changing_either_seat_or_the_admin_role_invalidates_queued_writes() -> Result<()> {
        let root = tempfile::tempdir()?;
        let cfg = Config::load(Mode::Game, Some(root.path().to_owned()), None, None)?;
        let db = migrations::open(&cfg.paths)?;
        db.execute_batch("
        INSERT INTO accounts(id,username,password_hash,is_admin,account_role) VALUES(1,'Example','old',1,'admin');
        INSERT INTO systems(id,name,origin) VALUES('demokey','Example','installed');
        INSERT INTO rooms(id,name,system,theme,created_by) VALUES(1,'Table','demokey','grim',1),(2,'Next','demokey','grim',1);
        INSERT INTO memberships(room_id,account_id,role) VALUES(1,1,'gm'),(2,1,'gm');
        INSERT INTO cli_keys(id,account_id,secret_hash,label,created_at,expires_at)
        VALUES(1,1,'dummy','Temporary',datetime('now'),datetime('now','+1 day'));")?;
        let copy = Grant {
            owner: 1,
            key: 1,
            check_room: None,
            scope: Scope::for_operation("POST", "/rooms/1/items/copy-to", Some(2)).unwrap(),
        };
        let install = Grant {
            scope: Scope::Admin,
            ..copy
        };
        assert!(copy.resolve(&db)?.is_some());
        assert!(install.resolve(&db)?.is_some());
        for room in [1, 2] {
            db.execute(
                "UPDATE memberships SET role='player' WHERE room_id=?",
                [room],
            )?;
            assert!(copy.resolve(&db)?.is_none());
            db.execute("UPDATE memberships SET role='gm' WHERE room_id=?", [room])?;
            assert!(copy.resolve(&db)?.is_some());
        }
        db.execute("UPDATE accounts SET account_role='gm',is_admin=0", [])?;
        assert!(install.resolve(&db)?.is_none());
        assert!(copy.resolve(&db)?.is_some());
        Ok(())
    }

    #[test]
    fn recheck_credentials_before_releasing_a_completed_archive() -> Result<()> {
        let root = tempfile::tempdir()?;
        let cfg = Config::load(Mode::Game, Some(root.path().to_owned()), None, None)?;
        let db = migrations::open(&cfg.paths)?;
        db.execute_batch("
        INSERT INTO accounts(id,username,password_hash,is_admin,account_role) VALUES(1,'Example','old',1,'admin');
        INSERT INTO systems(id,name,origin) VALUES('demokey','Example','installed');
        INSERT INTO rooms(id,name,system,theme,created_by) VALUES(1,'Table','demokey','grim',1);
        INSERT INTO memberships(room_id,account_id,role) VALUES(1,1,'gm');
        INSERT INTO cli_keys(id,account_id,secret_hash,label,created_at,expires_at)
        VALUES(1,1,'dummy','Temporary',datetime('now'),datetime('now','+1 day'));")?;
        let grant = Grant {
            owner: 1,
            key: 1,
            check_room: Some(1),
            scope: Scope::Account,
        };
        let data = json!({"cliGrant":grant});
        let r = Request {
            config: &cfg,
            db: &db,
            data: &data,
        };
        let pin = || {
            Snapshot::pin(
                &r,
                Export {
                    room_id: 1,
                    files: Default::default(),
                },
            )
        };
        assert!(pin()?.pack(&cfg, || false)?.is_some());
        let cancelled = pin()?.pack(&cfg, || true);
        assert!(cancelled.is_err());
        assert_eq!(cfg.paths.data("exports")?.read_dir()?.count(), 0);
        let pending = pin()?;
        db.execute_batch(
            "UPDATE accounts SET is_admin=0,account_role='gm' WHERE id=1;
            INSERT INTO maintenance(id,message) VALUES(1,'Mid-export pause');",
        )?;
        let Err(paused) = pending.pack(&cfg, || false) else {
            panic!("Released a paused export")
        };
        assert_eq!(crate::api::finish(Err(paused))?.status, 503);
        db.execute_batch("DELETE FROM maintenance; UPDATE accounts SET is_admin=1,account_role='admin' WHERE id=1;")?;
        let pending = pin()?;
        db.execute("DELETE FROM memberships WHERE account_id=1", [])?;
        assert!(pending.pack(&cfg, || false)?.is_none());
        db.execute(
            "INSERT INTO memberships(room_id,account_id,role) VALUES(1,1,'gm')",
            [],
        )?;
        let pending = pin()?;
        db.execute("UPDATE accounts SET password_hash='changed' WHERE id=1", [])?;
        assert!(pending.pack(&cfg, || false)?.is_none());
        assert!(grant.resolve(&db)?.is_none());
        assert_eq!(cfg.paths.data("exports")?.read_dir()?.count(), 0);
        Ok(())
    }
}
