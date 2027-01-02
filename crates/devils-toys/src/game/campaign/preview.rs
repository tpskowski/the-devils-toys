use super::*;
use select::Parts;
impl Campaign {
    pub fn folder_paths(&self) -> Vec<String> {
        let mut seen = HashSet::new();
        let mut folders = vec![];
        for path in
            self.folders
                .iter()
                .map(|f| text(&f["path"]))
                .chain(self.pages.iter().filter_map(|p| {
                    text(&p["path"])
                        .strip_prefix("wiki/")?
                        .rsplit_once('/')
                        .map(|x| x.0)
                }))
        {
            let mut key = String::new();
            for part in path.split('/') {
                if !key.is_empty() {
                    key.push('/')
                }
                key.push_str(part);
                if seen.insert(key.clone()) {
                    folders.push(key.clone())
                }
            }
        }
        folders
    }
    fn counts(&self, g: &Game) -> Result<Vec<Value>> {
        let room = g.room();
        let media = api::rows(
            g.db,
            "SELECT COALESCE(category,kind) AS kind,filename FROM media WHERE room_id=?",
            [room],
        )?;
        let held = media
            .iter()
            .map(|r| (text(&r["kind"]), text(&r["filename"])))
            .collect::<HashSet<_>>();
        let names = |table: &str| -> Result<HashSet<String>> {
            Ok(api::rows(
                g.db,
                &format!("SELECT name FROM {table} WHERE room_id=?"),
                [room],
            )?
            .iter()
            .map(|v| text(&v["name"]).to_lowercase())
            .collect())
        };
        let playlists = names("room_playlists")?;
        let fights = names("encounters")?;
        let mut counts = vec![];
        if !self.characters.is_empty() {
            let imported = self.character_paths(g)?;
            let preserved = self
                .characters
                .iter()
                .filter(|v| imported.contains_key(text(&v["path"])))
                .count();
            let mut entry =
                json!({"kind":"characters","new":self.characters.len()-preserved,"conflict":0});
            if preserved > 0 {
                entry["preserved"] = json!(preserved)
            }
            counts.push(entry)
        }
        let npc = api::rows(
            g.db,
            "SELECT name,catalog_key FROM custom_npcs WHERE room_id=? AND spawned=0",
            [room],
        )?;
        let npc_names = npc
            .iter()
            .filter(|v| text(&v["catalog_key"]).is_empty())
            .map(|v| text(&v["name"]).to_lowercase())
            .collect::<HashSet<_>>();
        let npc_keys = npc
            .iter()
            .filter_map(|v| v["catalog_key"].as_str())
            .collect::<HashSet<_>>();
        let imported=api::rows(g.db,"SELECT e.path FROM room_import_entries e JOIN room_imports i ON i.id=e.import_id JOIN custom_npcs npc ON npc.id=e.row_id AND npc.room_id=i.room_id WHERE i.room_id=? AND i.campaign_id=? AND e.kind='npcs'",params![room,self.id()])?.iter().map(|v|text(&v["path"]).to_owned()).collect::<HashSet<_>>();
        let mut count = |kind: &str, conflict: bool| {
            let key = if conflict { "conflict" } else { "new" };
            if let Some(entry) = counts.iter_mut().find(|v| v["kind"] == kind) {
                entry[key] = json!(n(&entry[key]) + 1)
            } else {
                counts.push(json!({"kind":kind,"new":usize::from(!conflict),"conflict":usize::from(conflict)}))
            }
        };
        for m in &self.media {
            count(
                text(&m["folder"]),
                held.contains(&(text(&m["category"]), text(&m["filename"]))),
            )
        }
        for p in &self.playlists {
            count(
                "playlists",
                playlists.contains(&text(&p["name"]).to_lowercase()),
            )
        }
        for v in &self.npcs {
            let by_key =
                if let Some(key) = v["catalogKey"].as_str().filter(|_| self.system() != "*") {
                    npc_keys.contains(key)
                } else {
                    npc_names.contains(&text(&v["name"]).to_lowercase())
                };
            count(
                "npcs",
                imported.contains(text(&v["path"])) || (v["spawned"] != true && by_key),
            )
        }
        for v in &self.encounters {
            count(
                "encounters",
                fights.contains(&text(&v["name"]).to_lowercase()),
            )
        }
        let mut ids = api::rows(
            g.db,
            "SELECT item_id FROM room_items WHERE room_id=?",
            [room],
        )?
        .iter()
        .map(|v| text(&v["item_id"]).to_owned())
        .collect::<HashSet<_>>();
        for item in &self.added {
            count(
                "items",
                !ids.insert(items::room_item_id(
                    room,
                    text(&item["name"]),
                    text(&item["spec"]),
                )),
            )
        }
        for _ in &self.retired {
            count("items", false)
        }
        for (kind, entries) in [
            ("tables", &self.tables),
            ("hirelings", &self.hirelings),
            ("assets", &self.assets),
            ("obligations", &self.obligations),
        ] {
            if !entries.is_empty() {
                counts.push(json!({"kind":kind,"new":entries.len(),"conflict":0}))
            }
        }
        Ok(counts)
    }
}

pub fn response(g: &mut Game, job: &Job, parts: Parts) -> Result<Value> {
    let c = &job.campaign;
    let ledger = Ledger::read(g.db, g.room(), c)?;
    let world = World::new(g)?;
    let mut out = json!({"token":job.stage.token(),"parts":parts.included,"campaign":api::select(&c.manifest,&["campaignId","name","version","system"]),"systemMatch":if c.system()=="*"{"agnostic"}else{"exact"},"overview":c.overview,"calendar":c.calendar.is_some(),"guessed":c.guessed,"warnings":c.warnings});
    if g.resource().ends_with("/review") {
        out["required"] = Value::Array(parts.required)
    }
    let plan = c.plan(&world);
    if c.room["systemConfiguration"].is_object() {
        let mut rules = c.rules_summary(&world);
        match &plan {
            Ok(p) => rules["additions"] = json!(p.additions),
            Err(e) => {
                rules["additions"] = json!([]);
                rules["error"] = json!(e.to_string())
            }
        }
        out["rules"] = rules
    } else if let Err(e) = &plan {
        out["assetProfileError"] = json!(e.to_string())
    }
    let book = match plan {
        Ok(p) => p,
        Err(_) => rules::Plan::current(&world)?,
    };
    out["bytes"] = storage::Storage::plan(g, job, &ledger, &book.page)?.summary(g)?;
    out["kinds"] = Value::Array(c.counts(g)?);
    if !c.pages.is_empty() || !c.folders.is_empty() {
        out["wiki"] = json!({"pages":c.pages.len(),"folders":c.folder_paths().len()});
    }
    if let Some(prev) = ledger.previous {
        out["previous"] = prev
    }
    Ok(out)
}
