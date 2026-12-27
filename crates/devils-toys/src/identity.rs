//! Two-phase account and invitation requests. Ask for a hash only after the
//! caller and input have passed their checks. Repeat those checks on the
//! application thread after bcrypt yields, before doing a single write.
use crate::{
    api::{self, Request, bad, missing, reject},
    app::{App, Output, Task},
    auth::{self, Account},
    random::random_bytes,
};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rusqlite::{
    Connection, OptionalExtension, Transaction, TransactionBehavior::Immediate, params,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use time::{Duration, OffsetDateTime, macros::format_description};
use tokio::sync::{Semaphore, oneshot};

const EXPIRED: &str = "This invitation is no longer valid.";
const TAKEN: &str = "That username is already in use.";
const UNAVAILABLE: &str = "This password reset link is invalid or expired. Ask for a new link.";
const MANAGE: &str = "Player and character management is reserved for admins and GMs.";
const CHECK_PLAYER: &str = "EXISTS(SELECT 1 FROM memberships gm
    JOIN memberships player ON player.room_id = gm.room_id
    WHERE gm.account_id=?1 AND gm.role='gm' AND player.account_id=?2 AND player.role='player')";

pub fn supports(path: &str) -> bool {
    matches!(
        path,
        "/api/accounts"
            | "/api/accounts/:accountId/password"
            | "/api/management/players"
            | "/api/management/players/:playerId/password"
            | "/api/management/players/:playerId/password-reset"
            | "/api/password-reset/open"
            | "/api/password-reset"
            | "/api/invitations/:token"
            | "/api/invitations/:token/redeem"
            | "/api/rooms/:roomId/invitations"
            | "/api/rooms/:roomId/invitations/:invitationId"
    )
}
pub enum Next {
    Hash(String),
    Done(Box<Output>),
}
pub async fn request(app: &App, slots: &Arc<Semaphore>, data: Value) -> Result<Output> {
    let mut hash = None;
    for _ in 0..2 {
        let (tx, rx) = oneshot::channel();
        app.tx
            .send(Task::Identity(data.clone(), hash.take(), tx))
            .await
            .map_err(|_| anyhow::anyhow!("Application unavailable"))?;
        match rx.await?? {
            Next::Done(out) => return Ok(*out),
            Next::Hash(secret) => {
                let slot = slots.clone().acquire_owned().await?;
                hash = Some(
                    tokio::task::spawn_blocking(move || {
                        let _slot = slot;
                        bcrypt::hash(secret, 12)
                    })
                    .await??,
                );
            }
        }
    }
    anyhow::bail!("Repeated request to hash a password")
}
fn reset_account(r: &Request, key: &str) -> Result<Option<(i64, String, bool)>> {
    Ok(r.db
        .query_row(
            "SELECT r.account_id,a.username,a.is_admin FROM password_resets r
      JOIN accounts a ON a.id=r.account_id AND a.password_hash=r.password_hash
      WHERE r.token_hash=? AND julianday(r.expires_at)>julianday('now')",
            [digest(key)],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?)
}
pub fn handle(r: &Request, hash: Option<&str>, events: &mut Vec<Value>) -> Result<Next> {
    let reset = r.resource().starts_with("/api/password-reset");
    // A blocked recovery must leave the current browser signed in. Only
    // the target of the live reset token can qualify for admin recovery.
    if reset && hash.is_none() {
        let state = crate::maintenance::read(r.db)?;
        if state.enabled {
            let check = input("account.open", r.body());
            let account = match check.as_ref().ok().and_then(|v| v["token"].as_str()) {
                Some(token) => reset_account(r, token)?,
                None => None,
            };
            if !account.is_some_and(|row| row.2) {
                return Ok(Next::Done(Box::new(api::finish(Err(api::paused(
                    &state.message,
                )))?)));
            }
        }
    }
    if reset && hash.is_none() && !r.session().is_empty() {
        r.db.execute("DELETE FROM sessions WHERE id=?", [r.session()])?;
        events.push(json!({"target":"session","event":r.session()}));
    }
    // Initial authorization may fall through to a worker. No transaction is
    // held across that boundary. Retrying the operation reacquires the lock.
    let tx = if r.method() == "GET" {
        None
    } else {
        Some(Transaction::new_unchecked(r.db, Immediate)?)
    };
    let mut pending = None;
    let result = (|| {
        if !reset {
            crate::maintenance::recheck(r)?;
        }
        dispatch(r, hash, &mut pending, events)
    })();
    if let Some(secret) = pending {
        return Ok(Next::Hash(secret));
    }
    if result.is_ok()
        && let Some(tx) = tx
    {
        tx.commit()?;
    }
    let mut output = api::finish(result)?;
    if reset {
        output = output
            .header("cache-control", "no-store")
            .header("set-cookie", auth::CLEAR);
    }
    Ok(Next::Done(Box::new(output)))
}
fn token() -> Result<String> {
    Ok(URL_SAFE_NO_PAD.encode(random_bytes(32)?))
}
fn digest(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}
fn expiry(days: i64) -> Result<String> {
    Ok(
        (OffsetDateTime::now_utc() + Duration::days(days)).format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
        ))?,
    )
}
fn input(schema: &str, body: &Value) -> Result<Value> {
    crate::contract::parse(schema, body, None).map_err(bad)
}
fn password(body: &Value) -> Result<String> {
    let mut parsed = input("account.password", body)?;
    match parsed["password"].take() {
        Value::String(secret) => Ok(secret),
        _ => anyhow::bail!("Missing validated password"),
    }
}
fn unique(db: &Connection, name: &str) -> Result<()> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE username=?)",
        [name],
        |row| row.get::<_, bool>(0),
    )? {
        return Err(reject(409, TAKEN));
    }
    Ok(())
}
fn manager(user: &Account) -> Result<()> {
    if user.role == devils_contracts::AccountRole::Player {
        return Err(reject(403, MANAGE));
    }
    Ok(())
}
pub fn manageable(db: &Connection, user: &Account, player: i64) -> Result<bool> {
    Ok(db.query_row(
        &format!(
            "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=?2 AND id<>?1 AND
        (?3 OR (account_role='player' AND is_admin=0 AND (created_by=?1 OR {CHECK_PLAYER}))))"
        ),
        params![user.id, player, user.is_admin],
        |row| row.get(0),
    )?)
}
fn change_password(
    db: &Connection,
    account: i64,
    hash: &str,
    events: &mut Vec<Value>,
) -> Result<Output> {
    ensure!(
        db.execute(
            "UPDATE accounts SET password_hash=? WHERE id=?",
            params![hash, account]
        )? == 1,
        "Account no longer exists"
    );
    db.execute("DELETE FROM sessions WHERE account_id=?", [account])?;
    events.push(json!({"target":"disconnect","accountId":account}));
    Ok(Output::empty(204))
}
fn dispatch(
    r: &Request,
    hash: Option<&str>,
    pending: &mut Option<String>,
    events: &mut Vec<Value>,
) -> Result<Output> {
    let db = r.db;
    let body = r.body();
    let mut hashed = |pass: &str| -> Result<&str> {
        if let Some(hash) = hash {
            return Ok(hash);
        }
        *pending = Some(pass.to_owned());
        anyhow::bail!("Password hash requested")
    };
    match r.resource() {
        "/api/accounts" | "/api/management/players" => {
            let user = r.account()?;
            let management = r.resource().starts_with("/api/management");
            if management {
                manager(&user)?;
            } else if !user.is_admin {
                return Err(reject(403, "Admin access required."));
            }
            if r.method() == "GET" {
                let rows = db
                    .prepare_cached(
                        "SELECT id,username,is_admin,account_role FROM accounts ORDER BY username",
                    )?
                    .query_map([], auth::account)?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                return Ok(Output::ok(json!({"accounts":rows})));
            }
            let schema = if management {
                "account.manage"
            } else {
                "account.create"
            };
            let account = input(schema, body)?;
            let name = account["username"]
                .as_str()
                .context("Missing validated username")?;
            let pass = account["password"]
                .as_str()
                .context("Missing validated password")?;
            let role = account["role"].as_str().context("Missing validated role")?;
            if management && user.role != devils_contracts::AccountRole::Admin && role != "player" {
                return Err(reject(403, "GMs can only create player-level accounts."));
            }
            let room = if let Some(value) = account.get("roomId") {
                let room = value
                    .as_i64()
                    .filter(|id| *id > 0)
                    .ok_or_else(|| bad("Invalid room id."))?;
                if auth::role(db, user.id, room, r.session())?.as_deref() != Some("gm") {
                    return Err(reject(403, "You must be this room's GM."));
                }
                Some(room)
            } else {
                None
            };
            unique(db, name)?;
            let hash = hashed(pass)?;
            db.execute("INSERT INTO accounts(username,password_hash,is_admin,account_role,created_by) VALUES(?,?,?,?,?)",params![name,hash,role=="admin",role,user.id])?;
            let id = db.last_insert_rowid();
            if let Some(room) = room {
                db.execute(
                    "INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'player')",
                    [room, id],
                )?;
            }
            let response = if management {
                json!({"player":{"id":id,"username":name,"role":role,"rooms":[],"ownedRooms":[]}})
            } else {
                json!({"account":{"id":id,"username":name,"role":role,"isAdmin":role=="admin"}})
            };
            Ok(Output::json(201, response))
        }
        "/api/accounts/:accountId/password" => {
            let user = r.account()?;
            let target = r.param("accountId").parse::<i64>().unwrap_or_default();
            let (is_admin,player,managed):(bool,bool,bool)=db.query_row(&format!("SELECT is_admin,account_role='player',{CHECK_PLAYER} FROM accounts WHERE id=?2"),[user.id,target],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?))).optional()?.ok_or_else(||missing("Account not found."))?;
            if !user.is_admin {
                if is_admin {
                    return Err(reject(
                        403,
                        "Game masters cannot reset a server admin’s password.",
                    ));
                }
                if !player || !managed {
                    return Err(reject(
                        403,
                        "You can only reset passwords for your room’s players.",
                    ));
                }
            }
            change_password(db, target, hashed(&password(body)?)?, events)
        }
        "/api/management/players/:playerId/password-reset"
        | "/api/management/players/:playerId/password" => {
            let user = r.account()?;
            manager(&user)?;
            let target = r.param("playerId").parse::<i64>().unwrap_or_default();
            if !manageable(db, &user, target)? {
                return Err(missing("Player not found."));
            }
            if r.method() == "PATCH" {
                let pass =
                    password(body).map_err(|_| bad("Passwords must contain 14–128 characters."))?;
                return change_password(db, target, hashed(&pass)?, events);
            }
            let key = token()?;
            let expires = expiry(1)?;
            db.execute("INSERT INTO password_resets(account_id,token_hash,password_hash,expires_at)
                SELECT id,?,password_hash,? FROM accounts WHERE id=?
                ON CONFLICT(account_id) DO UPDATE SET token_hash=excluded.token_hash,password_hash=excluded.password_hash,expires_at=excluded.expires_at",
                params![digest(&key),expires,target])?;
            Ok(Output::ok(json!({"token":key,"expiresAt":expires}))
                .header("cache-control", "no-store"))
        }
        "/api/password-reset" | "/api/password-reset/open" => {
            let open = r.resource().ends_with("/open");
            let request = input(
                if open {
                    "account.open"
                } else {
                    "account.reset"
                },
                body,
            )?;
            let key = request["token"]
                .as_str()
                .context("Missing validated token")?;
            let (id, name, admin) = reset_account(r, key)?.ok_or_else(|| bad(UNAVAILABLE))?;
            let state = crate::maintenance::read(db)?;
            if state.enabled && !admin {
                return Err(api::paused(&state.message));
            }
            if open {
                let mut info = json!({"username":name});
                if admin {
                    info["adminRecovery"] = json!(true);
                }
                return Ok(Output::ok(info));
            }
            let hash = hashed(
                request["password"]
                    .as_str()
                    .context("Missing validated password")?,
            )?;
            db.execute("UPDATE invitations SET revoked_at=CURRENT_TIMESTAMP WHERE account_id=? AND redeemed_at IS NULL AND revoked_at IS NULL",[id])?;
            db.execute("DELETE FROM password_resets WHERE account_id=?", [id])?;
            change_password(db, id, hash, events)
        }
        _ => invitations(r, &mut hashed),
    }
}

const STATE:&str="CASE WHEN i.redeemed_at IS NOT NULL THEN 'redeemed' WHEN i.revoked_at IS NOT NULL THEN 'revoked'
    WHEN julianday(i.expires_at)<=julianday('now') THEN 'expired' ELSE 'pending' END";
fn invitations<'a>(
    r: &Request,
    hashed: &mut impl FnMut(&str) -> Result<&'a str>,
) -> Result<Output> {
    let db = r.db;
    if r.resource().starts_with("/api/invitations/") {
        let key = digest(r.param("token"));
        if r.method() == "GET" {
            let invitation=db.query_row(&format!("SELECT a.username,r.name,r.system,i.expires_at,{STATE}
                FROM invitations i JOIN accounts a ON a.id=i.account_id JOIN rooms r ON r.id=i.room_id WHERE i.token_hash=?"),[key],
                |row|Ok(json!({"username":row.get::<_,String>(0)?,"roomName":row.get::<_,String>(1)?,
                        "system":row.get::<_,String>(2)?,"expiresAt":row.get::<_,String>(3)?,"status":row.get::<_,String>(4)?})))
                .optional()?.ok_or_else(||missing("Invitation not found."))?;
            return Ok(Output::ok(json!({"invitation":invitation})));
        }
        let pass = password(r.body())?;
        let (id,room,player,name):(i64,i64,i64,String)=db.query_row("SELECT i.id,i.room_id,i.account_id,a.username FROM invitations i
            JOIN accounts a ON a.id=i.account_id
            WHERE i.token_hash=? AND i.redeemed_at IS NULL AND i.revoked_at IS NULL AND julianday(i.expires_at)>julianday('now')",
            [key],|row|Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))).optional()?.ok_or_else(||reject(410,EXPIRED))?;
        let hash = hashed(&pass)?;
        let claimed=db.execute("UPDATE invitations SET redeemed_at=CURRENT_TIMESTAMP
            WHERE id=? AND redeemed_at IS NULL AND revoked_at IS NULL AND julianday(expires_at)>julianday('now')",[id])?;
        if claimed != 1 {
            return Err(reject(410, EXPIRED));
        }
        db.execute(
            "UPDATE accounts SET password_hash=? WHERE id=?",
            params![hash, player],
        )?;
        db.execute(
            "INSERT INTO memberships(room_id,account_id,role) VALUES(?,?,'player')",
            [room, player],
        )?;
        let cookie = auth::issue_cookie(db, player)?;
        return Ok(Output::ok(
            json!({"account":{"id":player,"username":name,"role":"player","isAdmin":false}}),
        )
        .header("set-cookie", cookie));
    }
    let user = r.account()?;
    let room = r.param("roomId").parse::<i64>().unwrap_or_default();
    if auth::role(db, user.id, room, r.session())?.as_deref() != Some("gm") {
        let verb = match r.method() {
            "DELETE" => "revoke",
            "POST" => "create",
            _ => "manage",
        };
        return Err(reject(
            403,
            format!("Only the room GM can {verb} invitations."),
        ));
    }
    match r.method() {
        "GET" => {
            let mut stmt=db.prepare_cached(&format!("SELECT i.id,a.username,i.expires_at,{STATE}
                FROM invitations i JOIN accounts a ON a.id=i.account_id WHERE i.room_id=? ORDER BY i.id DESC"))?;
            let invites = stmt
                .query_map([room], |row| {
                    Ok(
                        json!({"id":row.get::<_,i64>(0)?,"username":row.get::<_,String>(1)?,
                "expiresAt":row.get::<_,String>(2)?,"status":row.get::<_,String>(3)?}),
                    )
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(Output::ok(json!({"invitations":invites})))
        }
        "DELETE" => {
            let id = r.param("invitationId").parse::<i64>().unwrap_or_default();
            let revoked = db.execute(
                "UPDATE invitations SET revoked_at=CURRENT_TIMESTAMP
                WHERE id=? AND room_id=? AND redeemed_at IS NULL AND revoked_at IS NULL",
                [id, room],
            )?;
            if revoked != 1 {
                return Err(missing("Pending invitation not found."));
            }
            Ok(Output::empty(204))
        }
        "POST" => {
            let request = input("account.invite", r.body())?;
            let name = request["username"]
                .as_str()
                .context("Missing validated username")?;
            unique(db, name)?;
            let placeholder = hashed(&token()?)?;
            let key = token()?;
            let expires = expiry(30)?;
            db.execute(
                "INSERT INTO accounts(username,password_hash,created_by) VALUES(?,?,?)",
                params![name, placeholder, user.id],
            )?;
            let player = db.last_insert_rowid();
            db.execute(
                "INSERT INTO invitations(token_hash,room_id,account_id,expires_at) VALUES(?,?,?,?)",
                params![digest(&key), room, player, expires],
            )?;
            Ok(Output::json(
                201,
                json!({"invitation":{"id":db.last_insert_rowid(),"username":name,"token":key,"expiresAt":expires,"status":"pending"}}),
            ))
        }
        _ => Err(missing("Not found.")),
    }
}
