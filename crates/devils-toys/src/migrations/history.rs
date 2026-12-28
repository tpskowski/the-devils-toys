//! DCC message links can be backfilled only for an adjacent roll with one
//! unambiguous candidate. Do not infer links across players or rooms.
use super::add;
use anyhow::Result;
use rusqlite::{Connection, params};
use std::collections::HashMap;

pub(super) fn messages(db: &Connection) -> Result<()> {
    add(
        db,
        "messages",
        &[
            "dcc_skill_json TEXT",
            "dcc_attack_json TEXT",
            "dcc_cast_json TEXT",
            "save_check_json TEXT",
            "push_source_id INTEGER REFERENCES messages(id) ON DELETE SET NULL",
        ],
    )?;
    let columns = super::columns(db, "messages")?;
    if !columns.iter().any(|c| c == "mercurial_option") {
        let linked = columns.iter().any(|c| c == "mercurial_message_id");
        add(
            db,
            "messages",
            &[
                "mercurial_message_id INTEGER",
                "mercurial_effect_index INTEGER",
                "mercurial_option INTEGER NOT NULL DEFAULT 0",
                "mercurial_draft TEXT",
            ],
        )?;
        db.execute_batch("DROP INDEX IF EXISTS mercurial_chat_roll;
      CREATE UNIQUE INDEX mercurial_chat_roll ON messages(mercurial_message_id, mercurial_effect_index, mercurial_option) WHERE mercurial_message_id IS NOT NULL;")?;
        backfill(db, linked)?;
    }
    if add(
        db,
        "messages",
        &[
            "mercurial_target TEXT NOT NULL DEFAULT ''",
            "mercurial_result_json TEXT",
        ],
    )?
    .contains("mercurial_target")
    {
        db.execute_batch("DROP INDEX IF EXISTS mercurial_chat_roll;
      CREATE UNIQUE INDEX mercurial_chat_roll ON messages(mercurial_message_id, mercurial_effect_index, mercurial_option, mercurial_target) WHERE mercurial_message_id IS NOT NULL;
      CREATE UNIQUE INDEX mercurial_dialog_roll ON messages(room_id, account_id, mercurial_draft, mercurial_effect_index, mercurial_option, mercurial_target) WHERE mercurial_draft IS NOT NULL AND mercurial_result_json IS NOT NULL;")?;
    }
    add(
        db,
        "messages",
        &["matching_result_json TEXT", "dice_pair_json TEXT"],
    )?;
    if add(db, "messages", &["roll_class TEXT"])?.contains("roll_class") {
        // Only classify old public rolls with the exact matching face and
        // legacy message template. Other systems and hand-typed chat stay as is.
        db.execute_batch("UPDATE messages SET roll_class = 'crit'
          WHERE kind = 'roll' AND room_id IN (SELECT id FROM rooms WHERE system = 'boy-problems')
          AND detail IN ('[2]', '[3]', '[4]', '[5]')
          AND body LIKE '% · 1d6 → ' || substr(detail, 2, 1) || ' · Matched ' || substr(detail, 2, 1) || ' — Cut to the Feeling!%'")?;
    }
    Ok(())
}
fn backfill(db: &Connection, linked: bool) -> Result<()> {
    let mut q=db.prepare("SELECT id, room_id, account_id, body, detail, kind, mercurial_message_id FROM messages ORDER BY id")?;
    let mut history = q.query([])?;
    let mut seen = HashMap::new();
    let mut last = HashMap::new();
    let mut update=db.prepare("UPDATE messages SET mercurial_message_id=?, mercurial_effect_index=?, mercurial_option=? WHERE id=?")?;
    while let Some(row) = history.next()? {
        let (id, room, user) = (
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, i64>(2)?,
        );
        let previous = last.insert(room, id);
        if row.get_ref(5)?.as_str()? != "roll" {
            continue;
        }
        let body = row.get_ref(3)?.as_str()?;
        let detail = row.get_ref(4)?.as_str_or_null()?.unwrap_or_default();
        let label = body.split(" → ").next().unwrap_or_default();
        let reminder = detail
            .split('\n')
            .find_map(|line| line.strip_prefix("Mercurial magic: "));
        let key = |spell: &str, effect: &str| (room, user, spell.to_owned(), effect.to_owned());
        if let (Some(text), Some((_, spell))) = (reminder, label.split_once(" casts ")) {
            for (index, desc) in text.split(" · ").enumerate() {
                seen.entry(key(spell, desc.split('.').next().unwrap_or_default()))
                    .and_modify(|candidate| *candidate = None)
                    .or_insert(Some((id, index)));
            }
        } else if body.ends_with(" · Mercurial magic") {
            let mut tokens = label.split(" · ");
            let (Some(spell), Some(effect)) = (tokens.next(), tokens.next()) else {
                continue;
            };
            let option = (detail.starts_with("Fortitude (") || detail.starts_with("Damage ("))
                && matches!(
                    effect,
                    "Rain of frogs" | "Gibbering allies" | "Siphon magic"
                );
            let current = row.get::<_, Option<i64>>(6)?;
            if linked {
                if current.is_some() && option {
                    db.execute("UPDATE messages SET mercurial_option=1 WHERE id=?", [id])?;
                }
            } else if let Some(Some((parent, position))) = seen.get(&key(spell, effect))
                && Some(*parent) == previous
                && current.is_none_or(|n| n == *parent)
            {
                update.execute(params![parent, *position as i64, option, id])?;
            }
        }
    }
    Ok(())
}
