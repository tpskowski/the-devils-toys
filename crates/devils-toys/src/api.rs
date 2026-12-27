//! Helpers for native endpoint handlers. Only public errors go on the wire.
//! Return Err from a multi-step mutation so SQLite rolls the whole change back.
use crate::{
    app::Output,
    auth::{self, Account},
    config::Config,
};
use anyhow::Result;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{fmt, path::PathBuf};

#[derive(Debug)]
struct Rejected(u16, Value);
impl fmt::Display for Rejected {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "HTTP {}", self.0)
    }
}
impl std::error::Error for Rejected {}
pub fn is_rejection(e: &anyhow::Error) -> bool {
    e.is::<Rejected>()
}
pub fn reject(status: u16, message: impl Into<String>) -> anyhow::Error {
    Rejected(status, json!({"error":message.into()})).into()
}
pub fn paused(message: &str) -> anyhow::Error {
    Rejected(503, crate::maintenance::failure(message)).into()
}
pub fn bad(message: impl Into<String>) -> anyhow::Error {
    reject(400, message)
}
pub fn missing(message: impl Into<String>) -> anyhow::Error {
    reject(404, message)
}
pub fn finish(result: Result<Output>) -> Result<Output> {
    match result {
        Err(e) => match e.downcast::<Rejected>() {
            Ok(Rejected(503, body)) if body["code"] == "MAINTENANCE" => {
                Ok(Output::json(503, body).header("cache-control", "no-store"))
            }
            Ok(Rejected(status, body)) => Ok(Output::json(status, body)),
            Err(e) => Err(e),
        },
        ok => ok,
    }
}
impl Output {
    pub fn empty(status: u16) -> Self {
        Self {
            status,
            ..Default::default()
        }
    }
    pub fn with_status(mut self, status: u16) -> Self {
        self.status = status;
        self
    }
    pub fn header(mut self, name: &str, value: impl Into<String>) -> Self {
        self.headers.insert(name.to_owned(), value.into());
        self
    }
    pub fn json(status: u16, value: Value) -> Self {
        Self {
            body: Some(value.to_string()),
            ..Self::empty(status)
        }
        .header("content-type", "application/json; charset=utf-8")
    }
    /// Serialize a typed payload directly instead of copying its nested
    /// objects into a second, generic JSON tree.
    pub fn serialized(value: &impl serde::Serialize) -> Result<Self> {
        let mut out = Self::empty(200).header("content-type", "application/json; charset=utf-8");
        out.body = Some(serde_json::to_string(value)?);
        Ok(out)
    }
    pub fn ok(value: Value) -> Self {
        Self::json(200, value)
    }
    pub fn bytes(mime: &str, bytes: Vec<u8>) -> Self {
        Self {
            raw: Some(bytes),
            ..Self::empty(200)
        }
        .header("content-type", mime)
    }
    pub fn attachment(self, filename: &str) -> Self {
        let safe: String = filename
            .chars()
            .map(|c| {
                if (' '..='~').contains(&c) && !matches!(c, '"' | '\\' | '/') {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        self.header(
            "content-disposition",
            format!("attachment; filename=\"{safe}\""),
        )
    }
}

pub struct Request<'a> {
    pub config: &'a Config,
    pub db: &'a Connection,
    pub data: &'a Value,
}
impl Request<'_> {
    pub fn method(&self) -> &str {
        self.data["method"].as_str().unwrap_or_default()
    }
    pub fn resource(&self) -> &str {
        self.data["resource"].as_str().unwrap_or_default()
    }
    pub fn session(&self) -> &str {
        self.data["session"].as_str().unwrap_or_default()
    }
    pub fn param(&self, key: &str) -> &str {
        self.data["params"][key].as_str().unwrap_or_default()
    }
    pub fn body(&self) -> &Value {
        &self.data["body"]
    }
    pub fn account(&self) -> Result<Account> {
        if let Some(grant) = crate::cli_keys::Grant::read(self.data)? {
            return grant.require(self.db);
        }
        auth::lookup(self.db, self.session())?.ok_or_else(|| reject(401, "Sign in required."))
    }
    // Check after the route authorizes the operation. A storage failure is
    // distinct from a client's malformed request or a configured file cap.
    pub fn upload_error(&self) -> Result<Option<&str>> {
        match self.data["uploadError"].as_str() {
            Some("UPLOAD_NO_SPACE") => Err(reject(507, "Not enough free space for the upload.")),
            Some("UPLOAD_FAILED") => Err(reject(500, "The upload could not be saved.")),
            code => Ok(code),
        }
    }
    pub fn upload(&self, message: &str) -> Result<PathBuf> {
        if let Some(kind) = self.upload_error()? {
            return Err(if kind == "LIMIT_FILE_SIZE" {
                reject(413, "File too large.")
            } else {
                bad("Invalid upload.")
            });
        }
        self.config.paths.resolve(
            self.data["upload"]["path"]
                .as_str()
                .ok_or_else(|| bad(message))?,
        )
    }
}
pub fn collator() -> icu_collator::CollatorBorrowed<'static> {
    icu_collator::Collator::try_new(Default::default(), Default::default())
        .expect("compiled collation data")
}
/// JavaScript form limits are in UTF-16 code units. SQLite stores text in
/// UTF-8, so replace an unpaired surrogate at the cut as the Node driver does.
pub fn clip(text: &str, length: usize) -> String {
    String::from_utf16_lossy(&text.encode_utf16().take(length).collect::<Vec<_>>())
}
pub fn slug(s: &str) -> bool {
    s.split('-').all(|part| {
        !part.is_empty()
            && part
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
    })
}
pub fn strings(value: &Value) -> Vec<String> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_owned))
        .collect()
}
pub fn select(value: &Value, keys: &[&str]) -> Value {
    let mut out = json!({});
    for &key in keys {
        if let Some(field) = value.get(key) {
            out[key] = field.clone();
        }
    }
    out
}
pub fn iso_now() -> Result<String> {
    Ok(
        time::OffsetDateTime::now_utc().format(time::macros::format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
        ))?,
    )
}

/// Queries name their public columns explicitly. Keep optional NULLs until
/// the endpoint decides whether the wire representation is null or absent.
pub fn rows(db: &Connection, sql: &str, params: impl rusqlite::Params) -> Result<Vec<Value>> {
    let mut stmt = db.prepare_cached(sql)?;
    let fields = stmt.column_names().map(str::to_owned).collect::<Vec<_>>();
    let mut cursor = stmt.query(params)?;
    let mut result = Vec::new();
    while let Some(row) = cursor.next()? {
        let mut record = serde_json::Map::new();
        for (i, name) in fields.iter().enumerate() {
            record.insert(name.clone(), crate::store::cell(row.get_ref(i)?)?);
        }
        result.push(Value::Object(record));
    }
    Ok(result)
}
pub fn booleans(value: &mut Value, fields: &[&str]) {
    for &name in fields {
        if let Some(v) = value.get_mut(name)
            && let Some(n) = v.as_i64()
        {
            *v = json!(n != 0);
        }
    }
}
pub fn kind(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Number(_) => "number",
        Value::Bool(_) => "boolean",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}
pub fn bounded(value: &Value, min: usize, max: usize) -> Result<&str> {
    let s = value.as_str().ok_or_else(|| bad("Required"))?.trim();
    let len = s.encode_utf16().count();
    if len < min {
        return Err(bad(format!(
            "String must contain at least {min} character(s)"
        )));
    }
    if len > max {
        return Err(bad(format!(
            "String must contain at most {max} character(s)"
        )));
    }
    Ok(s)
}
pub fn integer(value: &Value, min: i64, max: i64) -> Result<i64> {
    value
        .as_i64()
        .filter(|v| (min..=max).contains(v))
        .ok_or_else(|| bad(format!("Expected an integer between {min} and {max}.")))
}
