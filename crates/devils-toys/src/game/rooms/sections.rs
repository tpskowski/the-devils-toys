//! Hide sections unsupported by the system. A feature the GM can turn on
//! remains in Room Config, labelled with the setting that controls it.
use super::*;
use devils_rules::composition as books;

pub(super) fn read(db: &Connection, id: i64, d: &Value, r: &Value) -> Result<Vec<Value>> {
    let composition = &d["composition"];
    let page = &d["groupPage"];
    let mut out = vec![];
    let world = composition::current(db, d, id)?;
    if composition.is_object()
        && composition["offerSupplements"]
            .as_bool()
            .unwrap_or(d["id"] == "outgunned")
        && !books::supplements(composition, &world["configuration"])?.is_empty()
    {
        out.push(json!({"id":"books","label":"Rules supplements","enabled":true,"hint":format!("Optional content for {}",d["name"].as_str().unwrap_or_default())}));
    }
    for (id, label, hint) in [
        ("library", "Library", "Maps, scenes, and references"),
        ("npcs", "NPCs", "The room's cast and the bestiary"),
        (
            "items",
            "Items & weapons",
            "This room's additions to the catalogue",
        ),
    ] {
        out.push(json!({"id":id,"label":label,"hint":hint,"enabled":true}))
    }
    for (id, label, hint, key) in [
        (
            "calendar",
            "Calendar",
            "Months, days, and recurring events",
            "calendarEnabled",
        ),
        (
            "playlists",
            "Playlists",
            "The room's music, and the orders it plays in",
            "musicEnabled",
        ),
        (
            "wiki",
            "Wiki",
            "Private and shared table notes",
            "wikiEnabled",
        ),
    ] {
        out.push(json!({"id":id,"label":label,"hint":hint,"enabled":r[key],"enabledBy":key}))
    }
    if r["archived"] == true
        && world["configuration"]["modules"]
            .as_array()
            .is_some_and(|m| !m.is_empty())
    {
        out.push(json!({"id":"module-cleanup","label":"Module cleanup","hint":"Remove saved modules and their associated room content","enabled":true}))
    }
    if let Some(label) = page["hirelings"]["label"].as_str() {
        out.push(json!({"id":"hirelings","label":label,"hint":format!("The party's {}",label.to_lowercase()),"enabled":true}))
    }
    let assets = books::group::assets(page);
    if !assets.is_empty() {
        let label = if assets.len() == 1 {
            assets[0]["label"].as_str().unwrap_or_default()
        } else {
            "Group assets"
        };
        let types = assets
            .iter()
            .filter_map(|a| a["singularLabel"].as_str())
            .map(str::to_lowercase)
            .collect::<Vec<_>>()
            .join(" and ");
        out.push(json!({"id":"assets","label":label,"hint":format!("The party's shared {types}"),"enabled":true}))
    }
    out.push(json!({"id":"campaign","label":"Import","hint":"Import a full campaign or selected parts, or export this room","enabled":true}));
    Ok(out)
}
