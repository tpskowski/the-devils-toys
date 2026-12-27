use super::*;
use std::io::Read;

pub(super) struct System {
    def: Value,
    name: String,
    ids: HashSet<String>,
}
impl System {
    pub(super) fn read(root: &Path) -> Result<Self> {
        let read = |name: &str| -> Result<Value> {
            let file = root.join(name);
            let info = file
                .symlink_metadata()
                .with_context(|| format!("Missing system {name}"))?;
            ensure!(
                info.is_file() && info.len() <= 64 * 1024 * 1024,
                "Expected a regular system {name} under 64 MiB."
            );
            let mut bytes = Vec::new();
            fs::File::open(file)?
                .take(info.len() + 1)
                .read_to_end(&mut bytes)?;
            ensure!(
                bytes.len() as u64 == info.len(),
                "System {name} changed during validation."
            );
            let v: Value = serde_json::from_slice(&bytes)
                .with_context(|| format!("Unreadable system {name}"))?;
            ensure!(v.is_object(), "Expected a system object in {name}.");
            Ok(v)
        };
        let marker = read("devilsystem.json")?;
        let def = read("system.json")?;
        let items = read("items.json")?;
        ensure!(
            marker["app"] == "devils-toys-system",
            "Expected devils-toys-system in devilsystem.json."
        );
        let id = text(&def["id"]);
        ensure!(
            !id.is_empty() && marker["systemId"] == id,
            "system.json and devilsystem.json must name the same system."
        );
        let ids = items["lists"]
            .as_object()
            .into_iter()
            .flat_map(|m| m.values())
            .flat_map(list)
            .filter_map(|i| i["id"].as_str().map(str::to_owned))
            .collect();
        let name = def["name"].as_str().unwrap_or(id).to_owned();
        Ok(Self { def, name, ids })
    }
    pub(super) fn validate(&self, r: &mut Report, key: &str, part: &str, v: &Value) {
        let system = &self.def;
        let name = &self.name;
        let page = &system["groupPage"];
        match part {
            "manifest" if v["system"] != "*" && v["system"] != system["id"] => r.fail(
                key,
                format!(
                    "This manifest names {}, but --system points at {name} ({}).",
                    v["system"], system["id"]
                ),
            ),
            "npcs" => {
                for (field, value) in v["statblock"].as_object().into_iter().flatten() {
                    let Some(info) = list(&system["npcStatblock"]["fields"])
                        .iter()
                        .find(|f| f["key"] == field.as_str())
                    else {
                        r.fail(
                            key,
                            format!(
                                "An unknown {name} statblock field {field:?} would be dropped."
                            ),
                        );
                        continue;
                    };
                    let label = info["label"].as_str().unwrap_or(field);
                    if info["kind"] == "number" && !value.is_number() {
                        r.fail(key, format!("{label} must be a number for {name}."))
                    }
                    if info["kind"] == "text" && !value.is_string() {
                        r.fail(key, format!("{label} must be text for {name}."))
                    }
                }
            }
            "items" => {
                for item in list(&v["added"]) {
                    if !list(&system["characterSheet"]["lists"])
                        .iter()
                        .any(|l| l["key"] == item["listKey"])
                    {
                        r.fail(
                            key,
                            format!("{} is not a {name} character list.", item["listKey"]),
                        );
                    }
                }
                for id in list(&v["retired"]).iter().map(text) {
                    if !self.ids.contains(id) {
                        r.fail(key, format!("{id:?} is not in {name}'s item catalogue."))
                    }
                }
            }
            "encounters" => {
                let init = &system["initiative"];
                if v["individualInitiative"] == true && init["allowIndividualVariant"] != true {
                    r.fail(key, format!("{name} does not allow individual initiative."));
                }
                for row in list(&v["sides"]).iter().chain(list(&v["combatants"])) {
                    if let Some(side) = row["side"].as_str()
                        && !list(&init["sides"]).iter().any(|s| s["id"] == side)
                    {
                        r.fail(key, format!("{name} does not declare side {side:?}."));
                    }
                }
            }
            "hirelings" if !page["hirelings"].is_object() => {
                r.fail(key, format!("{name} has no hireling sheet."))
            }
            "assets" => {
                let assets = list(&page["groupAssets"]);
                let kind = &v["kind"];
                let valid = if assets.is_empty() {
                    *kind == "starship" && page["starshipSheet"].is_object()
                } else {
                    assets.iter().any(|v| v["kind"] == *kind)
                };
                if !valid {
                    r.fail(key, format!("{name} has no shared asset kind {kind}."))
                }
            }
            _ => {}
        }
    }
}
