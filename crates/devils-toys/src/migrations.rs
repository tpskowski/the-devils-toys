//! Match the on-disk schema by inspecting actual columns and constraints.
//! An independent SQLite lock coordinates with the existing Node servers.
//! Hold a single write transaction across upgrades, including data backfills.
mod history;
mod legacy;
use crate::{
    files::Paths,
    store::{DB, connect},
};
use anyhow::{Context, Result, ensure};
use devils_rules::{
    room_slug,
    tables::{Table, serialize_set},
};
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Deserialize;
use std::{collections::HashSet, time::Duration};

const BASE: &str = include_str!(concat!(env!("OUT_DIR"), "/baseSchema.sql"));
const PRIVATE_ROLLS: &str = include_str!(concat!(env!("OUT_DIR"), "/privateRollColumns.sql"));
const ROOMS: &str = include_str!(concat!(env!("OUT_DIR"), "/roomsColumns.sql"));
const CHARACTERS: &str = include_str!(concat!(env!("OUT_DIR"), "/charactersColumns.sql"));
const WIKI_FOLDERS: &str = include_str!(concat!(env!("OUT_DIR"), "/wikiFolderColumns.sql"));
const COMBATANTS: &str = include_str!(concat!(env!("OUT_DIR"), "/encounterCombatantColumns.sql"));
#[derive(Deserialize)]
struct Seed {
    themes: Vec<(String, String)>,
    dice: Vec<String>,
    tags: Vec<(String, String)>,
    systems: Vec<(String, String)>,
}

pub fn open(paths: &Paths) -> Result<Connection> {
    let mut lock = connect(&paths.data("migration-lock.sqlite")?)?;
    lock.busy_timeout(Duration::from_secs(30))?;
    let _lease = lock.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut db = connect(&paths.data(DB)?)?;
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF;")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    migrate(&tx).context("Database upgrade rolled back")?;
    crate::systems::swap::recover(paths, &tx)?;
    crate::uploads::recover(paths, &tx)?;
    crate::game::campaign::recover(paths, &tx)?;
    tx.commit()?;
    db.pragma_update(None, "foreign_keys", true)?;
    Ok(db)
}
fn schema(db: &Connection, table: &str) -> Result<String> {
    Ok(db
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
            [table],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or_default())
}
fn columns(db: &Connection, table: &str) -> Result<Vec<String>> {
    let mut q = db.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid")?;
    Ok(q.query_map([table], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}
/// Tables and column definitions passed here are program literals, never data.
fn add(db: &Connection, table: &str, definitions: &[&str]) -> Result<HashSet<String>> {
    let present = columns(db, table)?;
    let mut changed = HashSet::new();
    for sql in definitions {
        let column = sql.split_once(' ').context("Missing column type")?.0;
        if !present.iter().any(|s| s == column) {
            db.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {sql}"))?;
            changed.insert(column.to_owned());
        }
    }
    Ok(changed)
}
fn table_ddl(name: &str) -> Result<&'static str> {
    let pattern = format!("CREATE TABLE IF NOT EXISTS {name} (");
    let rest = BASE.split_once(&pattern).context("Missing base table")?.1;
    Ok(rest.split_once("\n  );").context("Malformed base table")?.0)
}
fn swap(db: &Connection, name: &str) -> Result<()> {
    db.execute_batch(&format!(
        "DROP TABLE {name};ALTER TABLE {name}_rebuilt RENAME TO {name};"
    ))?;
    Ok(())
}
fn rebuild(
    db: &Connection,
    table: &str,
    definition: &str,
    source: impl Fn(&str) -> String,
) -> Result<()> {
    // The reference private-roll migration closes the column list inline.
    // Preserve its exact sqlite_master SQL when upgrading old directories.
    let end = if table == "private_rolls" {
        ""
    } else {
        "\n    "
    };
    db.execute_batch(&format!("CREATE TABLE {table}_rebuilt ({definition}{end})"))?;
    let old = columns(db, table)?;
    // Intersect against the trusted destination, never interpolate old SQL.
    let names = columns(db, &format!("{table}_rebuilt"))?
        .into_iter()
        .filter(|c| old.contains(c))
        .collect::<Vec<_>>();
    let values = names
        .iter()
        .map(|column| source(column))
        .collect::<Vec<_>>();
    db.execute_batch(&format!(
        "INSERT INTO {table}_rebuilt ({}) SELECT {} FROM {table}",
        names.join(","),
        values.join(",")
    ))?;
    swap(db, table)
}
fn registry(db: &Connection, seed: &Seed) -> Result<()> {
    for (id, name) in &seed.systems {
        db.execute("INSERT INTO systems (id,name,origin) VALUES(?,?,'builtin') ON CONFLICT(id) DO UPDATE SET name=excluded.name,origin='builtin',updated_at=CURRENT_TIMESTAMP",params![id,name])?;
    }
    let builtin = db
        .prepare("SELECT id FROM systems WHERE origin='builtin'")?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for id in builtin {
        if !seed.systems.iter().any(|s| s.0 == id) {
            db.execute(
                "UPDATE systems SET origin='installed',updated_at=CURRENT_TIMESTAMP WHERE id=?",
                [id],
            )?;
        }
    }
    db.execute_batch("INSERT OR IGNORE INTO systems (id,name,origin,retired) SELECT system,system,'installed',1 FROM (SELECT DISTINCT system FROM rooms UNION SELECT DISTINCT system FROM characters)")?;
    let rooms = schema(db, "rooms")?;
    let system = Regex::new(r"(?i)system\s+TEXT[^,]*REFERENCES\s+systems")?;
    if Regex::new(r"(?i)CHECK\s*\(\s*system\s+IN")?.is_match(&rooms)
        || !system.is_match(&rooms)
        || !Regex::new(r"(?i)\btheme\s+TEXT[^,]*REFERENCES\s+themes")?.is_match(&rooms)
        || !Regex::new(r"(?i)dice_3d_theme\s+TEXT[^,]*REFERENCES\s+dice_themes")?.is_match(&rooms)
    {
        rebuild(db, "rooms", ROOMS, str::to_owned)?;
        for (old, new) in &seed.themes {
            db.execute("UPDATE rooms SET theme=? WHERE theme=?", params![new, old])?;
        }
        for id in &seed.dice {
            db.execute(
                "UPDATE rooms SET dice_3d_theme='room' WHERE dice_3d_theme=?",
                [id],
            )?;
        }
    }
    add(db, "rooms", &["slug TEXT"])?;
    db.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS rooms_slug ON rooms(slug)")?;
    let missing = db
        .prepare("SELECT id,name FROM rooms WHERE slug IS NULL ORDER BY id")?
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (id, name) in missing {
        db.execute(
            "UPDATE rooms SET slug=? WHERE id=?",
            params![available_slug(db, &name)?, id],
        )?;
    }
    let characters = schema(db, "characters")?;
    // A stale creation request must never identify a replacement sheet.
    if !system.is_match(&characters) || !Regex::new(r"(?i)\bAUTOINCREMENT\b")?.is_match(&characters)
    {
        rebuild(db, "characters", CHARACTERS, str::to_owned)?;
    }
    Ok(())
}
pub fn available_slug(db: &Connection, name: &str) -> Result<String> {
    let base = room_slug(name);
    let mut slug = base.clone();
    let mut exists = db.prepare_cached("SELECT 1 FROM rooms WHERE slug=?")?;
    for suffix in 2u64.. {
        if !exists.exists([&slug])? {
            break;
        }
        slug = format!("{base}-{suffix}");
    }
    Ok(slug)
}
fn wiki(db: &Connection) -> Result<()> {
    if !Regex::new(r"(?i)parent_id\s+INTEGER\s+REFERENCES\s+wiki_folders\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE")?.is_match(&schema(db,"wiki_folders")?){
   rebuild(db,"wiki_folders",WIKI_FOLDERS,str::to_owned)?;
 }
    add(
        db,
        "wiki_mentions",
        &[
            "item_id TEXT",
            "room_item_id INTEGER REFERENCES room_items(id) ON DELETE CASCADE",
        ],
    )?;
    if !schema(db, "wiki_mentions")?.contains("kind = 'item' AND item_id IS NOT NULL") {
        rebuild(db, "wiki_mentions", table_ddl("wiki_mentions")?, |col| {
            if col == "item_id" {
                "CASE WHEN kind = 'item' THEN (SELECT item_id FROM room_items WHERE id = room_item_id) END".into()
            } else {
                col.to_owned()
            }
        })?;
    }
    db.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS wiki_folders_name ON wiki_folders(room_id, COALESCE(parent_id,0), name COLLATE NOCASE);
   CREATE INDEX IF NOT EXISTS wiki_mentions_character ON wiki_mentions(character_id) WHERE character_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS wiki_mentions_npc ON wiki_mentions(npc_id) WHERE npc_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS wiki_mentions_hireling ON wiki_mentions(hireling_id) WHERE hireling_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS wiki_mentions_media ON wiki_mentions(media_id) WHERE media_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS wiki_mentions_room_item ON wiki_mentions(room_item_id) WHERE room_item_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS wiki_mentions_item ON wiki_mentions (item_id) WHERE item_id IS NOT NULL;
   CREATE INDEX IF NOT EXISTS wiki_mentions_page_target ON wiki_mentions(target_page_id) WHERE target_page_id IS NOT NULL;")?;
    Ok(())
}
fn tables(db: &Connection, seed: &Seed) -> Result<()> {
    add(db, "table_sets", &["tags_json TEXT NOT NULL DEFAULT '[]'"])?;
    let cols = columns(db, "table_sets")?;
    if cols.iter().any(|s| s == "tables_json") {
        let backup = if cols.iter().any(|s| s == "migration_markdown") {
            "migration_markdown"
        } else {
            "NULL"
        };
        db.execute_batch(&format!(
            "CREATE TABLE table_sets_rebuilt ({})",
            table_ddl("table_sets")?
        ))?;
        {
            let mut q = db.prepare(&format!(
                "SELECT id,name,tables_json,{backup} FROM table_sets"
            ))?;
            let mut rows = q.query([])?;
            let mut insert=db.prepare("INSERT INTO table_sets_rebuilt(id,name,markdown,tags_json,created_by,created_at,updated_at)
      SELECT id,name,?,tags_json,created_by,created_at,updated_at FROM table_sets WHERE id=?")?;
            while let Some(row) = rows.next()? {
                let markdown = if let Some(text) = row.get::<_, Option<String>>(3)? {
                    text
                } else {
                    let doc: serde_json::Value = serde_json::from_str(&row.get::<_, String>(2)?)?;
                    let tables: Vec<Table> = if doc["tables"].is_null() {
                        Vec::new()
                    } else {
                        serde_json::from_value(doc["tables"].clone())?
                    };
                    serialize_set(&tables, Some(&row.get::<_, String>(1)?))
                };
                insert.execute(params![markdown, row.get::<_, i64>(0)?])?;
            }
        }
        swap(db, "table_sets")?;
    }
    for (i, (slug, label)) in seed.tags.iter().enumerate() {
        db.execute(
            "INSERT OR IGNORE INTO table_tags(slug,label,builtin,sort_order) VALUES (?,?,1,?)",
            params![slug, label, i as i64],
        )?;
        db.execute(
            "UPDATE table_tags SET sort_order=? WHERE slug=? AND sort_order<>?",
            params![i as i64, slug, i as i64],
        )?;
    }
    db.execute(
        "UPDATE table_tags SET sort_order=sort_order+?1 WHERE builtin=0 AND sort_order<?1",
        [seed.tags.len() as i64],
    )?;
    Ok(())
}
fn migrate(db: &Connection) -> Result<()> {
    let seed: Seed = serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/seed.json")))?;
    ensure!(!seed.tags.is_empty(), "Missing table tag seed");
    db.execute_batch(BASE)?;
    // Capture this before the rebuild adds the new column. Existing nulls
    // can be deliberate and must never cause a second inference on restart.
    let infer_origins = !columns(db, "characters")?
        .iter()
        .any(|c| c == "origin_room_id");
    registry(db, &seed)?;
    // A push or a client-side clear cursor may outlive the last roll.
    // The surrounding migration transaction also protects this rebuild.
    for table in ["rooms", "memberships"] {
        add(
            db,
            table,
            &["private_rolls_cleared_through INTEGER NOT NULL DEFAULT 0"],
        )?;
    }
    if !Regex::new(r"(?i)\bAUTOINCREMENT\b")?.is_match(&schema(db, "private_rolls")?) {
        rebuild(db, "private_rolls", PRIVATE_ROLLS, str::to_owned)?;
    }
    db.execute_batch(
        "CREATE INDEX IF NOT EXISTS private_rolls_room ON private_rolls (room_id, id)",
    )?;
    history::messages(db)?;
    add(
        db,
        "core_roulette_outcomes",
        &["heat_bullets INTEGER NOT NULL DEFAULT 0"],
    )?;
    if add(
        db,
        "accounts",
        &["account_role TEXT NOT NULL DEFAULT 'player'"],
    )?
    .contains("account_role")
    {
        db.execute_batch("UPDATE accounts SET account_role=CASE WHEN is_admin=1 THEN 'admin' WHEN EXISTS (SELECT 1 FROM memberships WHERE memberships.account_id=accounts.id AND memberships.role='gm') THEN 'gm' ELSE 'player' END")?;
    }
    add(
        db,
        "rooms",
        &[
            "calendar_enabled INTEGER NOT NULL DEFAULT 0",
            "calendar_json TEXT",
            "map_notation_enabled INTEGER NOT NULL DEFAULT 0",
            "music_enabled INTEGER NOT NULL DEFAULT 0",
            "show_other_room_characters INTEGER NOT NULL DEFAULT 0",
            "character_wizard_on_entry INTEGER CHECK(character_wizard_on_entry IN (0, 1))",
            "wiki_enabled INTEGER NOT NULL DEFAULT 1",
            "dice_3d_enabled INTEGER NOT NULL DEFAULT 0",
        ],
    )?;
    legacy::origins(db, infer_origins)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS dice_preferences (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL
)",
    )?;
    add(
        db,
        "accounts",
        &["created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL"],
    )?;
    add(
        db,
        "characters",
        &[
            "created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL",
            "rule_context_json TEXT",
            "portrait_filename TEXT",
            "portrait_stored_name TEXT",
            "portrait_mime_type TEXT",
            "portrait_size INTEGER",
            "creation_json TEXT",
        ],
    )?;
    add(
        db,
        "custom_npcs",
        &[
            "statblock_json TEXT NOT NULL DEFAULT '{}'",
            "revealed INTEGER NOT NULL DEFAULT 0",
            "spawned INTEGER NOT NULL DEFAULT 0",
            "catalog_key TEXT",
            "source_catalog_key TEXT",
        ],
    )?;
    db.execute_batch("CREATE UNIQUE INDEX IF NOT EXISTS custom_npcs_catalog_key ON custom_npcs (room_id, catalog_key)")?;
    wiki(db)?;
    let media = add(
        db,
        "media",
        &[
            "category TEXT",
            "display_name TEXT",
            "artist TEXT",
            "title TEXT",
            "album TEXT",
            "track_no INTEGER",
            "metadata_loaded INTEGER NOT NULL DEFAULT 0",
            "visible INTEGER NOT NULL DEFAULT 0",
        ],
    )?;
    if media.contains("album") {
        db.execute_batch("UPDATE media SET metadata_loaded=0 WHERE kind='audio'")?;
    }
    tables(db, &seed)?;
    add(
        db,
        "encounters",
        &[
            "display TEXT NOT NULL DEFAULT 'map'",
            "core_adrenaline INTEGER NOT NULL DEFAULT 0 CHECK(core_adrenaline >= 0)",
            "dcc_round INTEGER NOT NULL DEFAULT 1",
            "core_reaction_round INTEGER NOT NULL DEFAULT 0",
        ],
    )?;
    add(
        db,
        "encounter_combatants",
        &[
            "zone_id INTEGER REFERENCES encounter_zones(id) ON DELETE SET NULL",
            "map_x REAL",
            "map_y REAL",
        ],
    )?;
    add(
        db,
        "room_state",
        &[
            "map_id INTEGER REFERENCES media(id)",
            "group_json TEXT NOT NULL DEFAULT '{}'",
            "group_revision INTEGER NOT NULL DEFAULT 0",
        ],
    )?;
    if media.contains("visible") {
        db.execute_batch("UPDATE media SET visible=1 WHERE id IN(SELECT map_id FROM room_state WHERE map_id IS NOT NULL) OR id IN(SELECT scene_id FROM room_state WHERE scene_id IS NOT NULL) OR id IN(SELECT media_id FROM revealed_references WHERE removed_at IS NULL)")?;
    }
    legacy::groups(db)?;
    legacy::encounters(db)?;
    legacy::unplaced(db)?;
    Ok(())
}
