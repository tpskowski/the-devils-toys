//! Visibility applies to the active profile as well as the asset kind.
use super::*;
use percent_encoding::utf8_percent_encode;
pub(super) fn definition(g: &mut Game, room: i64) -> Result<Value> {
    let system: String =
        g.db.query_row("SELECT system FROM rooms WHERE id=?", [room], |r| r.get(0))?;
    let Some(def) = g.registry.systems(&g.r)?.iter().find(|s| s.id == system) else {
        return Ok(Value::Null);
    };
    let world = composition::current(g.r.db, &def.definition, room)?;
    devils_rules::composition::group::page(&def.definition, &world)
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
    if let Some(asset) = list(&def["groupAssets"])
        .iter()
        .find(|a| a["kind"] == row["kind"])
    {
        return assets::profile(asset, &values).is_ok();
    }
    list(&def["groupAssets"]).is_empty()
        && row["kind"] == "starship"
        && !def["starshipSheet"].is_null()
        && profile.is_none()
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
    if kind == "obligations" {
        return json!({"id":row["id"],"name":row["name"],"owedTo":row["owed_to"],"amount":row["amount"],"details":row["details"],"sortOrder":row["sort_order"],"revision":row["revision"],"updatedAt":row["updated_at"]});
    }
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

mod assets;
pub(super) use assets::{initial as initial_asset, profile as asset_profile};
mod change;
mod hireling;
use devils_rules::composition::group as pages;
use std::collections::HashSet;
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
pub(super) fn supports(path: &str) -> bool {
    path == "/api/rooms/:roomId/group"
        || path
            .strip_prefix("/api/rooms/:roomId/group/")
            .is_some_and(|tail| {
                matches!(
                    tail.split('/').next(),
                    Some("hirelings" | "assets" | "order" | "obligations")
                )
            })
}
pub(super) fn core(def: &Value, state: &Value) -> bool {
    def["coreHeroCreation"].is_object() && (state.is_null() || state["base"]["id"] == "core")
}
pub(super) struct Page {
    pub(super) gm: bool,
    pub(super) core: bool,
    pub(super) plan: bool,
    pub(super) heat: bool,
    hidden: HashSet<String>,
    def: std::sync::Arc<Value>,
    state: Value,
    page: Value,
}
impl Page {
    pub(super) fn for_reader(g: &mut Game, invalid: fn() -> anyhow::Error) -> Result<Self> {
        let gm = g.access(g.room())?.ok_or_else(invalid)? == "gm";
        let def = g.room_definition().map_err(|_| invalid())?;
        let state = composition::current(g.db, &def, g.room())?;
        let mut page = pages::page(&def, &state)?;
        if !page.is_object() {
            return Err(invalid());
        }
        let core = core(&def, &state);
        let heat = core && g.feature(g.room(), devils_contracts::SystemRuleFeature::MissionHeat)?;
        let plan = core && g.feature(g.room(), devils_contracts::SystemRuleFeature::PlanB)?;
        let mut hidden = HashSet::new();
        if core && !heat {
            hidden.insert("heat".to_owned());
        }
        if core && !plan {
            for option in ["backup", "bullet", "bluff"] {
                hidden.extend([option.to_owned(), format!("planB.{option}")]);
            }
            for s in list(&page["sections"])
                .iter()
                .filter(|v| v["id"] == "plan-b")
            {
                hidden.extend(
                    list(&s["fields"])
                        .iter()
                        .map(|v| text(&v["key"]).to_owned()),
                );
            }
        }
        if let Some(sections) = page["sections"].as_array_mut() {
            sections.retain(|s| {
                (gm || s["visibility"] != "gm") && (!core || plan || s["id"] != "plan-b")
            });
            for s in sections {
                if let Some(fields) = s["fields"].as_array_mut() {
                    fields.retain(|v| !hidden.contains(text(&v["key"])))
                }
            }
        }
        let assets = pages::assets(&page);
        page["groupAssets"] = Value::Array(assets);
        Ok(Self {
            gm,
            core,
            plan,
            heat,
            hidden,
            def,
            state,
            page,
        })
    }
    fn visible(&self, mut v: Value) -> Value {
        if let Some(map) = v.as_object_mut() {
            map.retain(|k, _| (self.gm || !k.starts_with("$director.")) && !self.hidden.contains(k))
        }
        v
    }
    fn read(mut self, g: &Game) -> Result<Output> {
        assets::parts(g, &mut self)?;
        let (state, revision, stamp) = stored(g.db, g.room())?;
        let mut out = json!({
            "definition":self.page,"coreRecovery":self.gm&&self.core,"coreTimeOut":self.core,"coreChase":self.core,
            "itemCatalogue":items::overlay(g,&self.def,&self.state)?,
            "updatedAt":stamp,"revision":revision
        });
        if self.heat {
            out["coreHeat"] = devils_rules::core::heat::status(&state, true)
        }
        if self.plan {
            let world = characters::World {
                def: self.def.clone(),
                state: self.state.clone(),
            };
            out["corePlanB"] = core::plan::view(g, &world, self.gm, &state)?;
        }
        out["state"] = self.visible(state);
        for key in ["hirelings", "assets", "obligations"] {
            let mut rows = vec![];
            if key == "assets" || self.page[key].is_object() {
                for row in api::rows(
                    g.db,
                    &format!("SELECT * FROM group_{key} WHERE room_id=? ORDER BY sort_order,id"),
                    [g.room()],
                )? {
                    if key != "assets" || available(&self.page, key, &row) {
                        rows.push(public(key, &row))
                    }
                }
            }
            out[key] = Value::Array(rows);
        }
        Ok(Output::ok(out))
    }
}
pub(super) fn stored(db: &Connection, room: i64) -> Result<(Value, i64, Value)> {
    let row = api::rows(
        db,
        "SELECT group_json AS sheet_json,group_revision,updated_at FROM room_state WHERE room_id=?",
        [room],
    )?
    .pop()
    .unwrap_or_default();
    Ok((
        sheet(&row),
        row["group_revision"].as_i64().unwrap_or(0),
        row["updated_at"].clone(),
    ))
}
pub(super) fn store(db: &Connection, room: i64, state: &Value) -> Result<(i64, String)> {
    Ok(db.query_row(
        "INSERT INTO room_state(room_id,group_json,group_revision,updated_at)
    VALUES(?,?,1,CURRENT_TIMESTAMP)
    ON CONFLICT(room_id) DO UPDATE SET group_json=excluded.group_json,
    group_revision=room_state.group_revision+1,updated_at=CURRENT_TIMESTAMP
    RETURNING group_revision,updated_at",
        params![room, state.to_string()],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?)
}
pub(super) fn handle(g: &mut Game) -> Result<Output> {
    if g.resource().ends_with("/hirelings/roll") {
        let unavailable = || missing("Hireling creation is not available.");
        let page = Page::for_reader(g, unavailable)?;
        let definition = &page.page["hirelings"];
        if !definition["creationRoll"].is_object() {
            return Err(unavailable());
        }
        let system = g.registry.registered(text(&page.def["id"]))?;
        let sheet =
            hireling::generate(system, definition).map_err(|e| reject(500, e.to_string()))?;
        return Ok(Output::ok(json!({"hireling":sheet})));
    }
    let page = Page::for_reader(g, || missing("Group page not found."))?;
    if g.method() == "GET" {
        return page.read(g);
    }
    if !page.gm {
        return Err(reject(403, "The group page is maintained by the room GM."));
    }
    let out = crate::uploads::edit(&g.r, |files| change::execute(g, &page, files))?;
    if g.method() == "DELETE" && g.resource().contains("/hirelings/") {
        g.send("room", g.room(), json!(ServerEvent::EncountersUpdated))
    }
    g.send("room", g.room(), json!(ServerEvent::GroupUpdated));
    Ok(out)
}
