use super::*;
use devils_rules::wiki::safe_name;

impl Report {
    fn duplicates(&mut self, key: &str, v: &Value, collection: &str, field: &str, what: &str) {
        let mut values = HashSet::new();
        for s in list(&v[collection])
            .iter()
            .filter_map(|entry| entry[field].as_str())
        {
            if !values.insert(s) {
                self.fail(key, format!("Names the same {what} twice, {s:?}."))
            }
        }
    }
    fn tables(&mut self, key: &str, v: &Value) {
        if !list(&v["tags"]).is_empty() {
            self.note(key, "Only known set tags will be imported.")
        }
        let mut tags = HashSet::new();
        for table in list(&v["tables"]) {
            let name = text(&table["name"]);
            let named = format!("{key} → {name}");
            if !list(&table["tags"]).is_empty() {
                self.note(&named, "Table tags must already exist on the server.");
                tags.extend(api::strings(&table["tags"]));
            }
            if list(&table["rows"]).is_empty() {
                self.fail(&named, "A table needs rows.")
            }
            let cols = list(&table["columns"]).len();
            for row in list(&table["rows"]) {
                let label = text(&row["label"]);
                match row["cells"].as_array(){
            None=>self.fail(&named,"Expected an array of cells."),
            Some(cells) if cells.len()!=cols=>self.note(&named,format!("Row {label:?} has {} cells for {cols} columns. Exclude the automatic roll column.",cells.len())),
            _=>{}
          }
            }
        }
        // Reuse the editor's name, ID, dice, range and provenance checks.
        if let Err(e) = crate::editor::custom_json(wire::compact(v).as_bytes(), "Preview", &tags) {
            self.fail(key, e)
        }
    }
    fn wiki(&mut self, s: &Source, key: &str, v: &Value) {
        self.duplicates(key, v, "files", "file", "file");
        self.duplicates(key, v, "folders", "path", "folder");
        self.duplicates(key, v, "files", "map", "map binding");
        for (entries, field, depth) in [("files", "file", 5), ("folders", "path", 4)] {
            for entry in list(&v[entries]) {
                let name = text(&entry[field]);
                if !name.split('/').all(safe_name) || name.split('/').count() > depth {
                    self.fail(key, format!("An unsafe or over-deep Wiki path {name:?}."));
                }
                if field == "file"
                    && (!s.has(&format!("wiki/{name}")) || !ext(name).eq_ignore_ascii_case(".md"))
                {
                    self.fail(key, format!("The Wiki does not hold {name:?} as Markdown."));
                }
                if let Some(map) = entry["map"].as_str()
                    && (!map.starts_with("maps/") || !s.has(map) || map == "maps/index.json")
                {
                    self.fail(key, format!("{map:?} is not a map in this campaign."));
                }
            }
        }
    }
    fn encounter(&mut self, s: &Source, key: &str, v: &Value) {
        if let Some(map) = v["map"].as_str()
            && (!s.has(map)
                || !(map.starts_with("maps/") || map.starts_with("scenes/"))
                || map.ends_with("/index.json"))
        {
            self.fail(key, format!("Missing map {map:?}."));
        }
        for actor in list(&v["combatants"]) {
            if actor["npc"].is_string() == actor["hireling"].is_string() {
                self.fail(key, "Each combatant needs exactly one NPC or hireling.")
            }
            if (actor["statblockText"].is_object() || actor["statblockOverrides"].is_object())
                && actor["npc"].is_null()
            {
                self.fail(key, "Statblock changes require an NPC.")
            }
            for (field, folder) in [("npc", "npcs/"), ("hireling", "hirelings/")] {
                if let Some(path) = actor[field].as_str()
                    && (!s.has(path)
                        || !path.starts_with(folder)
                        || path.ends_with("/index.json")
                        || !ext(path).eq_ignore_ascii_case(".json"))
                {
                    self.fail(key, format!("Missing {field} {path:?}."));
                }
            }
            if let Some(zone) = actor["zone"].as_str()
                && !list(&v["zones"]).iter().any(|z| z == zone)
            {
                self.fail(key, format!("Unknown zone {zone:?}."));
            }
        }
    }
    pub(super) fn references(&mut self, s: &Source, key: &str, kind: &str, v: &Value) {
        match kind {
            "tables" => self.tables(key, v),
            "wiki" => self.wiki(s, key, v),
            "encounters" => self.encounter(s, key, v),
            "items" => self.duplicates(key, v, "added", "key", "item key"),
            "media" => {
                self.duplicates(key, v, "files", "file", "file");
                let folder = key.split('/').next().unwrap_or("");
                for item in list(&v["files"]) {
                    let name = text(&item["file"]);
                    if name == "index.json" || !s.has(&format!("{folder}/{name}")) {
                        self.fail(key, format!("Missing {name:?} in {folder}."));
                    }
                }
            }
            "playlists" => {
                for track in list(&v["tracks"]).iter().map(text) {
                    if !s.has(track) || !track.starts_with("audio/") || track == "audio/index.json"
                    {
                        self.fail(key, format!("Missing track {track:?}."));
                    }
                }
            }
            _ => {}
        }
    }
}
