//! Visibility applies to the active profile as well as the asset kind.
use super::*;
use percent_encoding::utf8_percent_encode;
pub(super) fn definition(g: &mut Game, room: i64) -> Result<Value> {
    let system: String =
        g.db.query_row("SELECT system FROM rooms WHERE id=?", [room], |r| r.get(0))?;
    let Some(def) = g.registry.systems(&g.r)?.iter().find(|s| s.id == system) else {
        return Ok(Value::Null);
    };
    if def.definition.get("composition").is_some() {
        g.invoke("composedGroup", &json!(room))
    } else {
        Ok(def.definition["groupPage"].clone())
    }
}
pub(super) fn sheet(row: &Value) -> Value {
    row["sheet_json"]
        .as_str()
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}
pub(super) fn available(def: &Value, kind: &str, row: &Value) -> bool {
    if kind == "hirelings" {
        return !def["hirelings"].is_null();
    }
    let values = sheet(row);
    let profile = values.get("$profile");
    let Some(assets) = def["groupAssets"].as_array().filter(|a| !a.is_empty()) else {
        return row["kind"] == "starship" && !def["starshipSheet"].is_null() && profile.is_none();
    };
    let Some(asset) = assets.iter().find(|a| a["kind"] == row["kind"]) else {
        return false;
    };
    if let Some(profiles) = asset["profiles"].as_array().filter(|p| !p.is_empty()) {
        let id = profile
            .filter(|p| !p.is_null())
            .unwrap_or(&asset["defaultProfile"]);
        profiles.iter().any(|p| &p["id"] == id)
    } else {
        profile.is_none()
    }
}
pub(super) fn row(g: &Game, table: &str, id: i64) -> Result<Option<Value>> {
    Ok(api::rows(
        g.db,
        &format!("SELECT * FROM {table} WHERE room_id=? AND id=?"),
        [g.room(), id],
    )?
    .pop())
}
pub(super) fn public(kind: &str, row: &Value) -> Value {
    let room = &row["room_id"];
    let id = &row["id"];
    let url = row["portrait_stored_name"].as_str().map(|key| {
        format!(
            "/api/rooms/{room}/group/{kind}/{id}/image?v={}",
            utf8_percent_encode(key, media::serve::ENCODE)
        )
    });
    let mut output = json!({"id":id,"name":row["name"],"sheet":sheet(row),"sortOrder":row["sort_order"],"imageUrl":url,
        "revision":row["revision"],"updatedAt":row["updated_at"]});
    if kind == "assets" {
        output["kind"] = row["kind"].clone();
    }
    output
}
