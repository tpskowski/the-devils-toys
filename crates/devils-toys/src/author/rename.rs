//! Only references owned by the copied system move. Identical words inside
//! rules, labels, foreign capabilities, sound IDs and local field keys stay put.
use super::content::Content;
use anyhow::{Context, Result, ensure};
use devils_archives::wire;
use serde_json::Value;

struct Names<'a> {
    old: &'a str,
    new: &'a str,
}

fn entries<'a>(v: &'a mut Value, name: &str) -> impl Iterator<Item = &'a mut Value> {
    v.get_mut(name)
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
}

impl Names<'_> {
    fn rewrite(&self, s: &mut String, delimiter: char, allow_bare: bool) {
        if let Some(tail) = s.strip_prefix(self.old)
            && ((allow_bare && tail.is_empty()) || tail.starts_with(delimiter))
        {
            s.replace_range(..self.old.len(), self.new);
        }
    }
    fn reference(&self, v: &mut Value) {
        if let Value::String(s) = v {
            self.rewrite(s, '/', true);
        }
    }
    fn refs(&self, v: &mut Value, names: &[&str]) {
        for &name in names {
            if let Some(target) = v.get_mut(name) {
                if let Some(list) = target.as_array_mut() {
                    list.iter_mut().for_each(|entry| self.reference(entry));
                } else {
                    self.reference(target);
                }
            }
        }
    }
    fn choices(&self, v: &mut Value, key: &str) {
        if let Some(map) = v.get_mut(key).and_then(Value::as_object_mut) {
            for (mut key, mut value) in std::mem::take(map) {
                self.rewrite(&mut key, '/', true);
                self.reference(&mut value);
                map.insert(key, value);
            }
        }
    }
    fn options(&self, field: &mut Value) {
        for option in entries(field, "options") {
            self.refs(option, &["value"]);
        }
    }
    fn field(&self, field: &mut Value) {
        self.options(field);
        if let Some(v) = field.get_mut("defaultValue") {
            self.reference(v);
        }
    }
    fn sheet(&self, sheet: &mut Value) {
        for section in entries(sheet, "sections") {
            for field in entries(section, "fields") {
                self.field(field);
            }
        }
    }
    fn sheets(&self, parent: &mut Value) {
        if let Some(sheet) = parent.get_mut("characterSheet") {
            self.sheet(sheet);
        }
        let Some(group) = parent.get_mut("groupPage") else {
            return;
        };
        self.sheet(group);
        if let Some(sheet) = group.pointer_mut("/hirelings/sheet") {
            self.sheet(sheet);
        }
        if let Some(sheet) = group.get_mut("starshipSheet") {
            self.sheet(sheet);
        }
        for asset in entries(group, "groupAssets") {
            self.sheet(&mut asset["sheet"]);
            self.refs(asset, &["defaultProfile"]);
            self.choices(asset, "defaultProfilesByBase");
            for profile in entries(asset, "profiles") {
                self.refs(profile, &["id", "requires"]);
                self.sheet(&mut profile["sheet"]);
            }
        }
    }
    fn composition(&self, c: &mut Value) {
        self.refs(c, &["defaultBase"]);
        for base in entries(c, "bases") {
            self.refs(base, &["id", "modules", "characterRequires"]);
            self.choices(base, "mechanics");
            self.sheets(base);
        }
        for module in entries(c, "modules") {
            self.refs(
                module,
                &["id", "requires", "contentModules", "conflictsWith"],
            );
            self.sheets(module);
            for field in entries(module, "groupFieldOptions") {
                self.options(field);
                self.refs(field, &["removeValues"]);
            }
            for mechanic in entries(module, "mechanics") {
                self.refs(mechanic, &["id", "variant"]);
            }
            for option in entries(module, "characterOptions") {
                self.refs(option, &["id", "requires"]);
            }
        }
        for variant in entries(c, "mechanicVariants") {
            self.refs(variant, &["mechanic", "variant", "requires"]);
            self.sheets(variant);
            for key in ["characterSheet", "groupPageChanges"] {
                if let Some(changes) = variant.get_mut(key) {
                    if key == "groupPageChanges" {
                        self.sheet(changes);
                    }
                    for change in entries(changes, "fields") {
                        self.field(&mut change["field"]);
                    }
                }
            }
        }
        for mode in entries(c, "modes") {
            self.refs(mode, &["id", "moduleId", "default"]);
            for choice in entries(mode, "choices") {
                self.refs(choice, &["id"]);
                self.choices(choice, "characterResolutions");
                if let Some(link) = choice.get_mut("characterLink") {
                    self.choices(link, "characterResolutions");
                }
            }
        }
    }
    fn definition(&self, system: &mut Value) {
        self.refs(system, &["id"]);
        self.sheets(system);
        for source in entries(system, "sourceDocuments") {
            self.refs(source, &["tablesRequires"]);
        }
        for module in entries(system, "contentModules") {
            self.refs(module, &["id", "provides", "requires", "conflictsWith"]);
            if let Some(Value::String(s)) = module.get_mut("storageNamespace") {
                self.rewrite(s, '.', true);
            }
        }
        if let Some(c) = system.get_mut("composition") {
            self.composition(c);
        }
        for catalogue in entries(system, "entryCatalogues") {
            for option in entries(catalogue, "options") {
                self.refs(option, &["id", "requires", "providers"]);
            }
        }
        if let Some(creation) = system.get_mut("coreHeroCreation") {
            self.refs(creation, &["youngFeat"]);
            for key in ["roles", "tropes"] {
                for choice in entries(creation, key) {
                    self.refs(choice, &["id", "feats"]);
                }
            }
            for feat in entries(creation, "feats") {
                self.refs(feat, &["catalogueId"]);
            }
        }
        for npc in entries(&mut system["npcCatalog"], "entries") {
            self.refs(npc, &["id", "requires"]);
        }
    }
    fn items(&self, items: &mut Value) -> Result<()> {
        items["system"] = self.new.into();
        for list in items["lists"]
            .as_object_mut()
            .context("Missing lists")?
            .values_mut()
        {
            for item in list.as_array_mut().context("Invalid list")? {
                if let Some(Value::String(s)) = item.get_mut("id") {
                    self.rewrite(s, '/', false);
                }
                self.refs(item, &["requires"]);
            }
        }
        for retired in entries(items, "retired") {
            if let Value::String(s) = retired {
                self.rewrite(s, '/', false);
            }
        }
        Ok(())
    }
    fn tables(&self, text: &mut String) -> Result<()> {
        let mut doc: Value = serde_json::from_str(text)?;
        for table in doc["tables"].as_array_mut().context("Missing tables")? {
            self.refs(table, &["id", "requires"]);
            for row in table["rows"].as_array_mut().context("Missing rows")? {
                self.refs(row, &["nextTableId"]);
            }
        }
        *text = wire::pretty(&doc);
        Ok(())
    }
}

impl Content {
    pub fn rename(mut self, id: &str, name: Option<&str>) -> Result<Self> {
        ensure!(
            crate::systems::valid_id(id),
            "\"{id}\" is not a usable system id."
        );
        let previous = self.id()?.to_owned();
        if id != previous {
            let names = Names {
                old: &previous,
                new: id,
            };
            names.definition(&mut self.system);
            if let Some(name) = name.filter(|s| !s.is_empty()) {
                self.system["name"] = name.into();
            }
            names.items(&mut self.items)?;
            self.traits["system"] = id.into();
            for text in self.tables.values_mut() {
                names.tables(text)?;
            }
        }
        self.validate()?;
        Ok(self)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const FORK: Names<'static> = Names {
        old: "play",
        new: "play-v2",
    };
    #[test]
    fn namespace_delimiters_and_item_id_exceptions() {
        let mut d = json!({"id":"play","name":"play","npcCatalog":{},"contentModules":[
            {"id":"play/base","storageNamespace":"play.core","provides":["play/core@1","game/core","playful/core","play.core","play"]},
            {"id":"game/other","storageNamespace":"play/other"}]});
        FORK.definition(&mut d);
        assert_eq!(
            d,
            json!({"id":"play-v2","name":"play","npcCatalog":{},"contentModules":[
            {"id":"play-v2/base","storageNamespace":"play-v2.core","provides":["play-v2/core@1","game/core","playful/core","play.core","play-v2"]},
            {"id":"game/other","storageNamespace":"play/other"}]})
        );
        let mut items = json!({"system":"play","lists":{"play":[{"id":"play","requires":["play"]},{"id":"play/x"}]},"retired":["play/d","play","play-more/x"]});
        FORK.items(&mut items).unwrap();
        assert_eq!(
            items,
            json!({"system":"play-v2","lists":{"play":[{"id":"play","requires":["play-v2"]},{"id":"play-v2/x"}]},"retired":["play-v2/d","play","play-more/x"]})
        );
    }
    #[test]
    fn choices_links_and_literate_table_cells() {
        let mut choice =
            json!({"characterResolutions":{"play/x":"play/y","z":"play","play-other":"game/z"}});
        FORK.choices(&mut choice, "characterResolutions");
        assert_eq!(
            choice,
            json!({"characterResolutions":{"play-v2/x":"play-v2/y","z":"play-v2","play-other":"game/z"}})
        );
        let mut table = r#"{"tables":[{"id":"play/list","rows":[{"nextTableId":"play/sub","cells":["play/sub"]}]}]}"#.to_string();
        FORK.tables(&mut table).unwrap();
        assert_eq!(
            table,
            wire::pretty(
                &json!({"tables":[{"id":"play-v2/list","rows":[{"nextTableId":"play-v2/sub","cells":["play/sub"]}]}]})
            )
        );
    }
}
