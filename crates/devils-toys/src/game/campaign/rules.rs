use super::*;
use anyhow::ensure;
use devils_rules::composition::{self as books, group as pages};

pub struct Plan {
    pub state: Value,
    pub page: Value,
    pub additions: Vec<String>,
    pub changed: bool,
}
impl Plan {
    pub fn current(world: &World) -> Result<Self> {
        Ok(Self {
            state: world.state.clone(),
            page: pages::page(&world.def, &world.state)?,
            additions: vec![],
            changed: false,
        })
    }
    pub fn write(&self, g: &Game) -> Result<()> {
        if self.changed {
            g.db.execute("INSERT INTO room_system_configuration(room_id,configuration_json,revision) VALUES(?,?,1)
 ON CONFLICT(room_id) DO UPDATE SET configuration_json=excluded.configuration_json,revision=room_system_configuration.revision+1",
 params![g.room(),wire::compact(&self.state["configuration"])])?;
        }
        Ok(())
    }
}

impl Campaign {
    fn validate_assets(&self, page: &Value) -> Result<()> {
        let definitions = pages::assets(page);
        for item in &self.assets {
            if let Some(d) = definitions.iter().find(|d| d["kind"] == item["kind"]) {
                ensure!(
                    group::asset_profile(d, &item["sheet"]).is_ok(),
                    "{}: Choose an enabled rules profile for this asset.",
                    text(&item["path"])
                );
            }
        }
        Ok(())
    }
    pub fn incoming(&self, def: &Value) -> Result<Value> {
        let input = &self.room["systemConfiguration"];
        let d = &def["composition"];
        if input.is_object() {
            ensure!(
                self.system() == def["id"],
                "The campaign's book configuration belongs to a different game system."
            );
            ensure!(
                d.is_object(),
                "This installed system does not support the campaign's book configuration."
            );
        }
        let state = if d.is_object() {
            books::resolve(d, input, &Value::Null, false)?
        } else {
            Value::Null
        };
        self.validate_assets(&pages::page(def, &state)?)?;
        Ok(state["configuration"].clone())
    }
    pub fn plan(&self, world: &World) -> Result<Plan> {
        if self.room["systemConfiguration"].is_null() {
            let plan = Plan::current(world)?;
            self.validate_assets(&plan.page)?;
            return Ok(plan);
        }
        let incoming = self.incoming(&world.def)?;
        let state = books::merge(
            &world.def["composition"],
            &world.state["configuration"],
            &incoming,
        )?;
        let page = pages::page(&world.def, &state)?;
        self.validate_assets(&page)?;
        let changed = state["cacheKey"] != world.state["cacheKey"];
        let additions = list(&state["modules"])
            .iter()
            .filter(|m| {
                !list(&world.state["moduleIds"]).contains(&m["id"])
                    && !matches!(text(&m["kind"]), "mechanic" | "base")
            })
            .map(|m| text(&m["label"]).to_owned())
            .collect();
        Ok(Plan {
            state,
            page,
            changed,
            additions,
        })
    }
    pub fn rules_summary(&self, world: &World) -> Value {
        let input = &self.room["systemConfiguration"];
        let composition = &world.def["composition"];
        let label = |kind: &str, id: &Value| {
            list(&composition[kind])
                .iter()
                .find(|m| m["id"] == *id)
                .map(|m| m["label"].clone())
                .unwrap_or_else(|| id.clone())
        };
        let modules = list(&input["modules"])
            .iter()
            .map(|v| label("modules", v))
            .collect::<Vec<_>>();
        let state = books::resolve(composition, input, &Value::Null, false).ok();
        let mode = state
            .as_ref()
            .map(|s| &s["configuration"]["modes"])
            .unwrap_or(&input["modes"]);
        json!({"base":label("bases",&input["base"]),"books":modules,"resolutions":input["resolutions"],"modes":if mode.is_object(){mode.clone()}else{json!({})}})
    }
}
