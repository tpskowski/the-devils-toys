use super::*;
use crate::uploads;
use std::path::Path;

pub struct Proof {
    pub digest: String,
    pub mime: &'static str,
    pub valid: bool,
}
impl Proof {
    fn read(file: &Path, key: &str) -> Result<Self> {
        let mime = match ext(key).to_ascii_lowercase().as_str() {
            ".png" => "image/png",
            ".jpg" | ".jpeg" => "image/jpeg",
            ".webp" => "image/webp",
            ".md" => "text/markdown",
            ".mp3" => "audio/mpeg",
            _ => "",
        };
        let valid = match mime {
            "audio/mpeg" => audio::mp3(file),
            "text/markdown" => uploads::markdown(file),
            _ => uploads::signature(file, mime),
        };
        Ok(Self {
            digest: devils_archives::digest(file)?,
            mime,
            valid,
        })
    }
}
impl Source {
    // The original importer accepts a stage with invalid signatures and
    // refuses only if those files are selected. Keep review and retry usable.
    pub fn proofs(&self, c: &Campaign) -> Result<HashMap<String, Proof>> {
        let mut proofs = HashMap::new();
        for key in c.media.iter().filter_map(|v| v["path"].as_str()).chain(
            c.hirelings
                .iter()
                .chain(&c.assets)
                .filter_map(|v| v["portrait"].as_str()),
        ) {
            if !proofs.contains_key(key) {
                ensure!(self.has(key), "Unknown campaign upload.");
                proofs.insert(key.into(), Proof::read(&self.dir.join(key), key)?);
            }
        }
        Ok(proofs)
    }
    pub(super) fn media(&self, c: &mut Campaign) -> Result<()> {
        for (folder, category) in [
            ("maps", "map"),
            ("scenes", "scene"),
            ("references", "reference"),
            ("audio", "audio"),
        ] {
            let files = self.files(folder);
            let path = format!("{folder}/index.json");
            let index = if self.has(&path) {
                self.json(&path, "media", &format!("the {folder} listing"))?
            } else {
                json!({"files":[]})
            };
            let entries = list(&index["files"]);
            let listed = entries
                .iter()
                .map(|v| (text(&v["file"]), v))
                .collect::<HashMap<_, _>>();
            ensure!(
                entries.len() == listed.len(),
                "The campaign's {path} names the same file twice."
            );
            let held = files.iter().copied().collect::<HashSet<_>>();
            let mut order = vec![];
            for v in entries {
                let file = text(&v["file"]);
                ensure!(
                    held.contains(file),
                    "The campaign's {path} names \"{file}\", which the folder does not hold."
                );
                order.push(file)
            }
            order.extend(files.into_iter().filter(|name| !listed.contains_key(name)));
            for (i, name) in order.into_iter().enumerate() {
                let item = listed.get(name).copied().unwrap_or(&Value::Null);
                let display = item["name"]
                    .as_str()
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| display(name));
                let path = format!("{folder}/{name}");
                let mut row = json!({"path":path,"folder":folder,"category":category,"filename":name,"displayName":display,"sortOrder":i,"bytes":self.index.entries[&path],"markdown":ext(name).eq_ignore_ascii_case(".md")});
                let keys = ["artist", "title", "album"];
                if keys.iter().any(|k| !text(&item[*k]).is_empty()) {
                    row["tags"] = api::select(item, &keys)
                }
                c.media.push(row)
            }
        }
        let audio = c
            .media
            .iter()
            .filter(|r| r["category"] == "audio")
            .map(|v| text(&v["path"]))
            .collect::<HashSet<_>>();
        for name in self.files("playlists") {
            let path = format!("playlists/{name}");
            let v = self.json(&path, "playlists", "the playlist")?;
            for track in list(&v["tracks"]).iter().map(text) {
                ensure!(
                    audio.contains(track),
                    "The campaign's {path} names \"{track}\", which the bundle does not contain."
                );
            }
            c.playlists.push(json!({"path":path,"name":v["name"],"sortOrder":v["sortOrder"],"tracks":v["tracks"]}))
        }
        let col = api::collator();
        c.playlists.sort_by(|a, b| {
            n(&a["sortOrder"])
                .cmp(&n(&b["sortOrder"]))
                .then_with(|| col.compare(text(&a["name"]), text(&b["name"])))
        });
        Ok(())
    }
    pub(super) fn portraits(
        &self,
        folder: &str,
        people: &mut [Value],
        warnings: &mut Vec<String>,
    ) -> Result<()> {
        let files = self.files(folder);
        let mut named = HashSet::new();
        let held = files
            .iter()
            .map(|f| format!("{folder}/{f}"))
            .collect::<HashSet<_>>();
        for person in people {
            if let Some(photo) = person["portrait"].as_str() {
                ensure!(
                    held.contains(photo),
                    "The campaign names \"{photo}\", which the bundle does not contain."
                );
                named.insert(photo.to_owned());
                person["portraitBytes"] = json!(self.index.entries[photo]);
            }
        }
        for f in files {
            let key = format!("{folder}/{f}");
            if !ext(f).eq_ignore_ascii_case(".json") && !named.contains(&key) {
                warnings.push(format!(
                    "{key} is not named as a portrait, so nothing imports it."
                ))
            }
        }
        Ok(())
    }
}
