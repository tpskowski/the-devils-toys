use super::*;
use storage::{Decision, media_state};

impl Writer {
    pub(super) fn media(
        &mut self,
        g: &Game,
        job: &Job,
        files: &mut uploads::Batch,
        storage: &Storage,
        policy: Policy,
    ) -> Result<()> {
        let counts = &mut self.report.media;
        // Preserve the insertion order in room_import_entries. The original
        // writer recorded unchanged files before publishing any new ones.
        let pairs = job.campaign.media.iter().zip(&storage.media);
        let unchanged = pairs
            .clone()
            .filter(|(_, p)| p.decision == Decision::Unchanged);
        let rest = pairs.filter(|(_, p)| p.decision != Decision::Unchanged);
        for (entry, plan) in unchanged.chain(rest) {
            let path = text(&entry["path"]);
            let category = text(&entry["category"]);
            let name = text(&entry["displayName"]);
            let old = plan.existing.as_ref().unwrap_or(&Value::Null);
            let action = match plan.decision {
                Decision::Add => Policy::Add,
                Decision::Replace => Policy::Replace,
                Decision::Conflict => policy,
                Decision::Unchanged => Policy::Skip,
            };
            if action == Policy::Skip {
                let id = n(&old["id"]);
                self.media.insert(path.into(), id);
                if plan.decision == Decision::Unchanged {
                    self.ledger.record(
                        "media",
                        path,
                        id,
                        &plan.source,
                        &media_state(text(&old["stored_name"]), text(&old["display_name"])),
                    );
                    counts.unchanged += 1;
                } else {
                    counts.skipped += 1
                }
                continue;
            }
            let photo = job.proofs.get(path).context("Missing upload")?;
            let source = job.stage.directory.join("files").join(path);
            let stored = files.add(
                &source,
                &ext(path).trim_start_matches('.').to_ascii_lowercase(),
            )?;
            let size = n(&entry["bytes"]);
            let id = if action == Policy::Replace {
                let id = n(&old["id"]);
                files.remove(text(&old["stored_name"]))?;
                self.report.invalidate.push(id);
                g.db.execute("UPDATE media SET stored_name=?,mime_type=?,size=?,display_name=?,metadata_loaded=0 WHERE id=? AND room_id=?",params![stored,photo.mime,size,name,id,g.room()])?;
                id
            } else {
                let kind = if category == "map" { "scene" } else { category };
                let tags = &entry["tags"];
                g.db.execute("INSERT INTO media(room_id,uploaded_by,kind,category,filename,display_name,stored_name,artist,title,album,metadata_loaded,mime_type,size) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?)",params![g.room(),g.user.id,kind,category,text(&entry["filename"]),name,stored,tags["artist"].as_str(),tags["title"].as_str(),tags["album"].as_str(),photo.mime,size])?;
                g.db.last_insert_rowid()
            };
            counts.write(action == Policy::Replace);
            self.media.insert(path.into(), id);
            self.ledger
                .record("media", path, id, &plan.source, &media_state(&stored, name));
        }
        Ok(())
    }

    pub(super) fn playlists(&mut self, g: &Game, c: &Campaign, policy: Policy) -> Result<()> {
        if c.playlists.is_empty() {
            return Ok(());
        }
        let counts = &mut self.report.playlists;
        let existing = api::rows(
            g.db,
            "SELECT id,name FROM room_playlists WHERE room_id=?",
            [g.room()],
        )?
        .iter()
        .map(|r| (text(&r["name"]).to_lowercase(), n(&r["id"])))
        .collect::<HashMap<_, _>>();
        let next: i64 = g.db.query_row(
            "SELECT COALESCE(MAX(sort_order),-1)+1 FROM room_playlists WHERE room_id=?",
            [g.room()],
            |r| r.get(0),
        )?;
        let state = |id: i64| -> Result<Option<String>> {
            let Some(name) =
                g.db.query_row(
                    "SELECT name FROM room_playlists WHERE id=? AND room_id=?",
                    [id, g.room()],
                    |r| r.get::<_, String>(0),
                )
                .optional()?
            else {
                return Ok(None);
            };
            let tracks = api::rows(
                g.db,
                "SELECT media_id FROM room_playlist_tracks WHERE playlist_id=? ORDER BY sort_order",
                [id],
            )?
            .iter()
            .map(|v| v["media_id"].to_string())
            .collect::<Vec<_>>()
            .join(",");
            Ok(Some(digest(&[&name, &tracks])))
        };
        for playlist in &c.playlists {
            let path = text(&playlist["path"]);
            let name = text(&playlist["name"]);
            let tracks = api::strings(&playlist["tracks"]);
            let source = digest(&[name, &tracks.join(",")]);
            let decision = self.ledger.verdict("playlists", path, &source, state)?;
            let (matched, action) = match decision {
                Verdict::Unchanged(id) => {
                    self.ledger.record(
                        "playlists",
                        path,
                        id,
                        &source,
                        &state(id)?.context("Missing playlist")?,
                    );
                    counts.unchanged += 1;
                    continue;
                }
                Verdict::Updatable(id) => (Some(id), Policy::Replace),
                _ => (existing.get(&name.to_lowercase()).copied(), policy),
            };
            let id = match (matched, action) {
                (Some(_), Policy::Skip) => {
                    counts.skipped += 1;
                    continue;
                }
                (Some(id), Policy::Replace) => {
                    g.db.execute(
                        "UPDATE room_playlists SET name=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        params![name, id],
                    )?;
                    g.db.execute("DELETE FROM room_playlist_tracks WHERE playlist_id=?", [id])?;
                    counts.replaced += 1;
                    id
                }
                _ => {
                    g.db.execute(
                        "INSERT INTO room_playlists(room_id,name,sort_order) VALUES(?,?,?)",
                        params![g.room(), name, next + n(&playlist["sortOrder"])],
                    )?;
                    counts.added += 1;
                    g.db.last_insert_rowid()
                }
            };
            for (order, media) in tracks.iter().filter_map(|k| self.media.get(k)).enumerate() {
                g.db.execute("INSERT OR IGNORE INTO room_playlist_tracks(playlist_id,media_id,sort_order) VALUES(?,?,?)",params![id,media,order as i64])?;
            }
            self.ledger.record(
                "playlists",
                path,
                id,
                &source,
                &state(id)?.context("Missing playlist")?,
            );
        }
        Ok(())
    }
}
