use super::*;
impl Writer {
    pub(super) fn gear(
        &mut self,
        g: &mut Game,
        c: &Campaign,
        world: &World,
        policy: Policy,
    ) -> Result<()> {
        if c.added.is_empty() && c.retired.is_empty() {
            return Ok(());
        }
        let counts = &mut self.report.items;
        let sheet = composition::sheet(&world.def, &world.state)?;
        let lists = list(&sheet["lists"]);
        let catalog = library::catalogue(g, &world.def, "items.json")?;
        let held = items::catalog(&catalog["lists"])
            .map(|(_, v)| text(&v["id"]))
            .collect::<HashSet<_>>();
        let room = g.room();
        let mut occupied = api::rows(
            g.db,
            "SELECT item_id FROM room_items WHERE room_id=?",
            [room],
        )?
        .iter()
        .map(|v| text(&v["item_id"]).to_owned())
        .collect::<HashSet<_>>();
        let id =
            |input: &Value| items::room_item_id(room, text(&input["name"]), text(&input["spec"]));
        let reserved = c.added.iter().map(id).collect::<HashSet<_>>();
        let mut reader = items::Classifier::new(room, &world.def, &world.state)?;
        for input in &c.added {
            let label = text(&input["name"]);
            let key = text(&input["listKey"]);
            if list(&input["requires"])
                .iter()
                .any(|id| !list(&world.state["moduleIds"]).contains(id))
            {
                self.report
                    .skipped
                    .push(format!("{label}: its required modules are unavailable."));
                counts.skipped += 1;
                continue;
            }
            if !lists.iter().any(|l| l["key"] == key) {
                self.report.skipped.push(format!(
                    "\"{label}\" belongs to a list called \"{key}\", which this system has not got."
                ));
                counts.skipped += 1;
                continue;
            }
            let root = id(input);
            let target = input["key"]
                .as_str()
                .map(|k| format!("items/index.json#{k}"));
            if occupied.contains(&root) && policy == Policy::Skip {
                if let Some(path) = target {
                    self.items.insert(path, root);
                }
                counts.skipped += 1;
                continue;
            }
            let mut item = input.clone();
            if occupied.contains(&root) && policy == Policy::Add {
                for i in 2.. {
                    let suffix = format!(" ({i})");
                    item["name"] = json!(format!(
                        "{}{suffix}",
                        api::clip(label, 120 - suffix.len()).trim_end()
                    ));
                    let candidate = id(&item);
                    if !occupied.contains(&candidate) && !reserved.contains(&candidate) {
                        break;
                    }
                }
            }
            let item = reader.read(g, key, &item, &input["requires"])?;
            reader.write(g, key, &item)?;
            let id = text(&item["id"]);
            if let Some(path) = target {
                self.items.insert(path, id.into());
            }
            counts.write(!occupied.insert(id.into()));
        }
        for id in &c.retired {
            if !held.contains(id.as_str()) {
                self.report.skipped.push(format!(
                    "The campaign retires \"{id}\", which this system's catalogue has not got."
                ));
                counts.skipped += 1;
                continue;
            }
            g.db.execute(
                "INSERT OR IGNORE INTO room_retired_items(room_id,item_id) VALUES(?,?)",
                params![room, id],
            )?;
            counts.replaced += 1;
        }
        Ok(())
    }
}
