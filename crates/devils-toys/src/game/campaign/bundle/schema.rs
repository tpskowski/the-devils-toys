//! The wire order of object fields is significant. The previous importer
//! hashed the normalized JSON, including defaults, after schema validation.
//! Keep that order even when a file uses a different order or extra keys.
use super::*;
use anyhow::{bail, ensure};

type Row = fn(Value, &str) -> Result<Value>;
enum Rule {
    Str(usize, usize, bool),
    Int(i64, i64),
    Bool,
    NullableInt,
    Array(Box<Rule>, usize, usize),
    Record(Box<Rule>),
    Row(Row),
    Any,
    Stat(bool),
}
use Rule::*;
const ANY: usize = usize::MAX;
const RAW: Rule = Str(0, ANY, false);
const KEY: Rule = Str(1, ANY, false);
const FILE: Rule = Str(1, 300, false);
fn array(item: Rule, max: usize) -> Rule {
    Array(Box::new(item), 0, max)
}
fn clean(max: usize) -> Rule {
    Str(0, max, true)
}
fn name(max: usize) -> Rule {
    Str(1, max, true)
}
fn record(item: Rule) -> Rule {
    Record(Box::new(item))
}
fn at(prefix: &str, key: &str) -> String {
    if prefix.is_empty() {
        key.into()
    } else {
        format!("{prefix}.{key}")
    }
}
fn error(field: &str, message: impl std::fmt::Display) -> anyhow::Error {
    if field.is_empty() {
        anyhow::anyhow!("{message}")
    } else {
        anyhow::anyhow!("{field}: {message}")
    }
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
                let s = if *trim {
                    raw.trim_matches(|c: char| {
                        c.is_whitespace() && c != '\u{85}' || c == '\u{feff}'
                    })
                } else {
                    raw
                };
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
struct Field(&'static str, Rule, Presence);
fn required(k: &'static str, rule: Rule) -> Field {
    Field(k, rule, Presence::Required)
}
fn optional(k: &'static str, rule: Rule) -> Field {
    Field(k, rule, Presence::Optional)
}
fn default(k: &'static str, rule: Rule, v: Value) -> Field {
    Field(k, rule, Presence::Default(v))
}
fn order() -> Field {
    default("sortOrder", Int(0, 9999), json!(0))
}
fn fields(mut value: Value, path: &str, schema: &[Field], strict: bool) -> Result<Value> {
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
fn row(value: Value, path: &str, schema: &[Field]) -> Result<Value> {
    fields(value, path, schema, true)
}
fn valid_key(s: &str, max: usize) -> bool {
    s.len() <= max
        && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}
fn manifest(v: Value) -> Result<Value> {
    let result = fields(
        v,
        "",
        &[
            required("app", RAW),
            required("bundleVersion", Int(1, i64::MAX)),
            required("campaignId", KEY),
            required("name", name(120)),
            default("version", clean(40), json!("")),
            required("system", RAW),
            default("exportedAt", RAW, json!("")),
            default("licenses", array(RAW, ANY), json!([])),
        ],
        false,
    )?;
    ensure!(
        result["app"] == "devils-toys-campaign",
        "app: Invalid literal value, expected \"devils-toys-campaign\""
    );
    ensure!(
        valid_key(text(&result["campaignId"]), 64),
        "campaignId: a campaign id is lower-case letters, digits, and dashes"
    );
    ensure!(
        result["system"] == "*" || crate::systems::valid_id(text(&result["system"])),
        "system: a system id, or \"*\" for a campaign that needs none"
    );
    Ok(result)
}
fn config(v: Value, p: &str) -> Result<Value> {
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
fn room(v: Value) -> Result<Value> {
    let room = row(
        v,
        "",
        &[
            optional("name", name(80)),
            optional("theme", RAW),
            optional("calendarEnabled", Bool),
            optional("musicEnabled", Bool),
            optional("mapNotationEnabled", Bool),
            optional("wikiEnabled", Bool),
            optional("dice3dEnabled", Bool),
            optional("dice3dTheme", RAW),
            optional("systemConfiguration", Row(config)),
            optional("groupState", record(Any)),
        ],
    )?;
    ensure!(
        wire::compact(&room["groupState"]).encode_utf16().count() <= 250000,
        "groupState: Group data is too large."
    );
    Ok(room)
}
fn media(v: Value, p: &str) -> Result<Value> {
    row(
        v,
        p,
        &[
            required("file", KEY),
            optional("name", clean(200)),
            optional("artist", clean(200)),
            optional("title", clean(200)),
            optional("album", clean(200)),
        ],
    )
}
fn page(v: Value, p: &str) -> Result<Value> {
    row(
        v,
        p,
        &[
            required("file", FILE),
            optional("title", name(160)),
            default("sortOrder", Int(-1000000, 1000000), json!(0)),
            default("visible", Bool, json!(false)),
            optional("map", FILE),
        ],
    )
}
fn folder(v: Value, p: &str) -> Result<Value> {
    row(
        v,
        p,
        &[
            required("path", FILE),
            default("sortOrder", Int(-1000000, 1000000), json!(0)),
        ],
    )
}
fn item(v: Value, p: &str) -> Result<Value> {
    let v = row(
        v,
        p,
        &[
            optional("key", RAW),
            optional("requires", array(KEY, ANY)),
            required("listKey", Str(1, 80, false)),
            required("name", name(120)),
            default("spec", clean(200), json!("")),
            default("detail", clean(2000), json!("")),
            default("cost", clean(60), json!("")),
            default("category", clean(120), json!("")),
        ],
    )?;
    if let Some(k) = v.get("key") {
        ensure!(valid_key(text(k), 81), "{p}.key: Invalid")
    }
    Ok(v)
}
fn npc(v: Value) -> Result<Value> {
    let npc = row(
        v,
        "",
        &[
            required("name", name(100)),
            default("notes", Str(0, 10000, false), json!("")),
            default("statblock", record(Stat(false)), json!({})),
            optional("spawned", Bool),
            optional("sourceCatalogKey", RAW),
            optional("catalogKey", RAW),
        ],
    )?;
    for key in ["sourceCatalogKey", "catalogKey"] {
        if let Some(k) = npc.get(key) {
            ensure!(
                text(k)
                    .split_once(':')
                    .is_some_and(|(prefix, s)| matches!(prefix, "id" | "name") && !s.is_empty()),
                "{key}: Invalid"
            )
        }
    }
    ensure!(
        npc["spawned"] != true || npc.get("catalogKey").is_none(),
        "A spawned NPC cannot be a catalogue override."
    );
    Ok(npc)
}
fn person(v: Value, asset: bool) -> Result<Value> {
    let mut schema = vec![
        default("name", clean(120), json!("")),
        order(),
        default("sheet", record(Any), json!({})),
        optional("portrait", FILE),
    ];
    if asset {
        schema.push(default("kind", name(40), json!("starship")))
    }
    row(v, "", &schema)
}
fn side(v: Value, p: &str) -> Result<Value> {
    row(
        v,
        p,
        &[
            required("side", Str(1, 40, false)),
            default("initiative", NullableInt, Value::Null),
        ],
    )
}
fn combatant(v: Value, p: &str) -> Result<Value> {
    row(
        v,
        p,
        &[
            optional("npc", FILE),
            optional("hireling", FILE),
            optional("name", name(120)),
            optional("side", Str(1, 40, false)),
            optional("zone", name(60)),
            order(),
            optional("statblockText", record(RAW)),
            optional("statblockOverrides", record(Stat(true))),
        ],
    )
}
fn encounter(v: Value) -> Result<Value> {
    row(
        v,
        "",
        &[
            required("name", name(120)),
            default("notes", Str(0, 10000, false), json!("")),
            default("individualInitiative", Bool, json!(false)),
            optional("map", FILE),
            default("zones", array(name(60), 60), json!([])),
            default("sides", array(Row(side), 20), json!([])),
            default("combatants", array(Row(combatant), 200), json!([])),
        ],
    )
}
pub(super) fn parse(kind: &str, v: Value) -> Result<Value> {
    match kind {
        "manifest" => manifest(v),
        "room" => room(v),
        "media" => row(v, "", &[required("files", array(Row(media), 5000))]),
        "wiki" => row(
            v,
            "",
            &[
                default("files", array(Row(page), 5000), json!([])),
                default("folders", array(Row(folder), 5000), json!([])),
            ],
        ),
        "items" => row(
            v,
            "",
            &[
                default("added", array(Row(item), 2000), json!([])),
                default("retired", array(Str(1, 200, false), 2000), json!([])),
            ],
        ),
        "characters" => {
            let row = row(
                v,
                "",
                &[
                    required("name", name(80)),
                    default("sheet", record(Any), json!({})),
                ],
            )?;
            ensure!(
                wire::compact(&row["sheet"]).encode_utf16().count() <= 250000,
                "sheet: Character sheet too large."
            );
            Ok(row)
        }
        "npcs" => npc(v),
        "playlists" => row(
            v,
            "",
            &[
                required("name", name(80)),
                order(),
                default("tracks", array(KEY, 2000), json!([])),
            ],
        ),
        "hirelings" | "assets" => person(v, kind == "assets"),
        "obligations" => row(
            v,
            "",
            &[
                default("name", clean(120), json!("")),
                default("owedTo", clean(120), json!("")),
                default("amount", clean(60), json!("")),
                default("details", Str(0, 4000, false), json!("")),
                order(),
            ],
        ),
        "encounters" => encounter(v),
        "calendar" => Ok(json!(devils_rules::calendar::Calendar::parse(v)?)),
        "tables" => {
            let set = fields(
                v,
                "",
                &[
                    required("formatVersion", Any),
                    optional("setName", name(80)),
                    default("tags", array(Str(1, 60, false), 40), json!([])),
                    optional("preamble", Str(0, 20000, false)),
                    optional("postamble", Str(0, 20000, false)),
                    required("tables", Array(Box::new(Any), 1, 500)),
                ],
                false,
            )?;
            ensure!(
                set["formatVersion"].as_f64() == Some(1.),
                "formatVersion: Invalid literal value, expected 1"
            );
            Ok(set)
        }
        _ => bail!("Unknown campaign part"),
    }
}
