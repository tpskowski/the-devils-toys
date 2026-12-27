//! Resolve the source catalogue before applying a conflict policy. Copies
//! keep the source key, but only a single row can override a catalogue NPC.
use super::*;

fn state(
    name: &str,
    notes: &str,
    block: &str,
    spawned: bool,
    key: Option<&str>,
    copy: Option<&str>,
) -> String {
    if spawned {
        digest(&[name, notes, block, "spawned", copy.unwrap_or_default()])
    } else if let Some(k) = key {
        digest(&[name, notes, block, k])
    } else if let Some(k) = copy {
        digest(&[name, notes, block, "copy", k])
    } else {
        digest(&[name, notes, block])
    }
}
fn row_state(row: &Value) -> String {
    state(
        text(&row["name"]),
        text(&row["notes"]),
        text(&row["statblock_json"]),
        n(&row["spawned"]) != 0,
        row["catalog_key"].as_str(),
        row["source_catalog_key"].as_str(),
    )
}
impl Writer {
    pub(super) fn npcs(
        &mut self,
        g: &Game,
        c: &Campaign,
        world: &World,
        policy: Policy,
    ) -> Result<()> {
        if c.npcs.is_empty() {
            return Ok(());
        }
        let counts = &mut self.report.npcs;
        let rows = api::rows(
            g.db,
            "SELECT id,name,notes,statblock_json,spawned,catalog_key,source_catalog_key FROM custom_npcs WHERE room_id=?",
            [g.room()],
        )?;
        let mut catalog = HashMap::new();
        let mut names = HashMap::new();
        let mut by_id = HashMap::new();
        for row in &rows {
            let id = n(&row["id"]);
            by_id.insert(id, row);
            if let Some(key) = row["catalog_key"].as_str() {
                catalog.insert(key, id);
            } else if n(&row["spawned"]) == 0 {
                names.insert(text(&row["name"]).to_lowercase(), id);
            }
        }
        let mut available = None::<HashSet<String>>;
        for npc in &c.npcs {
            let path = text(&npc["path"]);
            let name = text(&npc["name"]);
            let notes = text(&npc["notes"]);
            let spawned = npc["spawned"] == true;
            let key = |k: &str| npc[k].as_str().filter(|_| world.def["id"] == c.system());
            let override_key = key("catalogKey");
            let source_key = key("sourceCatalogKey");
            if let Some(required) = override_key.or(source_key) {
                if available.is_none() {
                    available = Some(
                        library::npcs(g, &world.def, &world.state)?
                            .iter()
                            .map(library::npc_key)
                            .collect(),
                    );
                }
                if !available.as_ref().unwrap().contains(required) {
                    self.report.skipped.push(format!(
                        "{path}: its NPC source is unavailable in this room."
                    ));
                    counts.skipped += 1;
                    continue;
                }
            }
            let raw = &npc["statblock"];
            let source = state(
                name,
                notes,
                &wire::compact(raw),
                spawned,
                override_key,
                source_key,
            );
            let issues = devils_rules::npcs::issues(&world.def["npcStatblock"], raw);
            let mut block = raw.clone();
            block
                .as_object_mut()
                .context("Missing statblock")?
                .retain(|k, _| issues.get(k).is_none());
            let block = wire::compact(&block);
            let decision = self.ledger.verdict("npcs", path, &source, |id| {
                Ok(by_id.get(&id).map(|row| row_state(row)))
            })?;
            if let Verdict::Unchanged(id) = decision
                && by_id[&id]["statblock_json"] == block
            {
                self.npcs.insert(path.into(), id);
                self.ledger
                    .record("npcs", path, id, &source, &row_state(by_id[&id]));
                counts.unchanged += 1;
                continue;
            }
            let catalog_match = override_key.and_then(|k| catalog.get(k)).copied();
            let existing = match decision {
                Verdict::Fresh if override_key.is_some() => catalog_match,
                Verdict::Fresh if !spawned => names.get(&name.to_lowercase()).copied(),
                other => other.id(),
            };
            let action = if matches!(decision, Verdict::Updatable(_) | Verdict::Unchanged(_)) {
                Policy::Replace
            } else {
                policy
            };
            if let Some(id) = existing
                && action == Policy::Skip
            {
                self.npcs.insert(path.into(), id);
                if matches!(decision, Verdict::Edited(_)) {
                    self.ledger.keep("npcs", path)
                }
                counts.skipped += 1;
                continue;
            }
            if let Some(fields) = issues.as_object().filter(|f| !f.is_empty()) {
                let details = fields
                    .iter()
                    .map(|(k, v)| format!("{k}: {}", text(v)))
                    .collect::<Vec<_>>()
                    .join(" ");
                self.report.skipped.push(format!(
                    "{path}: {details} The rest of the NPC was imported."
                ));
            }
            let key = override_key.filter(|_| {
                catalog_match.is_none() || (catalog_match == existing && action == Policy::Replace)
            });
            let copy = if key.is_some() {
                None
            } else {
                source_key.or(override_key)
            };
            let id = if let Some(id) = existing
                && action == Policy::Replace
            {
                g.db.execute("UPDATE custom_npcs SET name=?,notes=?,statblock_json=?,catalog_key=?,source_catalog_key=?,spawned=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND room_id=?",params![name,notes,block,key,copy,spawned,id,g.room()])?;
                if let Some(old) = by_id
                    .get(&id)
                    .and_then(|r| r["catalog_key"].as_str())
                    .filter(|k| Some(*k) != key)
                {
                    catalog.remove(old);
                }
                counts.replaced += 1;
                id
            } else {
                g.db.execute("INSERT INTO custom_npcs(room_id,created_by,name,notes,statblock_json,catalog_key,source_catalog_key,spawned) VALUES(?,?,?,?,?,?,?,?)",params![g.room(),g.user.id,name,notes,block,key,copy,spawned])?;
                counts.added += 1;
                g.db.last_insert_rowid()
            };
            if let Some(k) = key {
                catalog.insert(k, id);
            }
            self.npcs.insert(path.into(), id);
            self.ledger.record(
                "npcs",
                path,
                id,
                &source,
                &state(name, notes, &block, spawned, key, copy),
            );
        }
        Ok(())
    }
}
