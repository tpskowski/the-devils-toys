//! Declarative request fields. Preserve JavaScript string limits, strict
//! keys and field order, including canonical order for ledger digests.
pub(crate) mod contract;
use anyhow::Result;

fn space(c: char) -> bool {
    c.is_whitespace() && c != '\u{85}' || c == '\u{feff}'
}
pub(super) fn parse(name: &str, input: &Value) -> Result<Value> {
    contract::parse(name, input, None).map_err(super::bad)
}

use serde_json::{Value, json};
pub(super) type RowFn = fn(Value, &str) -> Result<Value>;
pub(super) enum Rule {
    Str(usize, usize, bool),
    Int(i64, i64),
    Bool,
    NullableInt,
    Array(Box<Rule>, usize, usize),
    Record(Box<Rule>),
    Row(RowFn),
    Any,
    Stat(bool),
}
pub(super) use Rule::*;
pub(super) const ANY: usize = usize::MAX;
pub(super) const RAW: Rule = Str(0, ANY, false);
pub(super) const KEY: Rule = Str(1, ANY, false);
pub(super) const FILE: Rule = Str(1, 300, false);
pub(super) fn array(item: Rule, max: usize) -> Rule {
    Array(Box::new(item), 0, max)
}
pub(super) fn clean(max: usize) -> Rule {
    Str(0, max, true)
}
pub(super) fn name(max: usize) -> Rule {
    Str(1, max, true)
}
pub(super) fn record(item: Rule) -> Rule {
    Record(Box::new(item))
}
fn at(prefix: &str, key: &str) -> String {
    if prefix.is_empty() {
        key.into()
    } else {
        format!("{prefix}.{key}")
    }
}
#[derive(Debug)]
struct InvalidField {
    field: String,
    reason: String,
}
impl std::fmt::Display for InvalidField {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if !self.field.is_empty() {
            write!(f, "{}: ", self.field)?;
        }
        f.write_str(&self.reason)
    }
}
impl std::error::Error for InvalidField {}
fn error(field: &str, message: impl std::fmt::Display) -> anyhow::Error {
    InvalidField {
        field: field.into(),
        reason: message.to_string(),
    }
    .into()
}
pub(super) fn reject(e: anyhow::Error) -> anyhow::Error {
    let message = e
        .downcast_ref::<InvalidField>()
        .map(|v| v.reason.clone())
        .unwrap_or_else(|| e.to_string());
    super::bad(message)
}
fn wrong(path: &str, expected: &str, value: &Value) -> anyhow::Error {
    let received = match value {
        Value::Null => "null",
        Value::Array(_) => "array",
        Value::String(_) => "string",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::Object(_) => "object",
    };
    error(path, format!("Expected {expected}, received {received}"))
}
impl Rule {
    fn parse(&self, mut value: Value, path: &str) -> Result<Value> {
        match self {
            Str(min, max, trim) => {
                let raw = value
                    .as_str()
                    .ok_or_else(|| wrong(path, "string", &value))?;
                let s = if *trim { raw.trim_matches(space) } else { raw };
                let len = s.encode_utf16().count();
                if len < *min {
                    return Err(error(
                        path,
                        format!("String must contain at least {min} character(s)"),
                    ));
                }
                if len > *max {
                    return Err(error(
                        path,
                        format!("String must contain at most {max} character(s)"),
                    ));
                }
                if s.len() != raw.len() {
                    return Ok(json!(s));
                }
            }
            Int(min, max) => {
                let n = value
                    .as_f64()
                    .ok_or_else(|| wrong(path, "number", &value))?;
                if n.fract() != 0. {
                    return Err(error(path, "Expected integer, received float"));
                }
                if n < *min as f64 {
                    return Err(error(
                        path,
                        format!("Number must be greater than or equal to {min}"),
                    ));
                }
                if n > *max as f64 {
                    return Err(error(
                        path,
                        format!("Number must be less than or equal to {max}"),
                    ));
                }
                return Ok(json!(n as i64));
            }
            NullableInt if !value.is_null() => return Int(i64::MIN, i64::MAX).parse(value, path),
            Bool if !value.is_boolean() => return Err(wrong(path, "boolean", &value)),
            Array(rule, min, max) => {
                let Value::Array(ref mut values) = value else {
                    return Err(wrong(path, "array", &value));
                };
                if values.len() < *min {
                    return Err(error(
                        path,
                        format!("Array must contain at least {min} element(s)"),
                    ));
                }
                if values.len() > *max {
                    return Err(error(
                        path,
                        format!("Array must contain at most {max} element(s)"),
                    ));
                }
                for (i, v) in values.iter_mut().enumerate() {
                    *v = rule.parse(v.take(), &at(path, &i.to_string()))?
                }
            }
            Record(rule) => {
                let Value::Object(ref mut obj) = value else {
                    return Err(wrong(path, "object", &value));
                };
                obj.shift_remove("__proto__");
                for (key, v) in obj {
                    *v = rule.parse(v.take(), &at(path, key))?
                }
            }
            Row(parse) => return parse(value, path),
            Stat(nullable)
                if !(value.is_number() || value.is_string() || *nullable && value.is_null()) =>
            {
                return Err(error(path, "Invalid input"));
            }
            _ => {}
        }
        Ok(value)
    }
}
enum Presence {
    Required,
    Optional,
    Default(Value),
}
pub(super) struct Field(&'static str, Rule, Presence);
pub(super) fn required(k: &'static str, rule: Rule) -> Field {
    Field(k, rule, Presence::Required)
}
pub(super) fn optional(k: &'static str, rule: Rule) -> Field {
    Field(k, rule, Presence::Optional)
}
pub(super) fn default(k: &'static str, rule: Rule, v: Value) -> Field {
    Field(k, rule, Presence::Default(v))
}
pub(super) fn order() -> Field {
    default("sortOrder", Int(0, 9999), json!(0))
}
pub(super) fn fields(
    mut value: Value,
    path: &str,
    schema: &[Field],
    strict: bool,
) -> Result<Value> {
    let Value::Object(ref mut obj) = value else {
        return Err(wrong(path, "object", &value));
    };
    let mut out = json!({});
    for Field(key, rule, presence) in schema {
        let key = *key;
        let field = at(path, key);
        out[key] = if let Some(value) = obj.shift_remove(key) {
            rule.parse(value, &field)?
        } else {
            match presence {
                Presence::Required => return Err(error(&field, "Required")),
                Presence::Optional => continue,
                Presence::Default(v) => v.clone(),
            }
        };
    }
    if strict && !obj.is_empty() {
        let unknown = obj
            .keys()
            .map(|k| format!("'{k}'"))
            .collect::<Vec<_>>()
            .join(", ");
        return Err(error(
            path,
            format!("Unrecognized key(s) in object: {unknown}"),
        ));
    }
    Ok(out)
}
pub(super) fn row(value: Value, path: &str, schema: &[Field]) -> Result<Value> {
    fields(value, path, schema, true)
}
pub(crate) fn config(v: Value, p: &str) -> Result<Value> {
    row(
        v,
        p,
        &[
            required("base", KEY),
            required("modules", array(KEY, ANY)),
            required("resolutions", record(KEY)),
            optional("modes", record(KEY)),
        ],
    )
}

pub(super) fn character_context(value: Value) -> Result<Value> {
    row(
        value,
        "",
        &[
            required("profile", KEY),
            required("modules", array(KEY, 256)),
            required("resolutions", record(KEY)),
        ],
    )
}
