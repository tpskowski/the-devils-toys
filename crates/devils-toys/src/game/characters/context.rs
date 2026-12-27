//! Per-room rule resolution. Admission uses the saved sheet as it was
//! written, display uses the effective sheet (including linked fields).
use super::*;
use devils_rules::composition::{character, sheets};
use std::sync::Arc;

pub(in crate::game) struct World {
    pub def: Arc<Value>,
    pub state: Value,
}
impl World {
    pub fn new(g: &mut Game) -> Result<Self> {
        let def = g.room_definition()?;
        let state = composition::current(g.db, &def, g.room())?;
        Ok(Self { def, state })
    }
    pub fn for_room(db: &Connection, registry: &Registry, room: i64) -> Result<Self> {
        let id: String =
            db.query_row("SELECT system FROM rooms WHERE id=?", [room], |r| r.get(0))?;
        let def = registry.registered(&id)?.definition.clone();
        let state = composition::current(db, &def, room)?;
        Ok(Self { def, state })
    }
    pub fn fresh(&self) -> Result<Value> {
        character::new_context(&self.def, &self.state, None)
    }
    pub fn options(&self) -> Result<Value> {
        if self.state.is_null() {
            return Ok(Value::Null);
        }
        let mut profiles = vec![];
        for profile in list(&self.def["composition"]["bases"]) {
            let context = character::new_context(&self.def, &self.state, profile["id"].as_str())?;
            let resolved = character::resolve_sheet(&self.def, &self.state, &json!({}), &context)?;
            if list(&resolved["missingModules"]).is_empty() {
                profiles.push(json!({"id":profile["id"],"label":profile["label"],"mechanics":profile.get("mechanics").cloned().unwrap_or_else(||json!({}))}))
            }
        }
        let enabled = list(&self.state["moduleIds"]);
        let variants = list(&self.def["composition"]["mechanicVariants"])
            .iter()
            .filter(|v| list(&v["requires"]).iter().all(|k| enabled.contains(k)))
            .map(|v| api::select(v, &["mechanic", "variant"]))
            .collect::<Vec<_>>();
        Ok(json!({"profiles":profiles,"variants":variants}))
    }
    pub fn rules(
        &self,
        row: &Value,
        sheet: &Value,
        link: &Value,
        context: Option<&Value>,
    ) -> Result<Value> {
        let mut selected = if let Some(c) = context {
            c.clone()
        } else if let Some(saved) = row["rule_context_json"].as_str().filter(|s| !s.is_empty()) {
            input::character_context(serde_json::from_str::<Value>(saved)?)?
        } else {
            character::inferred(&self.def, sheet)
        };
        let mut locked = None;
        if linked_avatar(row, link)
            && !selected.is_null()
            && let Some(mode) = list(&self.def["composition"]["modes"])
                .iter()
                .find(|v| v["id"] == link["mode_id"] && v["moduleId"] == link["module_id"])
        {
            locked = list(&mode["choices"])
                .iter()
                .find(|v| v["id"] == link["mode_value"])
                .and_then(|v| v["characterLink"].get("characterResolutions"));
            selected["modules"]
                .as_array_mut()
                .context("Missing selected modules")?
                .push(mode["moduleId"].clone());
            if let Some(values) = locked {
                assign(&mut selected["resolutions"], values)?
            }
        }
        let mut result = character::resolve_sheet(&self.def, &self.state, sheet, &selected)?;
        if let Some(v) = locked {
            result["lockedResolutions"] = v.clone()
        }
        Ok(result)
    }
    pub fn admission(&self, row: &Value, link: &Value) -> Option<String> {
        let sheet = match serde_json::from_str(row["sheet_json"].as_str().unwrap_or("{}")) {
            Ok(sheet) => sheet,
            Err(e) => return Some(e.to_string()),
        };
        let rules = match self.rules(row, &sheet, link, None) {
            Ok(r) => r,
            Err(e) => return Some(e.to_string()),
        };
        if linked_avatar(row, link)
            && (!list(&self.state["moduleIds"]).contains(&link["module_id"])
                || self.state["configuration"]["modes"]
                    [link["mode_id"].as_str().unwrap_or_default()]
                    != link["mode_value"])
        {
            return Some(
                "Enable this avatar’s linked-character play mode before admitting it.".to_owned(),
            );
        }
        let absent = api::strings(&rules["missingModules"]);
        if absent.is_empty() {
            return None;
        }
        let modules = list(&self.def["composition"]["modules"]);
        let labels = absent
            .iter()
            .map(|k| {
                modules
                    .iter()
                    .find(|m| m["id"] == *k)
                    .and_then(|m| m["label"].as_str())
                    .unwrap_or(k)
            })
            .collect::<Vec<_>>();
        Some(format!(
            "Enable the required rules before admitting this character: {}.",
            labels.join(", ")
        ))
    }
    pub fn sheet(&self, g: &Game, row: &Value, link: &Value) -> Result<Value> {
        let mut sheet = group::sheet(row);
        if let Some(shared) = link["shared_json"]
            .as_str()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
        {
            assign(&mut sheet, &shared)?;
        }
        let rules = &self.def["dccAdvancement"];
        if rules.is_object() {
            let need_stock = rules["inventory"].is_object()
                && if let Some(v) = sheet.get("dccInventory") {
                    !devils_rules::dcc::inventory::valid(v)
                } else {
                    sheet["armor"].is_string() && sheet["armor"] != ""
                };
            let stock = if need_stock {
                items::stock(g, &self.def)?
            } else {
                Value::Null
            };
            devils_rules::dcc::inventory::upgrade(&mut sheet, rules, &stock)?;
        }
        Ok(sheet)
    }
    pub fn initial(&self, requested: &Value, context: &Value) -> Result<(Value, Value)> {
        if !context.is_null() && self.state.is_null() {
            return Err(bad("This system does not offer character rule contexts."));
        }
        let context = if context.is_null() {
            self.fresh().map_err(invalid)?
        } else {
            context.clone()
        };
        let result = character::resolve_sheet(&self.def, &self.state, requested, &context)
            .map_err(invalid)?;
        if !list(&result["missingModules"]).is_empty() {
            return Ok((Value::Null, result));
        }
        let definition = &result["sheetDefinition"];
        let mut sheet = sheets::defaults(definition);
        assign(&mut sheet, requested)?;
        devils_rules::dcc::inventory::initialize(&mut sheet, &self.def["dccAdvancement"])
            .map_err(invalid)?;
        sheets::choices(definition, &sheet).map_err(invalid)?;
        Ok((sheet, result))
    }
    pub fn core_creation(&self) -> Option<&Value> {
        let state = &self.state;
        if state.is_object()
            && (state["base"]["id"] != "core"
                || state["mechanics"]["recovery-resource"] != "adrenaline"
                || state["mechanics"]["end-of-hero"] != "death-roulette")
        {
            return None;
        }
        self.def.get("coreHeroCreation")
    }
}
fn linked_avatar(row: &Value, link: &Value) -> bool {
    link["avatar_character_id"].is_number() && link["avatar_character_id"] == row["id"]
}
