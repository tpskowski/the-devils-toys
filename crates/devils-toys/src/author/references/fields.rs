//! Check all profiles that can contribute fields, including module overlays.
//! A field may legitimately be absent from the default character profile.
use super::*;

fn distinct<'a>(mut values: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = HashSet::new();
    values.all(|k| seen.insert(k))
}

pub(super) struct Fields<'a> {
    profiles: Vec<&'a Value>,
    all: Vec<&'a Value>,
}
impl<'a> Fields<'a> {
    pub(super) fn new(d: &'a Value) -> Self {
        let c = &d["composition"];
        let profiles = std::iter::once(&d["characterSheet"])
            .chain(
                list(&c["bases"])
                    .iter()
                    .filter_map(|b| b.get("characterSheet")),
            )
            .collect::<Vec<_>>();
        let mut all = profiles.iter().flat_map(|s| fields(s)).collect::<Vec<_>>();
        for m in list(&c["modules"]) {
            all.extend(fields(&m["characterSheet"]));
        }
        for v in list(&c["mechanicVariants"]) {
            let sheet = &v["characterSheet"];
            all.extend(list(&sheet["fields"]).iter().map(|v| &v["field"]));
            all.extend(fields(sheet));
        }
        Self { profiles, all }
    }
    pub(super) fn has(&self, name: &str, target: &str) -> bool {
        self.all.iter().any(|f| key(f) == name && kind(f) == target)
    }
    pub(super) fn mechanics(&self, d: &Value, modules: &Modules) -> Result<()> {
        let save = &d["dice"]["save"];
        let flag = |name: &str| self.has(name, "checkbox");
        let number = |name: &str| self.has(name, "number");
        let report = |v: &Value| self.has(text(&v["reportField"]), "textarea");
        if let Some(push) = save.get("push") {
            ensure!(
                modules.contains_key(text(&push["module"]))
                    && strings(&push["conditions"]).all(flag)
                    && distinct(strings(&push["conditions"]))
                    && keys(&push["excludedUses"]).all(|k| self
                        .all
                        .iter()
                        .any(|f| key(f) == k && f["roll"]["kind"] == "save")),
                "Pushed checks require a declared room module, condition checkboxes and sheet roll fields."
            );
        }
        for module in list(&d["composition"]["modules"]) {
            let sheet = &module["characterSheet"];
            for (name, costs) in sheet["spendOptions"].as_object().into_iter().flatten() {
                let field = self.all.iter().find(|f| key(f) == name);
                ensure!(
                    field.is_some_and(|f| kind(f) == "number"
                        && distinct(
                            list(&f["spendOptions"])
                                .iter()
                                .chain(list(costs))
                                .map(|cost| text(&cost["label"]))
                        )),
                    "Invalid supplemental spending options for {name}."
                );
            }
            for name in keys(&sheet["entryCategories"]) {
                ensure!(
                    self.all
                        .iter()
                        .any(|f| key(f) == name && f["entryMarking"].is_object()),
                    "Supplemental categories need entry marking for {name}."
                );
            }
        }
        let init = &d["initiative"];
        if init["model"] == "cards" {
            ensure!(
                init["cards"].is_object()
                    && list(&d["npcStatblock"]["fields"])
                        .iter()
                        .any(|f| kind(f) == "number" && f["key"] == init["cards"]["slotsFrom"]),
                "Card initiative requires a deck and a numeric NPC turn-count field."
            );
        }
        for section in self
            .profiles
            .iter()
            .flat_map(|s| list(&s["sections"]))
            .chain(
                list(&d["composition"]["modules"])
                    .iter()
                    .flat_map(|m| list(&m["characterSheet"]["sections"])),
            )
        {
            let section_id = id(section);
            if let Some(a) = section.get("advancement") {
                ensure!(
                    distinct(strings(&a["ratings"]))
                        && number(text(&a["rewardField"]))
                        && report(a),
                    "Invalid advancement declaration in section \"{section_id}\"."
                );
                for k in strings(&a["ratings"]) {
                    ensure!(
                        number(k) && flag(&format!("{k}{}", text(&a["markSuffix"]))),
                        "Unknown advancement rating or mark for \"{k}\"."
                    );
                }
            }
            let Some(r) = section.get("recovery") else {
                continue;
            };
            let pools = list(&r["pools"]);
            for limit in list(&r["limits"]) {
                ensure!(
                    flag(text(&limit["field"]))
                        && list(&limit["allow"])
                            .iter()
                            .all(|key| pools.iter().any(|pool| pool["current"] == *key)),
                    "Recovery limits require a checkbox and declared pools."
                );
            }
            for pool in pools {
                let k = text(&pool["current"]);
                let max = text(&pool["maximum"]);
                ensure!(
                    k != max && number(k) && number(max),
                    "Invalid recovery pool in section \"{section_id}\"."
                );
            }
            for k in strings(&r["clear"]) {
                ensure!(flag(k), "Unknown recovery checkbox \"{k}\".");
            }
            if let Some(partial) = r.get("partial") {
                ensure!(report(partial), "Partial recovery needs a report field.");
                let mut used = HashSet::new();
                for option in list(&partial["options"]) {
                    let k = text(&option["usedField"]);
                    ensure!(
                        flag(k)
                            && used.insert(k)
                            && !list(&r["clear"]).contains(&option["usedField"]),
                        "Each recovery option needs its own usage checkbox."
                    );
                    let mut rolled = HashSet::new();
                    for roll in list(&option["rolls"]) {
                        let choices = list(&roll["bonusDice"]);
                        ensure!(
                            pools.iter().any(|pool| pool["current"] == roll["current"])
                                && rolled.insert(text(&roll["current"]))
                                && choices
                                    .iter()
                                    .enumerate()
                                    .all(|(i, v)| !choices[..i].contains(v)),
                            "Recovery rolls need distinct declared pools and bonus choices."
                        );
                    }
                }
            }
        }
        for f in &self.all {
            let k = key(f);
            if let Some(options) = f.get("spendOptions") {
                ensure!(
                    kind(f) == "number"
                        && distinct(list(options).iter().map(|o| text(&o["label"]))),
                    "Spending options require a number field and distinct labels for \"{k}\"."
                );
            }
            if let Some(entry) = f.get("entryMarking") {
                ensure!(
                    kind(f) == "entries" && number(text(&entry["field"])),
                    "Entry marking needs an entries field and a numeric capacity field for \"{k}\"."
                );
            }
            if let Some(condition) = f["roll"]["unfavorableWhen"]
                .as_str()
                .filter(|s| !s.is_empty())
            {
                ensure!(
                    save.get("poolLabels").is_some() && flag(condition),
                    "Sheet check \"{k}\" requires a declared save pool and checkbox \"{condition}\"."
                );
            }
        }
        Ok(())
    }
    pub(super) fn choices(&self, d: &Value) -> Result<()> {
        for mode in list(&d["composition"]["modes"]) {
            for choice in list(&mode["choices"]) {
                for k in strings(&choice["characterLink"]["sharedFields"]) {
                    let mut types = self
                        .profiles
                        .iter()
                        .map(|s| fields(s).find(|f| key(f) == k).map(kind));
                    let first = types.next().flatten();
                    ensure!(
                        matches!(first, Some("text" | "textarea" | "entries"))
                            && types.all(|t| t == first),
                        "Shared field \"{k}\" must have the same supported kind in every character profile."
                    );
                }
            }
        }
        for f in &self.all {
            let k = key(f);
            let meter = &f["meter"];
            let cylinder = meter["presentation"] == "cylinder";
            let check = meter.get("check").is_some();
            if f["inEncounter"] == true {
                ensure!(
                    kind(f) == "number" && meter["clickable"] == true && !cylinder && !check,
                    "Encounter resources require a clickable number meter without a cylinder or check: \"{k}\"."
                );
            }
            if !meter.is_null() {
                ensure!(
                    kind(f) == "number",
                    "Meters require a number field: \"{k}\"."
                );
                if let Some(cap) = meter["capacityKey"].as_str().filter(|s| !s.is_empty()) {
                    ensure!(
                        !cylinder && !check,
                        "Capacity keys require a non-cylinder meter without a check: \"{k}\"."
                    );
                    ensure!(
                        cap != k && self.has(cap, "number"),
                        "Meter capacity must name another number field: \"{k}\"."
                    );
                }
                ensure!(
                    list(&meter["markers"])
                        .iter()
                        .all(|m| m["at"].as_f64() <= meter["max"].as_f64()),
                    "Meter marker is outside the track: \"{k}\"."
                );
            }
            let default = f.get("defaultValue");
            if let Some(options) = f.get("options") {
                ensure!(kind(f) == "text", "Choices require a text field: \"{k}\".");
                ensure!(
                    distinct(list(options).iter().map(|o| text(&o["value"]))),
                    "Choices repeat a value in \"{k}\"."
                );
                ensure!(
                    default
                        .is_none_or(|v| v == "" || list(options).iter().any(|o| o["value"] == *v)),
                    "Default is not an enabled choice in \"{k}\"."
                );
            }
            if let Some(value) = default {
                let matches = match kind(f) {
                    "entries" | "vices" => false,
                    "number" => value.is_number(),
                    "checkbox" => value.is_boolean(),
                    _ => value.is_string(),
                };
                ensure!(matches, "Default has the wrong type for \"{k}\".");
            }
            ensure!(
                f.get("roll").is_none() || d["dice"].get("save").is_some(),
                "\"{k}\" declares a save but the system has none."
            );
        }
        Ok(())
    }
}
pub(super) fn base(d: &Value) -> Result<()> {
    let sheet = &d["characterSheet"];
    let mut lists = HashSet::new();
    for k in list(&sheet["lists"]).iter().map(key) {
        ensure!(
            lists.insert(k),
            "The sheet declares two lists called \"{k}\"."
        );
    }
    let npc = &d["npcStatblock"];
    let known = |k: &str| list(&npc["fields"]).iter().any(|f| key(f) == k);
    let hp = text(&npc["hitPointsKey"]);
    ensure!(
        known(hp),
        "npcStatblock.hitPointsKey is \"{hp}\", which is not one of its declared fields."
    );
    if let Some(k) = npc["armorKey"].as_str().filter(|s| !s.is_empty()) {
        ensure!(
            known(k),
            "npcStatblock.armorKey is \"{k}\", which is not one of its fields."
        );
    }
    for rule in list(&d["warningRules"]) {
        if kind(rule) == "inventory-load" {
            let list_key = text(&rule["listKey"]);
            ensure!(
                lists.contains(list_key),
                "Unknown inventory load list: {list_key}."
            );
            for k in std::iter::once(text(&rule["capacityField"])).chain(
                list(&rule["groups"])
                    .iter()
                    .flat_map(|g| strings(&g["fields"])),
            ) {
                ensure!(
                    fields(sheet).any(|f| kind(f) == "number" && key(f) == k),
                    "Inventory load requires a numeric field: {k}."
                );
            }
        } else {
            let first = if kind(rule) == "list-occupancy" {
                "listKey"
            } else {
                "key"
            };
            for k in std::iter::once(text(&rule[first])).chain(rule["against"].as_str()) {
                ensure!(
                    lists.contains(k) || fields(sheet).any(|f| key(f) == k),
                    "A warning rule reads \"{k}\", which is not a field or list the sheet declares."
                );
            }
        }
    }
    for m in list(&d["contentModules"]) {
        let source = text(&m["sourceDocumentId"]);
        ensure!(
            list(&d["sourceDocuments"])
                .iter()
                .any(|doc| id(doc) == source),
            "Content module \"{}\" names source document \"{source}\", which the bundle does not have.",
            id(m)
        );
    }
    Ok(())
}
