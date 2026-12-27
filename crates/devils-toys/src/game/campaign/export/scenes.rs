use super::*;

impl Book {
    pub(super) fn people(&mut self, g: &Game) -> Result<()> {
        let mut names = Slugs::default();
        for r in api::rows(
            g.db,
            "SELECT id,name,notes,statblock_json,spawned,catalog_key,source_catalog_key FROM custom_npcs WHERE room_id=? ORDER BY id",
            [g.room()],
        )? {
            let path = format!("npcs/{}", names.name(text(&r["name"]), ".json"));
            let stat = object(&r["statblock_json"]);
            let mut entry = json!({"name":r["name"],"notes":r["notes"],"statblock":stat});
            if n(&r["spawned"]) != 0 {
                entry["spawned"] = json!(true)
            }
            for (k, col) in [
                ("catalogKey", "catalog_key"),
                ("sourceCatalogKey", "source_catalog_key"),
            ] {
                if !r[col].is_null() {
                    entry[k] = r[col].clone()
                }
            }
            self.put(&path, &entry);
            self.npcs.insert(n(&r["id"]), (path, stat));
        }
        for (folder, sql) in [
            (
                "hirelings",
                "SELECT id,name,sort_order,sheet_json,portrait_filename,portrait_stored_name FROM group_hirelings WHERE room_id=? ORDER BY sort_order,id",
            ),
            (
                "assets",
                "SELECT kind,name,sort_order,sheet_json,portrait_filename,portrait_stored_name FROM group_assets WHERE room_id=? ORDER BY sort_order,id",
            ),
        ] {
            let mut names = Slugs::default();
            for r in api::rows(g.db, sql, [g.room()])? {
                let base = names.name(
                    r["name"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| r["kind"].as_str().unwrap_or("hireling")),
                    "",
                );
                let path = format!("{folder}/{base}.json");
                let mut entry = json!({});
                if folder == "assets" {
                    entry["kind"] = r["kind"].clone()
                } else {
                    self.followers.insert(n(&r["id"]), path.clone());
                }
                entry["name"] = r["name"].clone();
                entry["sortOrder"] = r["sort_order"].clone();
                entry["sheet"] = object(&r["sheet_json"]);
                let upload = text(&r["portrait_stored_name"]);
                if available(g, upload) {
                    let suffix = ext(r["portrait_filename"].as_str().unwrap_or(upload));
                    let photo = format!(
                        "{folder}/{base}{}",
                        if suffix.is_empty() { ".png" } else { suffix }
                    );
                    self.files.insert(
                        photo.clone(),
                        Source::Upload {
                            upload: upload.into(),
                            stored: true,
                        },
                    );
                    entry["portrait"] = json!(photo);
                }
                self.put(path, &entry);
            }
        }
        let mut names = Slugs::default();
        for r in api::rows(
            g.db,
            "SELECT name,owed_to,amount,details,sort_order FROM group_obligations WHERE room_id=? ORDER BY sort_order,id",
            [g.room()],
        )? {
            let file = names.name(
                r["name"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("obligation"),
                ".json",
            );
            self.put(format!("obligations/{file}"),&json!({"name":r["name"],"owedTo":r["owed_to"],"amount":r["amount"],"details":r["details"],"sortOrder":r["sort_order"]}));
        }
        Ok(())
    }

    // Player characters never travel. Include only the differences on a
    // combatant, so a later edit to the source NPC can flow into the encounter.
    fn combatant(&self, r: &Value, system: &Value, zones: &HashMap<i64, &Value>) -> Option<Value> {
        if r["kind"] == "character" {
            return None;
        }
        let mut entry = if let Some(id) = r["npc_id"].as_i64().filter(|i| *i != 0) {
            let (path, npc) = self.npcs.get(&id)?;
            let mut entry = json!({"npc":path});
            let snapshot = object(&r["statblock_json"]);
            let full = system["id"] == "outgunned";
            let mut delta = json!({});
            for f in list(&system["npcStatblock"]["fields"]) {
                let k = text(&f["key"]);
                if npc.get(k) == snapshot.get(k) {
                    continue;
                }
                if full {
                    if snapshot.get(k).is_none()
                        || snapshot[k].is_number()
                        || snapshot[k].is_string()
                    {
                        delta[k] = snapshot[k].clone()
                    }
                } else if f["kind"] == "text"
                    && f["editableInEncounter"] == true
                    && snapshot[k].is_string()
                {
                    delta[k] = snapshot[k].clone()
                }
            }
            if delta.as_object().is_some_and(|d| !d.is_empty()) {
                entry[if full {
                    "statblockOverrides"
                } else {
                    "statblockText"
                }] = delta
            }
            entry
        } else {
            json!({"hireling":self.followers.get(&n(&r["hireling_id"]))?})
        };
        entry["name"] = r["name"].clone();
        entry["side"] = r["side"].clone();
        if let Some(zone) = zones.get(&n(&r["zone_id"])) {
            entry["zone"] = (*zone).clone()
        }
        entry["sortOrder"] = r["sort_order"].clone();
        Some(entry)
    }

    pub(super) fn encounters(&mut self, g: &Game, system: &Value) -> Result<()> {
        let mut names = Slugs::default();
        for r in api::rows(
            g.db,
            "SELECT id,name,notes,media_id,individual_initiative FROM encounters WHERE room_id=? ORDER BY id",
            [g.room()],
        )? {
            let id = n(&r["id"]);
            let zones = api::rows(
                g.db,
                "SELECT id,name FROM encounter_zones WHERE encounter_id=? ORDER BY sort_order,id",
                [id],
            )?;
            let by_id = zones
                .iter()
                .map(|z| (n(&z["id"]), &z["name"]))
                .collect::<HashMap<_, _>>();
            let combatants=api::rows(g.db,"SELECT kind,npc_id,hireling_id,name,side,sort_order,zone_id,statblock_json FROM encounter_combatants WHERE encounter_id=? ORDER BY sort_order,id",[id])?.iter().filter_map(|v|self.combatant(v,system,&by_id)).collect::<Vec<_>>();
            let mut entry = json!({"name":r["name"],"notes":r["notes"],"individualInitiative":n(&r["individual_initiative"])!=0});
            if let Some(map) = self.media.get(&n(&r["media_id"])) {
                entry["map"] = json!(map)
            }
            entry["zones"] = json!(zones.iter().map(|z| &z["name"]).collect::<Vec<_>>());
            entry["sides"] = Value::Array(api::rows(
                g.db,
                "SELECT side,initiative FROM encounter_sides WHERE encounter_id=? ORDER BY rowid",
                [id],
            )?);
            entry["combatants"] = Value::Array(combatants);
            let file = names.name(text(&r["name"]), ".json");
            self.put(format!("encounters/{file}"), &entry)
        }
        Ok(())
    }
}
