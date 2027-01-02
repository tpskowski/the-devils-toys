//! One connection per owning application thread.
use anyhow::Result;
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, types::ValueRef};
use serde_json::{Value, json};
use std::path::Path;

pub const DB: &str = "devils-toys.sqlite";
pub fn connect(path: &Path) -> Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.pragma_update(None, "foreign_keys", true)?;
    conn.set_prepared_statement_cache_capacity(128);
    Ok(conn)
}
pub(crate) fn cell(value: ValueRef<'_>) -> Result<Value> {
    Ok(match value {
        ValueRef::Null => Value::Null,
        ValueRef::Text(v) => json!(std::str::from_utf8(v)?),
        ValueRef::Integer(i) => json!(i),
        ValueRef::Real(n) => json!(n),
        ValueRef::Blob(v) => json!({"bytes":STANDARD.encode(v)}),
    })
}
