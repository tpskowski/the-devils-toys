use super::*;
use devils_rules::wiki::safe_name;

impl Report {
    pub(super) fn scan(&mut self, source: &mut Source, caps: &Caps, prefix: &str) -> Result<()> {
        let mut files =
            fs::read_dir(source.dir.join(prefix))?.collect::<std::io::Result<Vec<_>>>()?;
        files.sort_by_key(|f| f.file_name());
        for file in files {
            let key = format!(
                "{prefix}{}",
                file.file_name()
                    .into_string()
                    .map_err(|_| anyhow::anyhow!("Non-UTF8 file name."))?
            );
            let kind = file.file_type()?;
            if kind.is_symlink() {
                self.fail(&key, "Symbolic links are not allowed.");
                continue;
            }
            if prefix.starts_with("wiki/") {
                let depth = key.split('/').count() - 1;
                if depth > if kind.is_dir() { 4 } else { 5 } || !key.split('/').all(safe_name) {
                    self.fail(&key, "Unsafe or over-deep wiki path.");
                    continue;
                }
                if kind.is_file()
                    && key != "wiki/index.json"
                    && !ext(&key).eq_ignore_ascii_case(".md")
                {
                    self.fail(&key, "Expected Markdown, only wiki/index.json may be JSON.");
                    continue;
                }
            }
            if kind.is_dir() {
                if prefix.is_empty() && !inventory::FOLDERS.contains(&key.as_str()) {
                    self.fail(&key, "Unknown campaign folder.");
                } else if !prefix.is_empty() && !prefix.starts_with("wiki/") {
                    self.fail(&key, "Only Wiki pages may be nested.");
                } else {
                    self.scan(source, caps, &format!("{key}/"))?;
                }
                continue;
            }
            if !kind.is_file() {
                self.fail(&key, "Expected a regular file.");
                continue;
            }
            let size = file.metadata()?.len();
            if let Err(e) = source.index.add(caps, &key, size) {
                self.fail(&key, e);
                if source.index.bytes > caps.archive.bytes
                    || source.index.entries.len() >= caps.archive.entries
                {
                    anyhow::bail!("Source exceeds the default server limits.");
                }
                source.index.entries.remove(&key);
                continue;
            }
            let path = file.path();
            let extension = ext(&key).to_ascii_lowercase();
            let valid = match extension.as_str() {
                ".png" => uploads::signature(&path, "image/png"),
                ".jpg" | ".jpeg" => uploads::signature(&path, "image/jpeg"),
                ".webp" => uploads::signature(&path, "image/webp"),
                ".mp3" => audio::mp3(&path),
                ".md" => {
                    if !uploads::markdown(&path) {
                        self.fail(&key, "Expected UTF-8 without NUL bytes.")
                    }
                    true
                }
                _ => true,
            };
            if !valid {
                self.fail(&key, format!("File signature does not match {extension}."))
            }
        }
        Ok(())
    }
    fn calendar(&mut self, key: &str, v: &Value) {
        for event in list(&v["events"]) {
            for k in ["durationDays", "intervalDays"] {
                if let Some(n) = event.get(k)
                    && !n.as_i64().is_some_and(|x| (1..=400).contains(&x))
                {
                    self.fail(key, format!("Invalid {k}."));
                }
            }
            if event.get("hidden").is_some_and(|v| !v.is_boolean()) {
                self.fail(key, "Event hidden must be a boolean.");
            }
        }
        let segments = v["segmentsPerDay"]
            .as_i64()
            .unwrap_or_else(|| list(&v["segmentNames"]).len().max(1) as i64);
        if n(&v["month"]) >= list(&v["monthNames"]).len() as i64 {
            self.note(key, "The month wraps to fit monthNames.")
        }
        if n(&v["day"]) > n(&v["daysPerMonth"]) {
            self.note(key, "The day is clamped to daysPerMonth.")
        }
        if n(&v["segment"]) >= segments {
            self.note(key, "The segment wraps to fit segmentsPerDay.")
        }
    }
    fn room(&mut self, key: &str, v: &Value, manifest: &Value) {
        if v.get("groupState").is_some() || v.get("systemConfiguration").is_some() {
            if manifest["system"] == "*" || !manifest["system"].is_string() {
                self.fail(key, "Group state and configuration require a named system.")
            }
            if n(&manifest["bundleVersion"]) < 3 {
                self.fail(
                    key,
                    "Group state and configuration require bundleVersion 3 or later.",
                )
            }
            if n(&manifest["bundleVersion"]) < 4
                && v["groupState"]
                    .as_object()
                    .is_some_and(|m| m.keys().any(|s| s.starts_with("$director.")))
            {
                self.fail(key, "Director group values require bundleVersion 4.");
            }
        }
        for field in ["theme", "dice3dTheme"] {
            if let Some(t) = v[field].as_str()
                && !matches!(
                    t,
                    "heroic" | "digital" | "used" | "grim" | "shinji" | "production-type"
                )
                && !(field == "dice3dTheme" && t == "room")
            {
                self.note(key,format!("The {field} value {t:?} needs a matching installation or it will be ignored."));
            }
        }
    }
    pub(super) fn documents(&mut self, s: &Source, system: Option<&System>) -> Result<()> {
        let mut manifest = Value::Null;
        let mut portraits = HashSet::new();
        if !s.has("manifest.json") {
            self.note(
                "manifest.json",
                "Absent. The ZIP name supplies the campaign name and ID.",
            );
        }
        // BTree order visits manifest.json before room.json.
        for key in s.index.entries.keys() {
            if !ext(key).eq_ignore_ascii_case(".json") {
                continue;
            }
            let (folder, name) = key.split_once('/').unwrap_or(("", key));
            let part = match (folder, name) {
                ("", "manifest.json") => "manifest",
                ("", "room.json") => "room",
                ("", "calendar.json") => "calendar",
                ("maps" | "scenes" | "references" | "audio", "index.json") => "media",
                ("items" | "wiki", "index.json") => folder,
                ("items", _) => {
                    self.note(
                        key,
                        "Gear belongs in items/index.json. This file will be ignored.",
                    );
                    continue;
                }
                ("npcs" | "characters", _) => folder,
                (_, "index.json") => {
                    self.note(key, "Ignored index.");
                    continue;
                }
                _ => folder,
            };
            let raw: Value = match serde_json::from_str(&s.read(key)?) {
                Ok(json) => json,
                Err(e) => {
                    self.fail(key, e);
                    continue;
                }
            };
            if part == "calendar" {
                self.calendar(key, &raw)
            } else if part == "room" {
                self.room(key, &raw, &manifest);
            }
            let body = match schema::parse(part, raw) {
                Ok(v) => v,
                Err(e) => {
                    self.fail(key, e);
                    continue;
                }
            };
            if let Some(system) = system {
                system.validate(self, key, part, &body)
            }
            match part {
                "manifest" => {
                    if n(&body["bundleVersion"]) > 4 {
                        self.fail(key, "Unsupported bundleVersion. Expected 1 to 4.")
                    }
                    self.stem = body["campaignId"].as_str().map(str::to_owned);
                    manifest = body
                }
                "hirelings" | "assets" => {
                    if let Some(p) = body["portrait"].as_str() {
                        portraits.insert(p.to_owned());
                        if !s.has(p)
                            || !p.starts_with(&format!("{folder}/"))
                            || ext(p).eq_ignore_ascii_case(".json")
                        {
                            self.fail(key, format!("Missing portrait {p:?} in {folder}."));
                        }
                    }
                }
                _ => self.references(s, key, part, &body),
            }
        }
        for k in s
            .index
            .entries
            .keys()
            .filter(|k| k.starts_with("hirelings/") || k.starts_with("assets/"))
        {
            if !ext(k).eq_ignore_ascii_case(".json") && !portraits.contains(k) {
                self.note(
                    k,
                    "This portrait has no matching entry and will be skipped.",
                );
            }
        }
        Ok(())
    }
}
