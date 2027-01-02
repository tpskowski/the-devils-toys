//! Selection keys identify entries, never paths to open. Include referenced
//! objects, but never let a Markdown target select a setting or retirement.
use super::*;

pub struct Choice {
    pub policy: Policy,
    pub settings: bool,
    pub selection: Option<Vec<String>>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Policy {
    Skip,
    Replace,
    Add,
}
impl Choice {
    pub fn read(g: &Game) -> Result<Self> {
        let body = g.body();
        let policy = match body["policy"].as_str() {
            Some("replace") => Policy::Replace,
            Some("add") => Policy::Add,
            _ => Policy::Skip,
        };
        let review = g.resource().ends_with("/review");
        let apply = g.resource().ends_with("/apply");
        let selection = body.get("selection").map(api::strings);
        let valid = selection.as_ref().is_some_and(|keys| {
            !keys.is_empty()
                && keys.len() == list(&body["selection"]).len()
                && keys.iter().all(|k| !k.is_empty())
        });
        if review && !valid {
            return Err(bad("Choose at least one part to import."));
        }
        if apply
            && !body.is_null()
            && (body.as_object().is_none_or(|obj| {
                obj.keys()
                    .any(|k| !matches!(k.as_str(), "selection" | "policy" | "takeRoomSettings"))
            }) || body
                .get("policy")
                .is_some_and(|v| !matches!(v.as_str(), Some("skip" | "replace" | "add")))
                || body
                    .get("takeRoomSettings")
                    .is_some_and(|v| !v.is_boolean())
                || selection.is_some() && !valid)
        {
            return Err(bad("Check your selection and conflict policy."));
        }
        Ok(Self {
            policy,
            settings: body["takeRoomSettings"] == true || g.resource() == CREATE,
            selection: if review || apply { selection } else { None },
        })
    }
}

fn part(id: &str, kind: &str, label: &str) -> Value {
    json!({"id":id,"kind":kind,"label":label})
}
pub struct Parts {
    pub included: Vec<Value>,
    pub required: Vec<Value>,
}
impl Campaign {
    pub fn parts(&self) -> Vec<Value> {
        let mut parts = vec![];
        for r in &self.media {
            let label = if text(&r["displayName"]).is_empty() {
                &r["filename"]
            } else {
                &r["displayName"]
            };
            parts.push(part(text(&r["path"]), text(&r["folder"]), text(label)))
        }
        for (kind, entries) in [
            ("playlists", &self.playlists),
            ("characters", &self.characters),
            ("npcs", &self.npcs),
            ("encounters", &self.encounters),
            ("tables", &self.tables),
            ("hirelings", &self.hirelings),
            ("assets", &self.assets),
            ("obligations", &self.obligations),
        ] {
            for entry in entries {
                let file = text(&entry["path"]);
                let label = entry["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or(file);
                parts.push(part(file, kind, label))
            }
        }
        for (i, item) in self.added.iter().enumerate() {
            parts.push(part(&format!("add:{i}"), "items", text(&item["name"])))
        }
        for (i, id) in self.retired.iter().enumerate() {
            parts.push(part(
                &format!("retire:{i}"),
                "items",
                &format!("Retire {id}"),
            ))
        }
        if !self.pages.is_empty() || !self.folders.is_empty() {
            parts.push(part("wiki", "wiki", "All pages and folders"))
        }
        if self.calendar.is_some() {
            parts.push(part("calendar", "settings", "Replace and enable calendar"))
        }
        if self.room["groupState"].is_object() {
            parts.push(part("group", "settings", "Shared group sheet"))
        }
        if self.room.as_object().is_some_and(|row| {
            row.keys()
                .any(|k| !matches!(k.as_str(), "groupState" | "systemConfiguration"))
        }) {
            parts.push(part("room", "settings", "Room name, theme and switches"))
        }
        if self.room["systemConfiguration"].is_object() {
            parts.push(part(
                "rules",
                "settings",
                "Merge campaign books into this room",
            ))
        }
        parts
    }
    fn dependencies(&self, g: &Game, included: &mut HashSet<String>) -> Result<()> {
        for r in &self.playlists {
            if included.contains(text(&r["path"])) {
                included.extend(api::strings(&r["tracks"]))
            }
        }
        for fight in &self.encounters {
            if !included.contains(text(&fight["path"])) {
                continue;
            }
            if let Some(map) = fight["map"].as_str() {
                included.insert(map.into());
            }
            for person in list(&fight["combatants"]) {
                if let Some(target) = person["npc"]
                    .as_str()
                    .or_else(|| person["hireling"].as_str())
                {
                    included.insert(target.into());
                }
            }
        }
        if !included.contains("wiki") {
            return Ok(());
        }
        let mut targets = HashMap::new();
        for (kind, entries) in [
            ("asset", &self.media),
            ("npc", &self.npcs),
            ("follower", &self.hirelings),
        ] {
            for entry in entries {
                let path = text(&entry["path"]);
                targets.insert(format!("{kind}:{path}"), path.to_owned());
            }
        }
        for (i, entry) in self.added.iter().enumerate() {
            if let Some(k) = entry["key"].as_str() {
                targets.insert(format!("item:items/index.json#{k}"), format!("add:{i}"));
            }
        }
        for page in &self.pages {
            if let Some(map) = page["map"].as_str() {
                included.insert(map.into());
            }
            for d in mentions::scan(g, text(&page["markdown"]), "path")? {
                if let Some(id) = targets.get(&format!("{}:{}", d.span.kind, d.span.target)) {
                    included.insert(id.clone());
                }
            }
        }
        Ok(())
    }
    pub fn select(&mut self, g: &mut Game, choice: &mut Choice) -> Result<Parts> {
        let mut parts = self.parts();
        let Some(selection) = &choice.selection else {
            return Ok(Parts {
                included: parts,
                required: vec![],
            });
        };
        let available = parts.iter().map(|p| text(&p["id"])).collect::<HashSet<_>>();
        let selected = selection.iter().cloned().collect::<HashSet<_>>();
        if selected.len() != selection.len()
            || selected.is_empty()
            || selected.iter().any(|key| !available.contains(key.as_str()))
        {
            return Err(bad("Choose one or more parts listed in this campaign."));
        }
        let mut included = selected.clone();
        self.dependencies(g, &mut included)?;
        let warning = bundle::table_warning(self.tables.len());
        self.warnings.retain(|s| {
            s != &warning && (selected.contains("room") || !s.starts_with("room.json "))
        });
        for rows in [
            &mut self.media,
            &mut self.playlists,
            &mut self.npcs,
            &mut self.characters,
            &mut self.encounters,
            &mut self.tables,
            &mut self.hirelings,
            &mut self.assets,
            &mut self.obligations,
        ] {
            rows.retain(|v| included.contains(text(&v["path"])));
        }
        if !self.tables.is_empty() {
            self.warnings.push(bundle::table_warning(self.tables.len()));
        }
        if !selected.contains("wiki") {
            self.pages.clear();
            self.folders.clear()
        }
        if !selected.contains("calendar") {
            self.calendar = None
        }
        let original = self.room["systemConfiguration"].clone();
        self.room
            .as_object_mut()
            .context("Missing campaign settings")?
            .retain(|k, _| {
                selected.contains(match k.as_str() {
                    "systemConfiguration" => "rules",
                    "groupState" => "group",
                    _ => "room",
                })
            });
        self.added = std::mem::take(&mut self.added)
            .into_iter()
            .enumerate()
            .filter_map(|(i, v)| included.contains(&format!("add:{i}")).then_some(v))
            .collect();
        self.retired = std::mem::take(&mut self.retired)
            .into_iter()
            .enumerate()
            .filter_map(|(i, v)| included.contains(&format!("retire:{i}")).then_some(v))
            .collect();
        choice.settings = ["room", "group", "calendar"]
            .iter()
            .any(|k| selected.contains(*k));
        parts.retain(|p| included.contains(text(&p["id"])));
        let required = parts
            .iter()
            .filter(|p| !selected.contains(text(&p["id"])))
            .cloned()
            .collect();
        self.check_characters(g, &original)?;
        Ok(Parts {
            included: parts,
            required,
        })
    }
}
