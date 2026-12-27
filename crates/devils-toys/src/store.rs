//! Connections are confined to their owning thread. Never round trip a
//! transaction through async HTTP handlers.
use crate::files::Paths;
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{
    Connection, params_from_iter,
    types::{Value as DbValue, ValueRef},
};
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
fn parameter(value: &Value) -> Result<DbValue> {
    Ok(match value {
        Value::Null => DbValue::Null,
        Value::String(v) => DbValue::Text(v.clone()),
        Value::Number(n) => n.as_i64().map_or_else(
            || DbValue::Real(n.as_f64().unwrap_or_default()),
            DbValue::Integer,
        ),
        Value::Bool(v) => DbValue::Integer(i64::from(*v)),
        Value::Object(_) => DbValue::Blob(
            STANDARD.decode(value["bytes"].as_str().context("Expected binary value")?)?,
        ),
        _ => bail!("Invalid SQLite value"),
    })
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
pub struct Store {
    main: std::rc::Rc<Connection>,
}
impl Store {
    pub fn open(paths: &Paths) -> Result<Self> {
        Ok(Self {
            main: std::rc::Rc::new(crate::migrations::open(paths)?),
        })
    }
    pub fn connection(&self) -> std::rc::Rc<Connection> {
        self.main.clone()
    }
    pub fn main(&self) -> Result<&Connection> {
        Ok(&self.main)
    }
    pub fn call(&self, op: &str, args: &Value) -> Result<Value> {
        if op == "sql.transaction" {
            return Ok(json!(!self.main.is_autocommit()));
        }
        let conn = &self.main;
        let sql = args[1].as_str().context("Missing SQL")?;
        if op == "sql.exec" {
            conn.execute_batch(sql)?;
            return Ok(Value::Null);
        }
        let params = args[2]
            .as_array()
            .context("Missing arguments")?
            .iter()
            .map(parameter)
            .collect::<Result<Vec<_>>>()?;
        let mut statement = conn.prepare_cached(sql)?;
        if op == "sql.run" {
            let changed = statement.execute(params_from_iter(&params))?;
            return Ok(json!({"changes":changed,"lastInsertRowid":conn.last_insert_rowid()}));
        }
        ensure!(
            op == "sql.all" || op == "sql.get",
            "Unexpected SQLite operation"
        );
        let columns: Vec<String> = statement.column_names().map(String::from).collect();
        let mut rows = statement.query(params_from_iter(&params))?;
        let mut values = Vec::new();
        while let Some(row) = rows.next()? {
            let mut result = serde_json::Map::new();
            for (pos, key) in columns.iter().enumerate() {
                result.insert(key.clone(), cell(row.get_ref(pos)?)?);
            }
            values.push(Value::Object(result));
            if op == "sql.get" {
                break;
            }
        }
        Ok(Value::Array(values))
    }
}
