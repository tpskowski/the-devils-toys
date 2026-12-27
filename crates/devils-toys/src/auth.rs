//! The cookie is scoped to the host, so the game and editor can exchange
//! sessions even when one of them is still running the Node implementation.
use crate::{
    config::Config,
    random::random_bytes,
    store::{DB, connect},
};
use anyhow::{Context, Result};
use axum::{
    Json,
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
pub use devils_contracts::{Account, AccountRole};
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde_json::{Value, json};
use std::time::SystemTime;
use time::{Duration, OffsetDateTime, macros::format_description};

pub const COOKIE: &str = "devils_session";
pub(crate) fn account(row: &Row<'_>) -> rusqlite::Result<Account> {
    Ok(Account {
        id: row.get(0)?,
        username: row.get(1)?,
        is_admin: row.get(2)?,
        role: AccountRole::parse(&row.get::<_, String>(3)?).ok_or_else(|| {
            rusqlite::Error::FromSqlConversionFailure(
                3,
                rusqlite::types::Type::Text,
                "Unknown account role".into(),
            )
        })?,
    })
}
pub fn session(headers: &HeaderMap) -> Option<String> {
    for header in headers.get_all(header::COOKIE) {
        for pair in header.to_str().ok()?.split(';') {
            if let Some((COOKIE, value)) = pair.trim().split_once('=') {
                return percent_encoding::percent_decode_str(value.trim_matches('"'))
                    .decode_utf8()
                    .ok()
                    .map(|v| v.into_owned());
            }
        }
    }
    None
}
pub fn lookup(db: &Connection, id: &str) -> Result<Option<Account>> {
    if id.is_empty() {
        return Ok(None);
    }
    let mut q=db.prepare_cached("SELECT a.id,a.username,a.is_admin,a.account_role FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.id=? AND julianday(s.expires_at)>julianday('now')")?;
    Ok(q.query_row([id], account).optional()?)
}
pub fn role(db: &Connection, account: i64, room: i64, id: &str) -> Result<Option<String>> {
    let mut q=db.prepare_cached("SELECT CASE WHEN m.role='player' AND EXISTS(
 SELECT 1 FROM room_admin_sessions g JOIN accounts a ON a.id=g.account_id JOIN sessions s ON s.id=g.session_id AND s.account_id=a.id
 WHERE g.session_id=? AND g.account_id=m.account_id AND g.room_id=m.room_id AND a.is_admin=1 AND julianday(s.expires_at)>julianday('now')) THEN 'gm' ELSE m.role END
 FROM memberships m WHERE m.account_id=? AND m.room_id=?")?;
    Ok(q.query_row(params![id, account, room], |r| r.get(0))
        .optional()?)
}
pub fn can_configure(db: &Connection, account: &Account, room: i64, id: &str) -> Result<bool> {
    if room <= 0 || account.role == AccountRole::Player {
        return Ok(false);
    }
    let membership = role(db, account.id, room, id)?;
    if membership.as_deref() == Some("player") {
        return Ok(false);
    }
    if account.is_admin {
        return Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM rooms WHERE id=?)",
            [room],
            |r| r.get(0),
        )?);
    }
    Ok(membership.as_deref() == Some("gm"))
}
pub fn error(status: u16, message: &str) -> Response {
    (
        axum::http::StatusCode::from_u16(status)
            .unwrap_or(axum::http::StatusCode::INTERNAL_SERVER_ERROR),
        Json(json!({"error":message})),
    )
        .into_response()
}
pub const CLEAR: &str = "devils_session=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
pub fn issue_cookie(db: &Connection, account_id: i64) -> Result<String> {
    let token = URL_SAFE_NO_PAD.encode(random_bytes(32)?);
    let expires = OffsetDateTime::now_utc() + Duration::days(30);
    let iso = expires.format(format_description!(
        "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
    ))?;
    db.execute(
        "INSERT INTO sessions(id,account_id,expires_at) VALUES(?,?,?)",
        params![token, account_id, iso],
    )?;
    let cookie = format!(
        "{COOKIE}={token}; Path=/; Expires={}; HttpOnly; SameSite=Strict",
        httpdate::fmt_http_date(SystemTime::from(expires))
    );
    Ok(cookie)
}
fn set_session(db: &Connection, account: &Account, created: bool) -> Result<Response> {
    let cookie = issue_cookie(db, account.id)?;
    let mut res = Json(json!({"account":account})).into_response();
    if created {
        *res.status_mut() = axum::http::StatusCode::CREATED
    }
    res.headers_mut()
        .insert(header::SET_COOKIE, cookie.parse()?);
    Ok(res)
}
pub fn authenticate(config: &Config, setup: bool, body: &Value) -> Result<Response> {
    let mut db = connect(&config.paths.data(DB)?)?;
    let conflict = || error(409, "Server setup is already complete.");
    let refused = || error(401, "Username or password is incorrect.");
    let initialized = |db: &Connection| {
        db.query_row("SELECT EXISTS(SELECT 1 FROM accounts)", [], |r| {
            r.get::<_, bool>(0)
        })
    };
    if setup && initialized(&db)? {
        return Ok(conflict());
    }
    let field = |key: &str| body[key].as_str();
    let (Some(username), Some(password)) = (field("username"), field("password")) else {
        return Ok(error(400, "Required"));
    };
    let username = username.trim();
    let (name_len, password_len) = (
        username.encode_utf16().count(),
        password.encode_utf16().count(),
    );
    if name_len < if setup { 2 } else { 1 } {
        return Ok(error(
            400,
            if setup {
                "String must contain at least 2 character(s)"
            } else {
                "String must contain at least 1 character(s)"
            },
        ));
    }
    if setup && name_len > 32 {
        return Ok(error(400, "String must contain at most 32 character(s)"));
    }
    if setup && password_len < 14 {
        return Ok(error(400, "Passwords must contain at least 14 characters."));
    }
    if setup && password_len > 128 {
        return Ok(error(400, "String must contain at most 128 character(s)"));
    }
    if password.is_empty() {
        return Ok(error(400, "String must contain at least 1 character(s)"));
    }
    // bcrypt must never hold the SQLite write lock or stop socket pongs.
    let verified = if setup {
        None
    } else {
        let hash = db
            .query_row(
                "SELECT id,password_hash FROM accounts WHERE username=?",
                [username],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?;
        let Some((id, hash)) = hash else {
            return Ok(refused());
        };
        if !bcrypt::verify(password, &hash).unwrap_or(false) {
            return Ok(refused());
        }
        Some((id, hash))
    };
    let new_hash = if setup {
        Some(bcrypt::hash(password, 12)?)
    } else {
        None
    };
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let user = if let Some((id, hash)) = verified {
        let Some(current)=tx.query_row("SELECT id,username,is_admin,account_role FROM accounts WHERE id=? AND password_hash=?",params![id,hash],account).optional()? else{return Ok(refused())};
        current
    } else {
        if initialized(&tx)? {
            return Ok(conflict());
        }
        tx.execute("INSERT INTO accounts(username,password_hash,is_admin,account_role) VALUES(?,?,1,'admin')",params![username,new_hash.context("Missing hash")?])?;
        Account {
            id: tx.last_insert_rowid(),
            username: username.to_owned(),
            is_admin: true,
            role: AccountRole::Admin,
        }
    };
    let state = crate::maintenance::read(&tx)?;
    if (!user.is_admin || setup) && state.enabled {
        return Ok(crate::maintenance::unavailable(&state.message));
    }
    let result = set_session(&tx, &user, setup)?;
    tx.commit()?;
    Ok(result)
}
pub fn logout(db: &Connection, id: &str) -> Result<Response> {
    db.execute("DELETE FROM sessions WHERE id=?", [id])?;
    Ok((
        axum::http::StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, CLEAR)],
    )
        .into_response())
}
