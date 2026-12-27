use super::*;
impl Source {
    pub(super) fn wiki(&self, c: &mut Campaign) -> Result<()> {
        let mut index = if self.has("wiki/index.json") {
            self.json("wiki/index.json", "wiki", "the wiki listing")?
        } else {
            json!({"files":[],"folders":[]})
        };
        c.folders = serde_json::from_value(index["folders"].take())?;
        let files = self.files("wiki");
        let held = files.iter().copied().collect::<HashSet<_>>();
        let listed = list(&index["files"]);
        let entries = listed
            .iter()
            .map(|v| (text(&v["file"]), v))
            .collect::<HashMap<_, _>>();
        ensure!(
            listed.len() == entries.len(),
            "The campaign's wiki/index.json names a file twice."
        );
        let safe = |path: &str, max| {
            path.split('/').count() <= max && path.split('/').all(devils_rules::wiki::safe_name)
        };
        for f in listed {
            let name = text(&f["file"]);
            ensure!(
                safe(name, 5),
                "The campaign's wiki/index.json names an unsafe or over-deep file \"{name}\"."
            );
            ensure!(
                held.contains(name),
                "The campaign's wiki/index.json names \"{name}\", which the wiki does not hold."
            );
        }
        let folders = c
            .folders
            .iter()
            .map(|v| text(&v["path"]))
            .collect::<HashSet<_>>();
        ensure!(
            folders.len() == c.folders.len(),
            "The campaign's wiki/index.json names a folder twice."
        );
        for path in c.folders.iter().map(|v| text(&v["path"])) {
            ensure!(
                safe(path, 4),
                "The campaign's wiki/index.json names an unsafe or over-deep folder \"{path}\"."
            );
        }
        let mut used = HashSet::new();
        let maps = c
            .media
            .iter()
            .filter(|r| r["category"] == "map")
            .map(|v| text(&v["path"]))
            .collect::<HashSet<_>>();
        for f in listed {
            if let Some(map) = f["map"].as_str() {
                ensure!(
                    maps.contains(map),
                    "The campaign's wiki/index.json binds \"{}\" to \"{map}\", which is not a map in the campaign.",
                    text(&f["file"])
                );
                ensure!(
                    used.insert(map),
                    "The campaign's wiki/index.json binds more than one page to the same map."
                );
            }
        }
        for file in files {
            let path = format!("wiki/{file}");
            let entry = entries.get(file).copied().unwrap_or(&Value::Null);
            let mut page = json!({"path":path,"title":entry["title"],"markdown":self.read(&path)?,"sortOrder":n(&entry["sortOrder"]),"visible":entry["visible"]==true});
            if entry["map"].is_string() {
                page["map"] = entry["map"].clone()
            }
            c.pages.push(page);
        }
        Ok(())
    }
}
impl Campaign {
    pub fn titles(&mut self, g: &Game) -> Result<()> {
        for page in &mut self.pages {
            if page["title"].is_null() {
                let title = json!(crate::markdown::title(g.registry, &page["markdown"])?);
                page["title"] = if text(&title).is_empty() {
                    json!(display(text(&page["path"]).trim_start_matches("wiki/")))
                } else {
                    title
                };
            }
        }
        Ok(())
    }
}
