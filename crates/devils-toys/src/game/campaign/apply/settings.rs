use super::*;

impl Writer {
    pub(super) fn settings(&mut self, g: &Game, c: &Campaign) -> Result<()> {
        let taken = &mut self.report.room;
        let room = &c.room;
        if let Some(state) = room["groupState"].as_object() {
            let mut previous = api::rows(
                g.db,
                "SELECT group_json FROM room_state WHERE room_id=?",
                [g.room()],
            )?
            .first()
            .map(|v| object(&v["group_json"]))
            .unwrap_or_else(|| json!({}));
            let before = wire::compact(&previous);
            let map = previous.as_object_mut().context("Expected group fields")?;
            map.extend(state.clone());
            map.shift_remove("__proto__");
            let merged = wire::compact(&previous);
            if merged.encode_utf16().count() > 250000 {
                return Err(bad("Group data is too large."));
            }
            if merged != before {
                g.db.execute("INSERT INTO room_state(room_id,group_json,group_revision) VALUES(?,?,1) ON CONFLICT(room_id) DO UPDATE SET group_json=excluded.group_json, group_revision=room_state.group_revision+1, updated_at=CURRENT_TIMESTAMP",params![g.room(),merged])?;
                taken.push(GROUP.into());
            }
        }
        if let Some(value) = &c.calendar {
            // Restoring a snapshot advances the destination's optimistic
            // revision, regardless of what version the source had reached.
            let current = g.db.query_row(
                "SELECT calendar_json FROM rooms WHERE id=?",
                [g.room()],
                |row| row.get::<_, Option<String>>(0),
            )?;
            let mut calendar = value.clone();
            calendar["revision"] =
                json!(devils_rules::calendar::Calendar::read(current.as_deref()).revision + 1);
            g.db.execute(
                "UPDATE rooms SET calendar_json=?,calendar_enabled=1 WHERE id=?",
                params![wire::compact(&calendar), g.room()],
            )?;
            taken.push("calendar taken from the campaign".into());
        }
        if let Some(name) = room["name"].as_str() {
            g.db.execute(
                "UPDATE rooms SET name=? WHERE id=?",
                params![name, g.room()],
            )?;
            taken.push(format!("renamed to \"{name}\""));
        }
        if let Some(theme) = room["theme"].as_str().filter(|s| !s.is_empty()) {
            g.db.execute(
                "UPDATE rooms SET theme=? WHERE id=?",
                params![theme, g.room()],
            )?;
            taken.push(format!("theme set to {theme}"));
        }
        for (k, col, label) in [
            ("calendarEnabled", "calendar_enabled", "calendar"),
            ("musicEnabled", "music_enabled", "music"),
            ("mapNotationEnabled", "map_notation_enabled", "map notation"),
            ("wikiEnabled", "wiki_enabled", "wiki"),
            (
                "characterWizardOnEntry",
                "character_wizard_on_entry",
                "character wizard on entry",
            ),
            ("dice3dEnabled", "dice_3d_enabled", "3D dice"),
        ] {
            if let Some(on) = room[k].as_bool() {
                g.db.execute(
                    &format!("UPDATE rooms SET {col}=? WHERE id=?"),
                    params![on, g.room()],
                )?;
                taken.push(format!("{label} {}", if on { "on" } else { "off" }));
            }
        }
        if let Some(dice) = room["dice3dTheme"].as_str() {
            g.db.execute(
                "UPDATE rooms SET dice_3d_theme=? WHERE id=?",
                params![dice, g.room()],
            )?;
            taken.push(format!("dice theme set to {dice}"));
        }
        Ok(())
    }
}
