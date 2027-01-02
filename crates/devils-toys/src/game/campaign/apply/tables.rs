//! A malformed custom set is skipped individually. The preview explicitly
//! identifies this as a server-wide catalogue change.
use super::*;
impl Writer {
    pub(super) fn tables(&mut self, g: &Game, c: &Campaign, policy: Policy) -> Result<()> {
        if c.tables.is_empty() {
            return Ok(());
        }
        let known = api::rows(
            g.db,
            "SELECT slug FROM table_tags ORDER BY sort_order,slug",
            [],
        )?
        .iter()
        .map(|r| text(&r["slug"]).to_owned())
        .collect::<Vec<_>>();
        let vocabulary = known.iter().cloned().collect();
        let held = api::rows(g.db, "SELECT name,id FROM table_sets", [])?
            .iter()
            .map(|r| (text(&r["name"]).to_lowercase(), n(&r["id"])))
            .collect::<HashMap<_, _>>();
        let counts = &mut self.report.tables;
        for entry in &c.tables {
            let name = format!("{} — {}", c.name(), text(&entry["name"]));
            let old = held.get(&name.to_lowercase());
            if old.is_some() && policy == Policy::Skip {
                counts.skipped += 1;
                continue;
            }
            let body = match crate::editor::custom_json(
                text(&entry["json"]).as_bytes(),
                &name,
                &vocabulary,
            ) {
                Ok(value) => value,
                Err(e) => {
                    self.report
                        .skipped
                        .push(format!("{}: {e}", text(&entry["path"])));
                    counts.skipped += 1;
                    continue;
                }
            };
            let tags = serde_json::to_string(
                &known
                    .iter()
                    .filter(|tag| list(&entry["tags"]).iter().any(|v| v == tag.as_str()))
                    .collect::<Vec<_>>(),
            )?;
            if let Some(id) = old
                && policy == Policy::Replace
            {
                g.db.execute("UPDATE table_sets SET markdown=?,tags_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",params![body,tags,id])?;
                counts.replaced += 1
            } else {
                g.db.execute(
                    "INSERT INTO table_sets(name,markdown,tags_json,created_by) VALUES(?,?,?,?)",
                    params![name, body, tags, g.user.id],
                )?;
                counts.added += 1
            }
        }
        Ok(())
    }
}
