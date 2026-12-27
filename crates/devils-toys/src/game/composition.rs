use super::*;
use std::collections::HashSet;
/// Resolve the transitive module closure on already validated book data.
/// Catalogues for other systems use their default base, never this room's.
pub(super) fn modules(
    db: &Connection,
    definition: &Value,
    room: Option<i64>,
) -> Result<HashSet<String>> {
    let composition = &definition["composition"];
    if !composition.is_object() {
        return Ok(HashSet::new());
    }
    let mut config = Value::Null;
    if let Some(id) = room
        && let Some(text) = db
            .query_row(
                "SELECT configuration_json FROM room_system_configuration WHERE room_id=?",
                [id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
    {
        config = serde_json::from_str(&text)?;
    }
    let selected = config.get("base").unwrap_or(&composition["defaultBase"]);
    let base = composition["bases"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|v| v["id"] == *selected)
        .context("Missing base profile")?;
    let mut pending = api::strings(&base["modules"]);
    pending.extend(api::strings(&config["modules"]));
    let mut active = HashSet::new();
    let modules = composition["modules"]
        .as_array()
        .context("Missing modules")?;
    while let Some(id) = pending.pop() {
        if !active.insert(id.clone()) {
            continue;
        }
        let item = modules
            .iter()
            .find(|v| v["id"] == id)
            .context("Unknown module")?;
        pending.extend(api::strings(&item["requires"]));
    }
    Ok(active)
}
