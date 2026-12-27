//! The pause is shared by the game, Tables and the local CLI. Always read
//! SQLite at admission and after work which can outlive that decision.
use crate::{
    api::{self, Request, bad, reject},
    app::Output,
    auth,
    config::{Config, Mode},
    migrations,
};
use anyhow::{Result, ensure};
use axum::{
    Json,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use clap::{Args, Subcommand};
use devils_contracts::{
    DEFAULT_MAINTENANCE_MESSAGE, MAINTENANCE_MESSAGE_LIMIT, MaintenanceState, MaintenanceStatus,
};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::path::PathBuf;

pub fn read(db: &Connection) -> Result<MaintenanceState> {
    let message: Option<String> = db
        .prepare_cached("SELECT message FROM maintenance WHERE id=1")?
        .query_row([], |r| r.get(0))
        .optional()?;
    Ok(MaintenanceState {
        enabled: message.is_some(),
        message: message.unwrap_or_default(),
    })
}
fn valid(s: &str) -> bool {
    s.encode_utf16().count() <= MAINTENANCE_MESSAGE_LIMIT
}
fn write(db: &Connection, enabled: bool, message: &str) -> Result<MaintenanceState> {
    if enabled {
        let text = if message.is_empty() {
            DEFAULT_MAINTENANCE_MESSAGE
        } else {
            message
        };
        db.execute("INSERT INTO maintenance(id,message) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET message=excluded.message",[text])?;
    } else {
        db.execute("DELETE FROM maintenance WHERE id=1", [])?;
    }
    read(db)
}

pub fn status(r: &Request<'_>) -> Result<Output> {
    let value = MaintenanceStatus {
        state: read(r.db)?,
        is_admin: auth::lookup(r.db, r.session())?.is_some_and(|u| u.is_admin),
    };
    Ok(Output::serialized(&value)?.header("cache-control", "no-store"))
}
pub fn change(r: &Request<'_>) -> Result<Output> {
    let tx = rusqlite::Transaction::new_unchecked(r.db, rusqlite::TransactionBehavior::Immediate)?;
    if !r.account()?.is_admin {
        return Err(reject(
            403,
            "Only an administrator can change maintenance mode.",
        ));
    }
    let invalid = || bad("Check the maintenance setting and message.");
    let body = r.body().as_object().ok_or_else(invalid)?;
    let enabled = body
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(invalid)?;
    let message = match body.get("message") {
        None => "",
        Some(Value::String(text)) => trim(text),
        _ => return Err(invalid()),
    };
    if body
        .keys()
        .any(|k| !matches!(k.as_str(), "enabled" | "message"))
        || !valid(message)
    {
        return Err(invalid());
    }
    let response = write(&tx, enabled, message)?;
    tx.commit()?;
    Output::serialized(&response)
}
fn trim(text: &str) -> &str {
    text.trim_matches(|c: char| c == '\u{feff}' || c.is_whitespace() && c != '\u{85}')
}

pub fn public(method: &str, path: &str) -> bool {
    // Match exactly one trailing slash, just like the reference middleware.
    let path = path.strip_suffix('/').unwrap_or(path);
    match method {
        "GET" | "HEAD" => ["/api/maintenance", "/api/status", "/api/me", "/api/themes"]
            .iter()
            .any(|x| path.eq_ignore_ascii_case(x)),
        "POST" => [
            "/api/login",
            "/api/password-reset/open",
            "/api/password-reset",
        ]
        .iter()
        .any(|x| path.eq_ignore_ascii_case(x)),
        _ => false,
    }
}
pub fn blocked(db: &Connection, session: &str) -> Result<Option<String>> {
    let state = read(db)?;
    if !state.enabled || auth::lookup(db, session)?.is_some_and(|a| a.is_admin) {
        Ok(None)
    } else {
        Ok(Some(state.message))
    }
}
pub fn recheck(r: &Request<'_>) -> Result<()> {
    let state = read(r.db)?;
    if !state.enabled {
        return Ok(());
    }
    let admin = if let Some(grant) = crate::cli_keys::Grant::read(r.data)? {
        grant.require(r.db)?.is_admin
    } else {
        auth::lookup(r.db, r.session())?.is_some_and(|a| a.is_admin)
    };
    if !admin {
        return Err(api::paused(&state.message));
    }
    Ok(())
}
pub fn failure(message: &str) -> Value {
    json!({"code":"MAINTENANCE","error":message})
}
pub fn unavailable(message: &str) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        [(header::CACHE_CONTROL, "no-store")],
        Json(failure(message)),
    )
        .into_response()
}

#[derive(Args)]
pub struct Control {
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,
    #[command(subcommand)]
    action: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Pause non-administrator access, optionally showing a message.
    Enable { message: Option<String> },
    /// Resume normal access on both servers.
    Disable,
    /// Show the saved state and any active notice.
    Status,
}
pub fn run(control: Control) -> Result<()> {
    let config = Config::load(Mode::Game, control.data_dir, None, None)?;
    let mut db = migrations::open(&config.paths)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let state = match control.action {
        Action::Enable { message } => {
            let text = trim(message.as_deref().unwrap_or(""));
            ensure!(
                valid(text),
                "Use a message of at most {MAINTENANCE_MESSAGE_LIMIT} characters."
            );
            write(&tx, true, text)?
        }
        Action::Disable => write(&tx, false, "")?,
        Action::Status => read(&tx)?,
    };
    tx.commit()?;
    if state.enabled {
        println!("Maintenance enabled. {}", state.message)
    } else {
        println!("Maintenance disabled.")
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_routes_are_a_small_allowlist() {
        for (method, path) in [
            ("HEAD", "/api/ME/"),
            ("GET", "/api/status"),
            ("POST", "/api/password-reset/open"),
        ] {
            assert!(public(method, path));
        }
        for (method, path) in [
            ("DELETE", "/api/me"),
            ("POST", "/api/maintenance"),
            ("GET", "/api/themes/1"),
            ("GET", "/api/me//"),
            ("POST", "/api/setup"),
            ("GET", "/api/rooms/2/preview/api/status"),
        ] {
            assert!(!public(method, path));
        }
    }
    #[test]
    fn uses_the_browser_length_and_trim() {
        let input = "🎲".repeat(250);
        assert!(valid(trim(&format!("\u{feff} {input} \n"))));
        assert!(!valid(&(input + "!")));
    }
}
