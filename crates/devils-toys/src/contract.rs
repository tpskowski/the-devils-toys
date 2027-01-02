//! Native evaluator for the request, system and theme contracts.
//! Schema order determines error priority and the key order of canonical JSON.
//! A missing field, an explicit null and a default have distinct meanings.
mod mesh;
mod semantic;
use devils_archives::wire::compact;
use devils_contracts::schema::{self, Check, Refinement, Shape};
use regex::Regex;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::LazyLock};

pub(crate) fn space(c: char) -> bool {
    c.is_whitespace() && c != '\u{85}' || c == '\u{feff}'
}
static CATALOG: LazyLock<HashMap<&str, Shape>> = LazyLock::new(schema::documents);
static SCHEMAS: LazyLock<HashMap<&str, Shape>> = LazyLock::new(schema::requests);

/// Inspect the same registries used by parse_owned, including their field order.
pub fn shapes() -> Value {
    json!({"documents": &*CATALOG, "requests": &*SCHEMAS})
}

fn verify(rule: &Refinement, v: &Value) -> Option<&'static str> {
    let object = v.as_object()?;
    let size = || compact(v).encode_utf16().count();
    match rule {
        Refinement::Nonempty if object.is_empty() => Some("Invalid input"),
        Refinement::Edit
            if !["startingAlignment", "name", "sheet", "ruleContext"]
                .iter()
                .any(|k| object.contains_key(*k)) =>
        {
            Some("Invalid input")
        }
        Refinement::Attributes
            if !(16..=21).contains(&object.values().filter_map(Value::as_i64).sum::<i64>()) =>
        {
            Some("Allocate one to six additional Attribute points.")
        }
        Refinement::CharacterSheet if size() > 250_000 => Some("Character data is too large."),
        Refinement::LinkedSheet if size() > 250_000 => Some("Invalid input"),
        Refinement::GroupState if size() > 250_000 => Some("Group data is too large."),
        Refinement::GroupSheet if size() > 100_000 => Some("That sheet is too large."),
        _ => None,
    }
}
fn choices<'a>(keys: impl Iterator<Item = &'a String>, separator: &str) -> String {
    keys.map(|k| format!("'{k}'"))
        .collect::<Vec<_>>()
        .join(separator)
}
fn kind(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Object(_) => "object",
        Value::Array(_) => "array",
    }
}

static UUID: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("(?i)^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$").unwrap());

/// A union skips alternatives with a type mismatch. The first alternative
/// which matched the shape but failed a limit supplies the public message.
#[derive(Default)]
struct Reader {
    first: Option<String>,
    path: Vec<String>,
    aborted: bool,
    deck: usize,
}
impl Reader {
    fn branch(&self) -> Self {
        Self {
            deck: self.deck,
            ..Self::default()
        }
    }
    fn issue(&mut self, msg: impl Into<String>) {
        if self.first.is_none() {
            self.first = Some(msg.into())
        }
    }
    fn fail(&mut self, msg: impl Into<String>) -> Value {
        self.issue(msg);
        self.aborted = true;
        Value::Null
    }
    fn wrong(&mut self, expected: &str, v: Option<&Value>) -> Value {
        match v {
            None => self.fail("Required"),
            Some(v) => self.fail(format!("Expected {expected}, received {}", kind(v))),
        }
    }
    fn number(&mut self, n: f64, checks: &[Check]) -> Value {
        for c in checks {
            match c {
                Check::Int if n.fract() != 0. => self.issue("Expected integer, received float"),
                Check::Min {
                    value,
                    inclusive: Some(false),
                    ..
                } if n <= *value => self.issue(format!("Number must be greater than {value}")),
                Check::Min { value, .. } if n < *value => {
                    self.issue(format!("Number must be greater than or equal to {value}"))
                }
                Check::Max {
                    value,
                    inclusive: Some(false),
                } if n >= *value => self.issue(format!("Number must be less than {value}")),
                Check::Max { value, .. } if n > *value => {
                    self.issue(format!("Number must be less than or equal to {value}"))
                }
                Check::Finite if !n.is_finite() => self.issue("Number must be finite"),
                _ => {}
            }
        }
        if n.fract() == 0. && n >= i64::MIN as f64 && n < i64::MAX as f64 {
            json!(n as i64)
        } else {
            json!(n)
        }
    }
    fn string(&mut self, raw: String, checks: &[Check]) -> Value {
        let mut s = raw.as_str();
        for c in checks {
            match c {
                Check::Trim => s = s.trim_matches(space),
                Check::Min { value, message, .. } if s.encode_utf16().count() < *value as usize => {
                    self.issue(message.clone().unwrap_or_else(|| {
                        format!("String must contain at least {value} character(s)")
                    }))
                }
                Check::Max { value, .. } if s.encode_utf16().count() > *value as usize => {
                    self.issue(format!("String must contain at most {value} character(s)"))
                }
                Check::Length { value } if s.encode_utf16().count() != *value => {
                    self.issue(format!("String must contain exactly {value} character(s)"))
                }
                Check::Url if url::Url::parse(s).is_err() => self.issue("Invalid url"),
                Check::Uuid if !UUID.is_match(s) => self.issue("Invalid uuid"),
                Check::Regex {
                    pattern, message, ..
                } if !pattern.is_match(s) => self.issue(message.as_deref().unwrap_or("Invalid")),
                _ => {}
            }
        }
        if s.len() == raw.len() {
            Value::String(raw)
        } else {
            json!(s)
        }
    }

    // Build the field path only when an error unwinds through the schema.
    fn field(&mut self, k: impl ToString, shape: &Shape, input: Option<Value>) -> Value {
        let clean = self.first.is_none();
        let out = self.read(shape, input);
        if clean && self.first.is_some() {
            self.path.push(k.to_string())
        }
        out
    }
    fn read(&mut self, shape: &Shape, input: Option<Value>) -> Value {
        use Shape::*;
        if self.aborted {
            return Value::Null;
        }
        match shape {
            Tuple { items } => {
                let Some(Value::Array(values)) = input else {
                    return self.wrong("array", input.as_ref());
                };
                if values.len() < items.len() {
                    return self.fail(format!(
                        "Array must contain at least {} element(s)",
                        items.len()
                    ));
                }
                if values.len() > items.len() {
                    self.issue(format!(
                        "Array must contain at most {} element(s)",
                        items.len()
                    ))
                }
                Value::Array(
                    items
                        .iter()
                        .zip(values)
                        .enumerate()
                        .map(|(i, (s, v))| self.field(i, s, Some(v)))
                        .collect(),
                )
            }
            Semantic { rule, inner } => {
                let mut data = self.read(inner, input);
                if self.first.is_none()
                    && let Err(issue) = semantic::check(rule, &mut data)
                {
                    if !issue.key.is_empty() {
                        self.path.push(issue.key);
                    }
                    self.issue(issue.reason);
                }
                data
            }
            Unknown => input.unwrap_or_default(),
            Boolean => match input {
                Some(v @ Value::Bool(_)) => v,
                v => self.wrong("boolean", v.as_ref()),
            },
            String { checks } => match input {
                Some(Value::String(s)) => self.string(s, checks),
                v => self.wrong("string", v.as_ref()),
            },
            Number { checks } => match input.as_ref().and_then(Value::as_f64) {
                Some(n) => self.number(n, checks),
                None => self.wrong("number", input.as_ref()),
            },
            Literal { value } => {
                if input.as_ref() == Some(value)
                    || value.is_number() && input.as_ref().and_then(Value::as_f64) == value.as_f64()
                {
                    value.clone()
                } else {
                    self.fail(format!("Invalid literal value, expected {value}"))
                }
            }
            Enum { values } => match input {
                Some(Value::String(s)) if values.contains(&s) => Value::String(s),
                Some(Value::String(s)) => self.fail(format!(
                    "Invalid enum value. Expected {}, received '{s}'",
                    choices(values.iter(), " | ")
                )),
                v => self.wrong(&choices(values.iter(), " | "), v.as_ref()),
            },
            Object { fields, strict } => {
                let Some(Value::Object(mut obj)) = input else {
                    return self.wrong("object", input.as_ref());
                };
                let mut out = json!({});
                for (name, rule) in fields {
                    let field = obj.shift_remove(name);
                    if field.is_none() && matches!(rule, Optional { .. }) {
                        continue;
                    }
                    out[name] = self.field(name, rule, field);
                    if self.aborted {
                        break;
                    }
                }
                if *strict && !obj.is_empty() {
                    self.issue(format!(
                        "Unrecognized key(s) in object: {}",
                        choices(obj.keys(), ", ")
                    ));
                }
                out
            }
            Record { key, value } => {
                let Some(Value::Object(obj)) = input else {
                    return self.wrong("object", input.as_ref());
                };
                let mut out = json!({});
                for (k, v) in obj {
                    let name = self.field(&k, key, Some(Value::String(k.clone())));
                    let field = self.field(&k, value, Some(v));
                    if self.aborted {
                        break;
                    }
                    if let Some(k) = name.as_str().filter(|k| *k != "__proto__") {
                        out[k] = field;
                    }
                }
                out
            }
            Array {
                inner,
                min,
                max,
                exact,
                deck,
            } => {
                let Some(Value::Array(mut items)) = input else {
                    return self.wrong("array", input.as_ref());
                };
                if let Some(n) = exact
                    && items.len() != *n
                {
                    self.issue(format!("Array must contain exactly {n} element(s)"))
                }
                if let Some(n) = min
                    && items.len() < *n
                {
                    self.issue(format!("Array must contain at least {n} element(s)"))
                }
                if let Some(n) = if *deck { Some(self.deck) } else { *max }
                    && items.len() > n
                {
                    self.issue(format!("Array must contain at most {n} element(s)"))
                }
                for (i, v) in items.iter_mut().enumerate() {
                    *v = self.field(i, inner, Some(v.take()));
                    if self.aborted {
                        break;
                    }
                }
                Value::Array(items)
            }
            DiscriminatedUnion { key, options } => {
                let Some(Value::Object(ref obj)) = input else {
                    return self.wrong("object", input.as_ref());
                };
                if let Some((_, schema)) = options
                    .iter()
                    .find(|(name, _)| obj.get(key).and_then(Value::as_str) == Some(name))
                {
                    self.read(schema, input)
                } else {
                    if self.first.is_none() {
                        self.path.push(key.clone())
                    }
                    self.fail(format!(
                        "Invalid discriminator value. Expected {}",
                        choices(options.iter().map(|(k, _)| k), " | ")
                    ))
                }
            }
            Union { options } => {
                let mut first = None;
                for schema in options {
                    let mut branch = self.branch();
                    let result = branch.read(schema, input.clone());
                    if branch.first.is_none() {
                        return result;
                    }
                    if !branch.aborted && first.is_none() {
                        first = Some((branch.first.unwrap(), branch.path))
                    }
                }
                if let Some((message, path)) = first {
                    if self.first.is_none() {
                        self.path = path;
                    }
                    self.issue(message);
                    Value::Null
                } else {
                    self.fail("Invalid input")
                }
            }
            Optional { inner } => self.read(inner, input),
            Nullable { .. } if input.as_ref().is_some_and(Value::is_null) => Value::Null,
            Nullable { inner } => self.read(inner, input),
            Default { inner, value } => {
                self.read(inner, Some(input.unwrap_or_else(|| value.clone())))
            }
            Catch { inner } => {
                let mut branch = self.branch();
                let out = branch.read(inner, input);
                if branch.first.is_none() {
                    out
                } else {
                    Value::Null
                }
            }
            Effects { name, inner } => {
                let data = self.read(inner, input);
                if self.first.is_none()
                    && let Some(problem) = verify(name, &data)
                {
                    self.issue(problem)
                }
                data
            }
        }
    }
}

pub(crate) fn parse(name: &str, v: &Value, deck: Option<u64>) -> Result<Value, String> {
    parse_owned(name, v.clone(), deck)
}

pub(crate) fn parse_owned(name: &str, v: Value, deck: Option<u64>) -> Result<Value, String> {
    parse_document(name, v, deck, None)
}

// Bundle diagnostics identify the source file. Standalone validation uses the field path.
pub(crate) fn parse_document(
    name: &str,
    v: Value,
    deck: Option<u64>,
    file: Option<&str>,
) -> Result<Value, String> {
    let catalog = CATALOG.contains_key(name);
    let shape = if catalog {
        CATALOG.get(name)
    } else {
        SCHEMAS.get(name)
    }
    .ok_or_else(|| format!("Unknown input contract: {name}"))?;
    let mut r = Reader {
        deck: deck.unwrap_or_default() as usize,
        ..Reader::default()
    };
    let out = r.read(shape, Some(v));
    match r.first {
        Some(reason) if let Some(file) = file => Err(format!("{file}: {reason}")),
        Some(reason) if catalog => {
            r.path.reverse();
            Err(format!("{}: {reason}", r.path.join("."))
                .trim_start_matches(": ")
                .to_owned())
        }
        Some(reason) => Err(reason),
        None => Ok(out),
    }
}

pub fn definition(name: &str, v: &Value) -> anyhow::Result<Value> {
    parse(name, v, None).map_err(|e| anyhow::anyhow!("Invalid {name} definition at {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compiled_contracts() {
        assert_eq!(SCHEMAS.len(), 52);
        assert_eq!(CATALOG.len(), 4);
        assert_eq!(
            parse("character", &json!({"name":"  Cat  ","admin":true}), None).unwrap(),
            json!({"name":"Cat","unassigned":false,"sheet":{}})
        );
        assert!(
            parse(
                "linked",
                &json!({"modeId":"fruit","name":"Cat","admin":true}),
                None
            )
            .is_err()
        );
        assert!(
            parse(
                "cards",
                &json!({"action":"deal","revision":0,"groups":[[1,2],[3,4]]}),
                Some(1)
            )
            .is_err()
        );
        assert_eq!(
            parse("chases", &json!([null, "malformed"]), None).unwrap(),
            json!([null, null])
        );
    }
}
