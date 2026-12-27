//! System item lists with room-specific retirements and additions.
use super::*;
pub(super) fn overlay(g: &Game, d: &Value, state: &Value) -> Result<Value> {
    let mut lists = library::catalogue(g, d, "items.json")?["lists"].take();
    let enabled = api::strings(&state["moduleIds"]);
    let retired = api::rows(
        g.db,
        "SELECT item_id FROM room_retired_items WHERE room_id=?",
        [g.room()],
    )?
    .into_iter()
    .filter_map(|v| v["item_id"].as_str().map(String::from))
    .collect::<std::collections::HashSet<_>>();
    for row in api::rows(
        g.db,
        "SELECT list_key,item_json FROM room_items WHERE room_id=? ORDER BY list_key,id",
        [g.room()],
    )? {
        let Some(item) = row["item_json"]
            .as_str()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
            .filter(Value::is_object)
        else {
            continue;
        };
        let list = &mut lists[row["list_key"].as_str().context("Missing item list key")?];
        if list.is_null() {
            *list = json!([])
        }
        list.as_array_mut().context("Missing item list")?.push(item);
    }
    for items in lists
        .as_object_mut()
        .context("Missing item catalogue")?
        .values_mut()
    {
        items
            .as_array_mut()
            .context("Invalid item list")?
            .retain(|v| {
                !retired.contains(v["id"].as_str().unwrap_or_default())
                    && api::strings(&v["requires"])
                        .iter()
                        .all(|id| enabled.contains(id))
            });
    }
    Ok(lists)
}
