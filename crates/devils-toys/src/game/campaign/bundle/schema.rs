//! The wire order of object fields is significant. The previous importer
//! hashed the normalized JSON, including defaults, after schema validation.
//! Keep that order even when a file uses a different order or extra keys.
use super::*;
use anyhow::{bail, ensure};

use crate::game::input::*;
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
            optional("characterWizardOnEntry", Bool),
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
