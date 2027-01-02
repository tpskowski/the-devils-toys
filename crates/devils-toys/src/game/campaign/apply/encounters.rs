//! Import a prepared fight. Never reset a matching running encounter, even
//! for a replacement import. References point only to this campaign's rows.
use super::*;
fn snapshot(block: &mut Value, actor: &Value, d: &Value, path: &str, notes: &mut Vec<String>) {
    let definition = &d["npcStatblock"];
    let fields = list(&definition["fields"]);
    let denied = |key: &str| {
        format!("{path}: this system does not allow editing NPC field \"{key}\" in an encounter.")
    };
    for (key, value) in actor["statblockText"].as_object().into_iter().flatten() {
        if fields
            .iter()
            .any(|v| v["key"] == *key && v["kind"] == "text" && v["editableInEncounter"] == true)
        {
            block[key] = value.clone()
        } else {
            notes.push(denied(key))
        }
    }
    let Some(changes) = actor["statblockOverrides"].as_object() else {
        return;
    };
    let mut values = changes.clone();
    values.retain(|_, v| !v.is_null());
    let issues = devils_rules::npcs::issues(definition, &Value::Object(values));
    for (key, value) in changes {
        if d["id"] != "outgunned" || !fields.iter().any(|v| v["key"] == *key) {
            notes.push(denied(key));
            continue;
        }
        if let Some(issue) = issues[key].as_str() {
            notes.push(format!("{path}: NPC field \"{key}\" was skipped. {issue}"));
            continue;
        }
        if value.is_null() {
            block.as_object_mut().unwrap().shift_remove(key);
            continue;
        }
        if definition["hitPointsKey"] == *key
            && !value
                .as_f64()
                .is_some_and(|v| v.fract() == 0. && (0.0..=9007199254740991.0).contains(&v))
        {
            notes.push(format!(
                "{path}: NPC field \"{key}\" must be a nonnegative whole number."
            ));
            continue;
        }
        block[key] = value.clone()
    }
}
impl Writer {
    pub(super) fn encounters(&mut self, g: &Game, c: &Campaign, world: &World) -> Result<()> {
        if c.encounters.is_empty() {
            return Ok(());
        }
        let initiative = &world.def["initiative"];
        let sides = list(&initiative["sides"]);
        let declared = |key: &str| sides.iter().any(|v| v["id"] == key);
        let hp_key = text(&world.def["npcStatblock"]["hitPointsKey"]);
        let mut held = api::rows(
            g.db,
            "SELECT name FROM encounters WHERE room_id=?",
            [g.room()],
        )?
        .iter()
        .map(|v| text(&v["name"]).to_lowercase())
        .collect::<HashSet<_>>();
        let counts = &mut self.report.encounters;
        let notes = &mut self.report.skipped;
        for e in &c.encounters {
            let path = text(&e["path"]);
            let name = text(&e["name"]);
            if held.contains(&name.to_lowercase()) {
                notes.push(format!(
                    "{path}: this room already has an encounter called \"{name}\"."
                ));
                counts.skipped += 1;
                continue;
            }
            if e["individualInitiative"] == true && initiative["allowIndividualVariant"] != true {
                notes.push(format!("{path}: this system has no individual initiative."));
                counts.skipped += 1;
                continue;
            }
            g.db.execute("INSERT INTO encounters(room_id,name,media_id,notes,individual_initiative,active,created_by) VALUES(?,?,?,?,?,0,?)",
 params![g.room(),name,self.media.get(text(&e["map"])),text(&e["notes"]),e["individualInitiative"]==true,g.user.id])?;
            let id = g.db.last_insert_rowid();
            let stated = list(&e["sides"]);
            for side in sides {
                let key = text(&side["id"]);
                let init = stated
                    .iter()
                    .rev()
                    .find(|v| v["side"] == key)
                    .and_then(|v| v["initiative"].as_i64());
                g.db.execute(
                    "INSERT INTO encounter_sides(encounter_id,side,initiative) VALUES(?,?,?)",
                    params![id, key, init],
                )?;
            }
            let mut unknown = HashSet::new();
            for key in stated.iter().map(|v| text(&v["side"])) {
                if !declared(key) && unknown.insert(key) {
                    notes.push(format!("{path}: this system has no side called \"{key}\"."))
                }
            }
            let mut zones = HashMap::new();
            for (index, key) in list(&e["zones"]).iter().map(text).enumerate() {
                g.db.execute(
                    "INSERT INTO encounter_zones(encounter_id,name,sort_order) VALUES(?,?,?)",
                    params![id, key, index as i64],
                )?;
                zones.insert(key, g.db.last_insert_rowid());
            }
            for actor in list(&e["combatants"]) {
                let mut npc = self.npcs.get(text(&actor["npc"])).copied();
                let hireling = self.hirelings.get(text(&actor["hireling"])).copied();
                if npc.is_none() && hireling.is_none() {
                    let who = actor["npc"]
                        .as_str()
                        .unwrap_or_else(|| text(&actor["hireling"]));
                    notes.push(format!(
                        "{path}: \"{who}\" was not imported, so it is not in the fight."
                    ));
                    continue;
                }
                let side = actor["side"].as_str().unwrap_or(if npc.is_some() {
                    "enemies"
                } else {
                    "party"
                });
                if !declared(side) {
                    notes.push(format!(
                        "{path}: this system has no side called \"{side}\"."
                    ));
                    continue;
                }
                let row=if let Some(npc)=npc{
 api::rows(g.db,"SELECT name,catalog_key,notes,statblock_json FROM custom_npcs WHERE id=? AND room_id=?",[npc,g.room()])?.pop()
 }else{api::rows(g.db,"SELECT name FROM group_hirelings WHERE id=? AND room_id=?",[hireling.unwrap_or_default(),g.room()])?.pop()}.unwrap_or_default();
                let mut block = object(&row["statblock_json"]);
                snapshot(&mut block, actor, &world.def, path, notes);
                let hp = block[hp_key].as_f64();
                let name = actor["name"]
                    .as_str()
                    .or_else(|| row["name"].as_str())
                    .unwrap_or("Combatant");
                if let Some(key) = row["catalog_key"].as_str() {
                    npc = Some(crate::game::npcs::spawn(
                        g,
                        name,
                        text(&row["notes"]),
                        text(&row["statblock_json"]),
                        key,
                    )?)
                }
                let kind = if npc.is_some() { "npc" } else { "hireling" };
                g.db.execute("INSERT INTO encounter_combatants(encounter_id,kind,npc_id,hireling_id,name,side,sort_order,hp_current,hp_max,statblock_json,zone_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
 params![id,kind,npc,hireling,name,side,n(&actor["sortOrder"]),hp,hp,wire::compact(&block),zones.get(text(&actor["zone"]))])?;
            }
            held.insert(name.to_lowercase());
            counts.added += 1;
        }
        Ok(())
    }
}
