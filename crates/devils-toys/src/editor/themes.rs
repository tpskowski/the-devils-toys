//! Shared, version-pinned theme responses and public startup metadata.
use super::*;
use rusqlite::OptionalExtension;

const IMMUTABLE: &str = "private, max-age=31536000, immutable";
fn absent() -> Output {
    Output::bytes("text/plain; charset=utf-8", b"Not Found".to_vec()).with_status(404)
}
fn valid_hash(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
pub(super) fn handle(r: &Request<'_>, registry: &mut Registry) -> Result<Output> {
    match r.resource() {
        "/api/status" | "/api/themes" => {
            let mut stmt =
                r.db.prepare_cached("SELECT definition FROM theme_bundles ORDER BY id")?;
            let mut palettes = Vec::new();
            let mut ids = devils_contracts::THEMES
                .iter()
                .map(|name| name.to_string())
                .collect::<Vec<_>>();
            for row in stmt.query_map([], |row| row.get::<_, String>(0))? {
                let mut item = crate::theme::installed(&serde_json::from_str(&row?)?)?;
                if let Some(design) = item
                    .as_object_mut()
                    .and_then(|o| o.remove("design"))
                    .filter(Value::is_object)
                {
                    item["designRef"] =
                        api::select(&design, &["hash", "version", "author", "preview"]);
                    item["designRef"]["compiler"] = json!(0);
                } else if item["designRef"].is_object() {
                    item["designRef"]["compiler"] = json!(crate::theme::compiler::revision());
                }
                if item["room"].is_object() {
                    ids.push(item["id"].as_str().context("Invalid theme")?.to_owned());
                }
                palettes.push(item);
            }
            if r.resource() == "/api/themes" {
                return Output::serialized(&palettes);
            }
            let initialized: bool =
                r.db.query_row("SELECT EXISTS(SELECT 1 FROM accounts)", [], |row| {
                    row.get(0)
                })?;
            let systems = registry.systems(r)?;
            let mut offered = systems.iter().filter(|s| !s.retired).collect::<Vec<_>>();
            offered.sort_by_key(|s| &s.id);
            #[derive(serde::Serialize)]
            #[serde(rename_all = "camelCase")]
            struct Status<'a> {
                initialized: bool,
                systems: Vec<&'a Value>,
                room_systems: Vec<&'a Value>,
                themes: Vec<String>,
                installed_themes: Vec<Value>,
                #[serde(skip_serializing_if = "Option::is_none")]
                cli: Option<Value>,
            }
            Output::serialized(&Status {
                initialized,
                systems: offered.into_iter().map(|s| &s.status).collect(),
                room_systems: systems.iter().map(|s| &s.status).collect(),
                themes: ids,
                installed_themes: palettes,
                cli: (r.config.mode == crate::config::Mode::Game)
                    .then(|| json!({"version":1,"auth":["key"],"systemInstall":true,"gm":true})),
            })
        }
        "/api/theme-assets/:hash" => {
            let user = r.account()?;
            let hash = r.param("hash");
            if !valid_hash(hash) {
                return Ok(absent());
            }
            let stored =
                r.db.query_row(
                    "SELECT mime,bytes FROM theme_assets WHERE hash=? LIMIT 1",
                    [hash],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?)),
                )
                .optional()?;
            let (mime, body, cache) = if let Some((mime, body)) = stored {
                (mime, body, IMMUTABLE)
            } else if user.is_admin
                && let Some(item) = registry.previews.asset(user.id, hash)
            {
                (item.mime.clone(), item.data.clone(), "no-store")
            } else {
                return Ok(absent());
            };
            Ok(Output::bytes(&mime, body)
                .header("x-content-type-options", "nosniff")
                .header("content-security-policy", "default-src 'none'")
                .header("cross-origin-resource-policy", "same-origin")
                .header("cache-control", cache))
        }
        _ => design(r, registry),
    }
}
fn design(r: &Request<'_>, registry: &mut Registry) -> Result<Output> {
    r.account()?;
    let (id, hash, version) = (r.param("id"), r.param("hash"), r.param("compiler"));
    if !valid_hash(hash) || !version.bytes().all(|v| v.is_ascii_digit()) {
        return Ok(absent());
    }
    let Ok(version) = version.parse::<i64>() else {
        return Ok(absent());
    };
    let respond = |value| Ok(Output::ok(value).header("cache-control", IMMUTABLE));
    if version == 0 {
        let Some(raw) =
            r.db.query_row(
                "SELECT definition FROM theme_bundles WHERE id=?",
                [id],
                |row| row.get::<_, String>(0),
            )
            .optional()?
        else {
            return Ok(absent());
        };
        let mut item: Value = serde_json::from_str(&raw)?;
        if item["design"]["hash"] != hash {
            return Ok(absent());
        }
        return respond(item["design"].take());
    }
    if crate::theme::compiler::revision() != version {
        return Ok(absent());
    }
    let Some((compiled,stored,source))=r.db.query_row(
        "SELECT compiled,compiler,CASE WHEN compiler<>? THEN source END FROM theme_designs WHERE theme_id=? AND hash=?",
        params![version,id,hash],|row|Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?,row.get::<_,Option<String>>(2)?))
    ).optional()? else{return Ok(absent());};
    let design: Value = serde_json::from_str(&compiled)?;
    let Some(source) = source else {
        return respond(design);
    };
    let updated = serde_json::from_str::<Value>(&source)
        .map_err(anyhow::Error::from)
        .and_then(|value| {
            crate::theme::compiler::compile(registry, &value, hash, &design["notices"])
        })
        .map_err(|_| {
            reject(
                422,
                "This design is incompatible with the current theme compiler.",
            )
        })?;
    if stored < version {
        r.db.execute("UPDATE theme_designs SET compiled=?,compiler=? WHERE theme_id=? AND hash=? AND compiler=?",params![updated.to_string(),version,id,hash,stored])?;
    }
    respond(updated)
}
