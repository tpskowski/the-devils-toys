use super::*;

fn folders(rows: &[Value]) -> Result<HashMap<i64, String>> {
    let map = rows
        .iter()
        .map(|r| (n(&r["id"]), r))
        .collect::<HashMap<_, _>>();
    let mut cache = HashMap::<i64, String>::new();
    for row in rows {
        let mut id = n(&row["id"]);
        let mut seen = HashSet::new();
        let mut chain = vec![];
        while let Some(folder) = map.get(&id).filter(|_| !cache.contains_key(&id)) {
            anyhow::ensure!(seen.insert(id), "The wiki contains a folder cycle.");
            let name = text(&folder["name"]);
            anyhow::ensure!(
                devils_rules::wiki::safe_name(name),
                "The wiki folder \"{name}\" cannot be represented safely in a campaign archive."
            );
            chain.push((id, name));
            id = n(&folder["parent_id"]);
        }
        let mut prefix = cache.get(&id).cloned().unwrap_or_default();
        for (id, name) in chain.into_iter().rev() {
            prefix.push_str(name);
            prefix.push('/');
            cache.insert(id, prefix.clone());
        }
    }
    Ok(cache)
}

impl Book {
    fn portable(
        &mut self,
        g: &Game,
        source: &str,
        markdown: &str,
        pages: &HashMap<&str, &str>,
    ) -> Result<String> {
        let text = mentions::rewrite(g, markdown, "id", |d| {
            let kind = d.span.kind.as_str();
            let target = d.span.target.as_str();
            let label = &d.span.label;
            let id = crate::game::wiki::positive_number(target).unwrap_or_default();
            let dest = match kind {
                "pc" => {
                    self.warnings.push(format!(
                        "{source}: PC mention \"{label}\" was exported as plain text."
                    ));
                    return Ok(label.clone());
                }
                "npc" => self.npcs.get(&id).map(|p| p.0.as_str()),
                "follower" => self.followers.get(&id).map(String::as_str),
                "asset" => self.media.get(&id).map(String::as_str),
                "page" => pages.get(target).copied(),
                "item" => self.items.get(target).map(String::as_str),
                _ => None,
            };
            if let Some(path) = dest {
                return d.retarget("path", path);
            }
            if kind == "item" && !target.starts_with("room:") {
                return Ok(d.source.clone());
            }
            self.warnings.push(format!(
                "{source}: {kind} mention \"{label}\" could not be exported and is plain text."
            ));
            Ok(label.clone())
        })?;
        mentions::rewrite(g, &text, "slug", |d| {
            if let Some(path) = pages.get(d.span.target.as_str()) {
                return d.retarget("path", path);
            }
            self.warnings.push(format!(
                "{source}: page mention \"{}\" could not be exported and is plain text.",
                d.span.label
            ));
            Ok(d.span.label.clone())
        })
    }

    pub(super) fn wiki(&mut self, g: &Game) -> Result<()> {
        let pages = api::rows(
            g.db,
            "SELECT id,folder_id,slug,title,markdown,visible,map_media_id,sort_order FROM wiki_pages WHERE room_id=? ORDER BY id",
            [g.room()],
        )?;
        let rows = api::rows(
            g.db,
            "SELECT id,parent_id,name,sort_order FROM wiki_folders WHERE room_id=? ORDER BY id",
            [g.room()],
        )?;
        if pages.is_empty() && rows.is_empty() {
            return Ok(());
        }
        let folders = folders(&rows)?;
        let mut slugs = Slugs::default();
        let paths = pages
            .iter()
            .map(|page| {
                let prefix = folders
                    .get(&n(&page["folder_id"]))
                    .map_or("", String::as_str);
                let title = page["slug"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| text(&page["title"]));
                format!("wiki/{prefix}{}", slugs.name(title, ".md"))
            })
            .collect::<Vec<_>>();
        let by_slug = pages
            .iter()
            .zip(&paths)
            .map(|(p, path)| (text(&p["slug"]), path.as_str()))
            .collect::<HashMap<_, _>>();
        let mut files = vec![];
        for (page, path) in pages.iter().zip(&paths) {
            let text = self.portable(g, path, text(&page["markdown"]), &by_slug)?;
            self.files.insert(path.clone(), Source::Text { text });
            let mut entry = json!({"file":&path["wiki/".len()..],"title":page["title"],"sortOrder":page["sort_order"],"visible":n(&page["visible"])!=0});
            if let Some(map) = self.media.get(&n(&page["map_media_id"])) {
                entry["map"] = json!(map)
            }
            files.push(entry)
        }
        let folders=rows.iter().map(|r|json!({"path":folders[&n(&r["id"])].trim_end_matches('/'),"sortOrder":r["sort_order"]})).collect::<Vec<_>>();
        self.put("wiki/index.json", &json!({"files":files,"folders":folders}));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parents_may_arrive_last_but_must_never_cycle() {
        let mut rows = [
            json!({"id":1,"name":"child","parent_id":2}),
            json!({"id":2,"name":"parent"}),
        ];
        assert_eq!(folders(&rows).unwrap()[&1], "parent/child/");
        rows[1]["parent_id"] = json!(1);
        assert!(folders(&rows).is_err());
    }
}
