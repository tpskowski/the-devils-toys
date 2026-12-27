use super::*;
use std::io::Read;

struct Field {
    kind: String,
    options: Option<Vec<Value>>,
}

// A campaign may target any valid room profile. Keep each field's alternatives
// together. The importing room checks the selected books before inserting PCs.
fn declarations(def: &Value) -> HashMap<String, Vec<Field>> {
    let mut result: HashMap<String, Vec<Field>> = HashMap::new();
    let sheets = std::iter::once(&def["characterSheet"]).chain(
        ["bases", "modules", "mechanicVariants"]
            .into_iter()
            .flat_map(|part| list(&def["composition"][part]))
            .map(|item| &item["characterSheet"]),
    );
    for sheet in sheets {
        for field in devils_rules::composition::sheets::fields(sheet)
            .chain(list(&sheet["fields"]).iter().map(|v| &v["field"]))
        {
            result
                .entry(text(&field["key"]).into())
                .or_default()
                .push(Field {
                    kind: text(&field["kind"]).into(),
                    options: field["options"]
                        .as_array()
                        .map(|options| options.iter().map(|o| o["value"].clone()).collect()),
                });
        }
        for slots in list(&sheet["lists"]) {
            result
                .entry(text(&slots["key"]).into())
                .or_default()
                .push(Field {
                    kind: "list".into(),
                    options: None,
                });
        }
    }
    result
}
fn field_error(fields: &[Field], value: &Value) -> Option<String> {
    let mut problems = Vec::new();
    for field in fields {
        let problem = devils_rules::composition::sheets::imported_issue(&field.kind, value)
            .or_else(|| {
                (value != ""
                    && field
                        .options
                        .as_ref()
                        .is_some_and(|options| !options.contains(value)))
                .then_some("must be one of the system's declared options")
            })?;
        if !problems.contains(&problem) {
            problems.push(problem);
        }
    }
    Some(problems.join(" or "))
}

pub(super) struct System {
    character_fields: HashMap<String, Vec<Field>>,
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
        Ok(Self {
            character_fields: declarations(&def),
            def,
            name,
            ids,
        })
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
            "characters" => {
                for (field, value) in v["sheet"].as_object().into_iter().flatten() {
                    // Extra fields may contain optional builder state.
                    if let Some(fields) = self.character_fields.get(field)
                        && let Some(error) = field_error(fields, value)
                    {
                        r.fail(key, format!("sheet.{field} {error}."));
                    }
                }
            }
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
