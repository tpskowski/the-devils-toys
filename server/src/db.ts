import { migrateMercurialHistory } from "./dcc-mercurial-history.js";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BUILTIN_TABLE_TAGS, DICE_THEME_IDS, defaultTagLabel, serializeSet, THEME_IDS } from "@devils-toys/shared";
import { builtinSystems } from "./builtin-systems.js";
import { config } from "./config.js";
import { refuseUnisolatedTestDatabase } from "./test-data-guard.js";
import { withMigrationLock } from "./migration-lock.js";
import { availableRoomSlug } from "./room-slug.js";
import { retiredDiceThemes, retiredThemes } from "./retired-themes.js";

refuseUnisolatedTestDatabase();
fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, "uploads"), { recursive: true });
fs.mkdirSync(path.join(config.dataDir, "logs"), { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, "devils-toys.sqlite"));

/**
 * Every system this server has, compiled in or installed by an admin. It exists
 * so an installed system has somewhere to be recorded, and so a room can point
 * at a row rather than at a string nothing vouches for.
 *
 * A built-in's row is upserted on every start and never deleted: rooms reference
 * it, and a build that drops a system should leave those rooms readable rather
 * than orphaned. `retired` hides a system from room creation without touching
 * the rooms already on it.
 */
const systemsColumns = `
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    origin TEXT NOT NULL CHECK(origin IN ('builtin','installed')),
    retired INTEGER NOT NULL DEFAULT 0,
    manifest_json TEXT NOT NULL DEFAULT '{}',
    installed_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    installed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`;
/**
 * `system` carries no CHECK. It used to list the compiled systems, which meant a
 * system added to the application rejected every room made on it until the table
 * had been rebuilt — and an installed system, whose id nothing can know in
 * advance, could never be listed at all. The registry validates the id on the way
 * in instead (`systemIdSchema`), which is where a system this server does not
 * have belongs: in a 400 naming it, not in a constraint violation.
 *
 * It does carry a foreign key, which is the part a CHECK could never do: it is
 * what makes deleting a system in use impossible rather than merely discouraged.
 */
const roomsColumns = `
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT,
    system TEXT NOT NULL REFERENCES systems(id),
    theme TEXT NOT NULL REFERENCES themes(id),
    archived INTEGER NOT NULL DEFAULT 0,
    calendar_enabled INTEGER NOT NULL DEFAULT 0,
    calendar_json TEXT,
    private_rolls_cleared_through INTEGER NOT NULL DEFAULT 0,
    map_notation_enabled INTEGER NOT NULL DEFAULT 0,
    music_enabled INTEGER NOT NULL DEFAULT 0,
    show_other_room_characters INTEGER NOT NULL DEFAULT 0,
    character_wizard_on_entry INTEGER CHECK(character_wizard_on_entry IN (0, 1)),
    wiki_enabled INTEGER NOT NULL DEFAULT 1,
    dice_3d_enabled INTEGER NOT NULL DEFAULT 0,
    dice_3d_theme TEXT NOT NULL DEFAULT 'room' REFERENCES dice_themes(id),
    created_by INTEGER NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`;

/**
 * A combatant points at whichever of the three kinds of participant it is, and
 * the CHECK is what keeps it pointing at exactly one. Declared here rather than
 * inline so the migration that rebuilt `hireling_id` into a real foreign key
 * derives its replacement table from the same text the schema does.
 */
const encounterCombatantColumns = `
    id INTEGER PRIMARY KEY,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('character', 'hireling', 'npc')),
    character_id INTEGER REFERENCES characters(id) ON DELETE CASCADE,
    npc_id INTEGER REFERENCES custom_npcs(id) ON DELETE CASCADE,
    hireling_id INTEGER REFERENCES group_hirelings(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'enemies',
    initiative INTEGER,
    acts_first_turn INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    hp_current INTEGER,
    hp_max INTEGER,
    statblock_json TEXT NOT NULL DEFAULT '{}',
    conditions TEXT NOT NULL DEFAULT '',
    included INTEGER NOT NULL DEFAULT 1,
    zone_id INTEGER REFERENCES encounter_zones(id) ON DELETE SET NULL,
    map_x REAL,
    map_y REAL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (
      (kind = 'character' AND character_id IS NOT NULL AND npc_id IS NULL AND hireling_id IS NULL) OR
      (kind = 'npc' AND npc_id IS NOT NULL AND character_id IS NULL AND hireling_id IS NULL) OR
      (kind = 'hireling' AND hireling_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL)
    )`;

/**
 * A tag points at whichever of the four kinds of subject it is, and the CHECK is
 * what keeps it pointing at exactly one. This is the shape
 * `encounter_combatants` already uses, and it is used here for the same reason:
 * a column per kind is the only way a tag can carry a real foreign key, so a
 * deleted NPC takes its tags with it rather than leaving rows behind that a
 * later NPC with the same id would inherit.
 *
 * `room_id` is here as well as on the subject because a character belongs to no
 * room — it is a player's, and travels between them. Tags are the table's notes
 * about its own game, so two rooms tag the same character differently and
 * neither sees the other's words.
 */
const roomTagColumns = `
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    subject TEXT NOT NULL CHECK (subject IN ('character', 'npc', 'hireling', 'scene')),
    character_id INTEGER REFERENCES characters(id) ON DELETE CASCADE,
    npc_id INTEGER REFERENCES custom_npcs(id) ON DELETE CASCADE,
    hireling_id INTEGER REFERENCES group_hirelings(id) ON DELETE CASCADE,
    media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
    tag TEXT NOT NULL COLLATE NOCASE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (
      (subject = 'character' AND character_id IS NOT NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL) OR
      (subject = 'npc' AND npc_id IS NOT NULL AND character_id IS NULL AND hireling_id IS NULL AND media_id IS NULL) OR
      (subject = 'hireling' AND hireling_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND media_id IS NULL) OR
      (subject = 'scene' AND media_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL)
    )`;

/**
 * A room owns the whole folder tree.  Cascading the parent link is what lets
 * SQLite remove that tree when the room goes away; the wiki route, rather than
 * this foreign key, refuses a person's attempt to delete a non-empty folder.
 */
const wikiFolderColumns = `
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES wiki_folders(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    owner_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`;

/**
 * Portrait columns, in the shape `characters` already carries them. A hireling
 * and a ship own their picture the same way a character does, rather than
 * through a side table keyed by a string nothing enforces.
 */
const portraitColumns = `
    portrait_filename TEXT,
    portrait_stored_name TEXT,
    portrait_mime_type TEXT,
    portrait_size INTEGER`;

/**
 * Declared here rather than inline so the migration that gives `system` its
 * reference to the registry derives its replacement table from the same text
 * the schema does. `system` had no constraint of any kind before this.
 */
const charactersColumns = `
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    system TEXT NOT NULL REFERENCES systems(id),
    owner_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    pool_room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
    origin_room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    sheet_json TEXT NOT NULL DEFAULT '{}',${portraitColumns},
    creation_json TEXT,
    rule_context_json TEXT,
    created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`;

// A push can refer to a private check by ID long after a GM clears the log.
// Never let that reference target a new roll, even when the table was emptied.
const privateRollColumns = `
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    expression TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`;

try {
  withMigrationLock(config.dataDir, initializeDatabase);
} catch (cause) {
  db.close();
  throw cause;
}

function initializeDatabase() {
  // The Devil's Tables runs as its own process against this same file, so a writer
  // waits its turn instead of failing the request outright.
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");

  db.exec(`
  CREATE TABLE IF NOT EXISTS maintenance (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    message TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    account_role TEXT NOT NULL DEFAULT 'player' CHECK(account_role IN ('admin','gm','player')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS password_resets (
    account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS cli_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    secret_hash TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
  );
  CREATE INDEX IF NOT EXISTS cli_keys_by_account ON cli_keys(account_id);
  -- Includes password changes made by the other server or local recovery tool.
  CREATE TRIGGER IF NOT EXISTS revoke_cli_keys_on_password_change
    AFTER UPDATE OF password_hash ON accounts WHEN OLD.password_hash <> NEW.password_hash
    BEGIN
      UPDATE cli_keys SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE account_id = NEW.id AND revoked_at IS NULL;
    END;
  CREATE TABLE IF NOT EXISTS systems (${systemsColumns}
  );
  CREATE TABLE IF NOT EXISTS theme_bundles (id TEXT PRIMARY KEY, definition TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS theme_designs (
    theme_id TEXT PRIMARY KEY REFERENCES theme_bundles(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    compiler INTEGER NOT NULL,
    source TEXT NOT NULL,
    compiled TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS theme_assets (
    theme_id TEXT NOT NULL REFERENCES theme_bundles(id) ON DELETE CASCADE,
    hash TEXT NOT NULL, mime TEXT NOT NULL, bytes BLOB NOT NULL,
    PRIMARY KEY(hash,theme_id)
  );
  CREATE TABLE IF NOT EXISTS themes (id TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS dice_themes (id TEXT PRIMARY KEY);
  INSERT OR IGNORE INTO dice_themes (id) VALUES ('room'), ${DICE_THEME_IDS.map((id) => "('" + id + "')").join(",")};
  INSERT OR IGNORE INTO themes (id) VALUES ${THEME_IDS.map((id) => "('" + id + "')").join(",")};
  CREATE TABLE IF NOT EXISTS rooms (${roomsColumns}
  );
  CREATE TABLE IF NOT EXISTS memberships (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('gm','player')),
    active_character_id INTEGER,
    private_rolls_cleared_through INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(room_id, account_id)
  );
  CREATE TABLE IF NOT EXISTS room_admin_sessions (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    room_id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    PRIMARY KEY(session_id, room_id),
    FOREIGN KEY(room_id, account_id) REFERENCES memberships(room_id, account_id) ON DELETE CASCADE
  );
  CREATE TRIGGER IF NOT EXISTS clear_assumed_admin AFTER UPDATE OF role ON memberships
  WHEN NEW.role <> OLD.role BEGIN
    DELETE FROM room_admin_sessions WHERE room_id = OLD.room_id AND account_id = OLD.account_id;
  END;
  CREATE TABLE IF NOT EXISTS characters (${charactersColumns}
  );
  CREATE TABLE IF NOT EXISTS dcc_wizard_studies (
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    current_level INTEGER NOT NULL,
    name TEXT NOT NULL,
    rank INTEGER NOT NULL,
    die INTEGER NOT NULL,
    modifier INTEGER NOT NULL,
    PRIMARY KEY(character_id, current_level, name, rank)
  );
  CREATE TABLE IF NOT EXISTS dcc_mercurial_dice (
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    current_level INTEGER NOT NULL,
    die_key TEXT NOT NULL,
    value INTEGER NOT NULL,
    PRIMARY KEY(character_id, current_level, die_key)
  );
  CREATE TABLE IF NOT EXISTS dcc_hp_rolls (
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    current_level INTEGER NOT NULL,
    sides INTEGER NOT NULL,
    result INTEGER NOT NULL,
    PRIMARY KEY(character_id, current_level, sides)
  );
  CREATE TABLE IF NOT EXISTS character_links (
    id INTEGER PRIMARY KEY,
    real_character_id INTEGER NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
    avatar_character_id INTEGER NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
    module_id TEXT NOT NULL,
    mode_id TEXT NOT NULL,
    mode_value TEXT NOT NULL,
    label TEXT NOT NULL,
    shared_fields_json TEXT NOT NULL,
    shared_json TEXT NOT NULL DEFAULT '{}',
    revision INTEGER NOT NULL DEFAULT 0,
    CHECK(real_character_id <> avatar_character_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    kind TEXT NOT NULL CHECK(kind IN ('chat','roll','system')),
    body TEXT NOT NULL,
    detail TEXT,
    matching_result_json TEXT,
    dice_pair_json TEXT,
    roll_class TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS messages_room ON messages (room_id, id);
  CREATE TABLE IF NOT EXISTS meter_checks (
    message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL UNIQUE,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL,
    field_key TEXT NOT NULL,
    result_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS room_easter_eggs (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    egg_id TEXT NOT NULL,
    shown_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(room_id, egg_id)
  );
  CREATE TABLE IF NOT EXISTS private_rolls (${privateRollColumns});
  CREATE TABLE IF NOT EXISTS core_roll_spends (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    request_json TEXT NOT NULL,
    response_json TEXT NOT NULL,
    PRIMARY KEY (room_id, account_id, request_id)
  );
  CREATE TABLE IF NOT EXISTS character_resource_spends (
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL, request_json TEXT NOT NULL,
    PRIMARY KEY (character_id,request_id)
  );
  CREATE TABLE IF NOT EXISTS core_spotlight_actions (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    request_json TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY (room_id, account_id, request_id)
  );
  CREATE TABLE IF NOT EXISTS core_advancement_grants (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    milestone TEXT NOT NULL CHECK(milestone IN ('turning-point', 'showdown', 'between-campaigns')),
    label TEXT NOT NULL COLLATE NOCASE,
    applied_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    choice_json TEXT,
    result_json TEXT,
    UNIQUE (room_id, character_id, milestone, label)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS core_advancement_one_pending
    ON core_advancement_grants(character_id) WHERE result_json IS NULL;
  CREATE TABLE IF NOT EXISTS core_time_outs (
    room_id INTEGER PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    state_json TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS core_plan_b_heroes (
    character_id INTEGER PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
    identity TEXT NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS core_roulette_outcomes (
    check_id TEXT PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    bullets INTEGER NOT NULL,
    heat_bullets INTEGER NOT NULL DEFAULT 0,
    resolution TEXT CHECK(resolution IN ('rescued', 'left-for-dead')),
    resolved_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    result_json TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS core_roulette_one_pending
    ON core_roulette_outcomes(character_id) WHERE resolution IS NULL;
  CREATE TABLE IF NOT EXISTS invitations (
    id INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    redeemed_at TEXT,
    revoked_at TEXT
  );
  CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    uploaded_by INTEGER NOT NULL REFERENCES accounts(id),
    kind TEXT NOT NULL CHECK(kind IN ('scene','reference','audio')),
    category TEXT CHECK(category IS NULL OR category IN ('map','scene','reference','audio')),
    filename TEXT NOT NULL,
    display_name TEXT,
    stored_name TEXT NOT NULL,
    artist TEXT,
    title TEXT,
    album TEXT,
    track_no INTEGER,
    metadata_loaded INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 0,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS room_state (
    room_id INTEGER PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    map_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    scene_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    audio_json TEXT NOT NULL DEFAULT '{}',
    group_json TEXT NOT NULL DEFAULT '{}',
    group_revision INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS wiki_folders (${wikiFolderColumns});
  CREATE UNIQUE INDEX IF NOT EXISTS wiki_folders_name
    ON wiki_folders (room_id, COALESCE(parent_id, 0), name COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS wiki_pages (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    folder_id INTEGER REFERENCES wiki_folders(id) ON DELETE SET NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    markdown TEXT NOT NULL DEFAULT '',
    visible INTEGER NOT NULL DEFAULT 0,
    map_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0,
    owner_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS wiki_pages_slug ON wiki_pages (room_id, slug);
  CREATE UNIQUE INDEX IF NOT EXISTS wiki_pages_legend
    ON wiki_pages (map_media_id) WHERE map_media_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS map_notations (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    notation_json TEXT NOT NULL,
    created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS revealed_references (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    removed_at TEXT,
    PRIMARY KEY(room_id, account_id, media_id)
  );
  CREATE TABLE IF NOT EXISTS table_sets (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    markdown TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    created_by INTEGER NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS table_tags (
    slug TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    builtin INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS custom_npcs (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    created_by INTEGER NOT NULL REFERENCES accounts(id),
    name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    statblock_json TEXT NOT NULL DEFAULT '{}',
    revealed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS room_playlists (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS room_playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES room_playlists(id) ON DELETE CASCADE,
    media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(playlist_id, media_id)
  );
  CREATE INDEX IF NOT EXISTS room_playlists_room ON room_playlists (room_id, sort_order);
  CREATE TABLE IF NOT EXISTS room_items (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    list_key TEXT NOT NULL,
    item_json TEXT NOT NULL,
    created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS room_items_id ON room_items (room_id, item_id);
  CREATE TABLE IF NOT EXISTS room_retired_items (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    retired_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(room_id, item_id)
  );
  CREATE TABLE IF NOT EXISTS group_hirelings (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    sheet_json TEXT NOT NULL DEFAULT '{}',${portraitColumns},
    legacy_id TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS group_assets (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'starship',
    name TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    sheet_json TEXT NOT NULL DEFAULT '{}',${portraitColumns},
    legacy_id TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS group_obligations (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    owed_to TEXT NOT NULL DEFAULT '',
    amount TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    legacy_id TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS group_hirelings_room ON group_hirelings (room_id, sort_order);
  CREATE INDEX IF NOT EXISTS group_assets_room ON group_assets (room_id, kind, sort_order);
  CREATE INDEX IF NOT EXISTS group_obligations_room ON group_obligations (room_id, sort_order);
  -- Markdown remains authoritative; this is the permission-aware, foreign-keyed
  -- reverse index rebuilt on every wiki page save.  It follows every target
  -- table so a new database can validate all of its foreign keys immediately.
  CREATE TABLE IF NOT EXISTS wiki_mentions (
    page_id INTEGER NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('pc', 'npc', 'follower', 'asset', 'item', 'page')),
    character_id INTEGER REFERENCES characters(id) ON DELETE CASCADE,
    npc_id INTEGER REFERENCES custom_npcs(id) ON DELETE CASCADE,
    hireling_id INTEGER REFERENCES group_hirelings(id) ON DELETE CASCADE,
    media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
    item_id TEXT,
    room_item_id INTEGER REFERENCES room_items(id) ON DELETE CASCADE,
    target_page_id INTEGER REFERENCES wiki_pages(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    CHECK (
      (kind = 'pc' AND character_id IS NOT NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
      (kind = 'npc' AND npc_id IS NOT NULL AND character_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
      (kind = 'follower' AND hireling_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
      (kind = 'asset' AND media_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
      (kind = 'item' AND item_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND target_page_id IS NULL) OR
      (kind = 'page' AND target_page_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL)
    ),
    PRIMARY KEY (page_id, sort_order)
  );
  CREATE INDEX IF NOT EXISTS wiki_mentions_character ON wiki_mentions (character_id) WHERE character_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_npc ON wiki_mentions (npc_id) WHERE npc_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_hireling ON wiki_mentions (hireling_id) WHERE hireling_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_media ON wiki_mentions (media_id) WHERE media_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_room_item ON wiki_mentions (room_item_id) WHERE room_item_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_page_target ON wiki_mentions (target_page_id) WHERE target_page_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS encounters (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0,
    media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
    notes TEXT NOT NULL DEFAULT '',
    individual_initiative INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER NOT NULL REFERENCES accounts(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS encounter_sides (
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    side TEXT NOT NULL,
    initiative INTEGER,
    PRIMARY KEY (encounter_id, side)
  );
  CREATE TABLE IF NOT EXISTS core_punch_reloads (
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    PRIMARY KEY (encounter_id, character_id)
  );
  CREATE TABLE IF NOT EXISTS core_covering_fire (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS core_covering_fire_recipients ON core_covering_fire(encounter_id, character_id);
  CREATE TABLE IF NOT EXISTS core_accurate_aims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    target_id INTEGER REFERENCES encounter_combatants(id) ON DELETE SET NULL,
    weapon_index INTEGER NOT NULL,
    weapon_label TEXT NOT NULL,
    action_turn INTEGER NOT NULL,
    UNIQUE (encounter_id, character_id)
  );
  CREATE TABLE IF NOT EXISTS core_encounter_action_commits (
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    action_turn INTEGER NOT NULL,
    PRIMARY KEY (encounter_id, character_id)
  );
  CREATE TABLE IF NOT EXISTS core_combat_cover (
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    level TEXT NOT NULL DEFAULT 'none' CHECK(level IN ('none', 'partial', 'total')),
    quick_turn INTEGER,
    full_turn INTEGER,
    PRIMARY KEY (encounter_id, character_id)
  );
  CREATE TABLE IF NOT EXISTS encounter_zones (
    id INTEGER PRIMARY KEY,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS encounter_combatants (${encounterCombatantColumns}
  );
  CREATE TABLE IF NOT EXISTS encounter_attack_history (
    combatant_id INTEGER PRIMARY KEY REFERENCES encounter_combatants(id) ON DELETE CASCADE,
    table_id TEXT NOT NULL, row_index INTEGER NOT NULL, revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS encounter_action_uses (
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    round INTEGER NOT NULL,
    action TEXT NOT NULL,
    PRIMARY KEY(encounter_id, character_id, round, action)
  );
  CREATE TABLE IF NOT EXISTS dcc_round_deeds (
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    round INTEGER NOT NULL,
    result INTEGER NOT NULL,
    PRIMARY KEY(encounter_id, character_id, round)
  );
  CREATE TABLE IF NOT EXISTS encounter_card_rounds (
    encounter_id INTEGER PRIMARY KEY REFERENCES encounters(id) ON DELETE CASCADE,
    round INTEGER NOT NULL, revision INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS initiative_slots (
    id INTEGER PRIMARY KEY,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    rank INTEGER NOT NULL, used TEXT, waited INTEGER NOT NULL DEFAULT 0, UNIQUE(encounter_id,rank)
  );
  CREATE TABLE IF NOT EXISTS initiative_slot_members (
    slot_id INTEGER NOT NULL REFERENCES initiative_slots(id) ON DELETE CASCADE,
    combatant_id INTEGER NOT NULL REFERENCES encounter_combatants(id) ON DELETE CASCADE,
    PRIMARY KEY(slot_id,combatant_id)
  );
  CREATE TABLE IF NOT EXISTS initiative_member_uses (
    slot_id INTEGER NOT NULL, combatant_id INTEGER NOT NULL, used TEXT,
    PRIMARY KEY(slot_id,combatant_id),
    FOREIGN KEY(slot_id,combatant_id) REFERENCES initiative_slot_members(slot_id,combatant_id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS encounter_card_drafts (
    encounter_id INTEGER PRIMARY KEY REFERENCES encounters(id) ON DELETE CASCADE,
    draft_json TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS encounter_combatants_character
    ON encounter_combatants (encounter_id, character_id) WHERE character_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS encounter_combatants_hireling
    ON encounter_combatants (encounter_id, hireling_id) WHERE hireling_id IS NOT NULL;
  CREATE TABLE IF NOT EXISTS room_imports (
    id INTEGER PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    campaign_id TEXT NOT NULL,
    name TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '',
    manifest_json TEXT NOT NULL DEFAULT '{}',
    imported_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS room_imports_campaign ON room_imports (room_id, campaign_id);
  CREATE TABLE IF NOT EXISTS room_import_entries (
    import_id INTEGER NOT NULL REFERENCES room_imports(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    row_id INTEGER NOT NULL,
    source_digest TEXT NOT NULL,
    state_digest TEXT NOT NULL,
    PRIMARY KEY (import_id, kind, path)
  );
  CREATE TABLE IF NOT EXISTS room_system_configuration (
    room_id INTEGER PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
    configuration_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS room_system_rules (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (room_id, rule_id)
  );
  CREATE TABLE IF NOT EXISTS room_tags (${roomTagColumns}
  );
  CREATE INDEX IF NOT EXISTS room_tags_room ON room_tags (room_id, subject, sort_order);
  CREATE UNIQUE INDEX IF NOT EXISTS room_tags_character
    ON room_tags (room_id, character_id, tag) WHERE character_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS room_tags_npc
    ON room_tags (room_id, npc_id, tag) WHERE npc_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS room_tags_hireling
    ON room_tags (room_id, hireling_id, tag) WHERE hireling_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS room_tags_scene
    ON room_tags (room_id, media_id, tag) WHERE media_id IS NOT NULL;
`);

  /**
   * Fill the registry before anything is asked to point at it.
   *
   * A compiled system's row is written on every start, so a rename in the code
   * reaches the database and a system added to a build appears without ceremony.
   * Rows are never deleted here: a room may be on a system this build no longer
   * ships, and that room should still open.
   *
   * Any system id already recorded against a room or a character but not compiled
   * in gets a row too, retired, so that adding the foreign key below cannot fail
   * on a database whose rooms outlived their system.
   */
  const upsertBuiltinSystem = db.prepare(
    `INSERT INTO systems (id, name, origin) VALUES (?, ?, 'builtin')
   ON CONFLICT(id) DO UPDATE SET name = excluded.name, origin = 'builtin', updated_at = CURRENT_TIMESTAMP`
  );
  for (const [id, definition] of Object.entries(builtinSystems)) upsertBuiltinSystem.run(id, definition.name);

  /**
   * A system this build no longer compiles in is no longer built in.
   *
   * Databases exist that were written when Cairn, Monolith, and Cities Without
   * Number shipped inside the application, and their rows still say so. `builtin`
   * means "content lives in the repository", which for those rows is now false —
   * and `loadInstalledSystems` skips anything not marked `installed`, so the row
   * would never load however the content arrived. Its rooms would open on a system
   * that could never be restored to them.
   *
   * They are not retired here. A system with no content is already absent from the
   * choices for a new room, because the registry only offers what it could load;
   * retiring as well would mean re-installing and then remembering to restore it.
   */
  const stranded = db
    .prepare(`SELECT id FROM systems WHERE origin = 'builtin'`)
    .all()
    .filter((row) => !Object.hasOwn(builtinSystems, (row as { id: string }).id)) as { id: string }[];
  for (const row of stranded) {
    db.prepare("UPDATE systems SET origin = 'installed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(row.id);
  }

  for (const { system } of db
    .prepare(
      `SELECT DISTINCT system FROM rooms
     UNION SELECT DISTINCT system FROM characters`
    )
    .all() as { system: string }[]) {
    db.prepare("INSERT OR IGNORE INTO systems (id, name, origin, retired) VALUES (?, ?, 'installed', 1)").run(
      system,
      system
    );
  }

  function hasColumn(table: string, column: string) {
    return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((item) => item.name === column);
  }

  function storedSchema(table: string) {
    return one<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", table)?.sql ?? "";
  }

  function tableExists(table: string) {
    return Boolean(storedSchema(table));
  }

  /**
   * Replace the old fixed lists with registry references. Missing dice columns
   * also require a rebuild because SQLite cannot add a non-null FK with a default.
   */
  const roomsSchema = storedSchema("rooms");
  const roomsConstrainsSystem = /CHECK\s*\(\s*system\s+IN/i.test(roomsSchema);
  const roomsReferencesSystems = /system\s+TEXT[^,]*REFERENCES\s+systems/i.test(roomsSchema);
  const roomsReferenceThemes = /\btheme\s+TEXT[^,]*REFERENCES\s+themes/i.test(roomsSchema);
  const roomsReferenceDice = /dice_3d_theme\s+TEXT[^,]*REFERENCES\s+dice_themes/i.test(roomsSchema);
  const retiredDice = [...retiredDiceThemes];
  if (
    roomsSchema &&
    (roomsConstrainsSystem || !roomsReferencesSystems || !roomsReferenceThemes || !roomsReferenceDice)
  ) {
    const preservedColumns = [
      "id",
      "name",
      "slug",
      "system",
      "theme",
      "archived",
      "calendar_enabled",
      "calendar_json",
      "private_rolls_cleared_through",
      "map_notation_enabled",
      "music_enabled",
      "show_other_room_characters",
      "character_wizard_on_entry",
      "wiki_enabled",
      "dice_3d_enabled",
      "dice_3d_theme",
      "created_by",
      "created_at"
    ].filter((column) => hasColumn("rooms", column));
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE rooms_rebuilt (${roomsColumns}
    )`);
      const sources = preservedColumns.map((column) => {
        if (column !== "theme" && column !== "dice_3d_theme") return column;
        const retired = column === "theme" ? [...retiredThemes.keys()] : retiredDice;
        const cases = retired.map((id) => `WHEN '${id}' THEN '${column === "theme" ? retiredThemes.get(id) : "room"}'`);
        return `CASE ${column} ${cases.join(" ")} ELSE ${column} END`;
      });
      db.exec(`INSERT INTO rooms_rebuilt (${preservedColumns.join(", ")})
             SELECT ${sources.join(", ")} FROM rooms`);
      db.exec("DROP TABLE rooms");
      db.exec("ALTER TABLE rooms_rebuilt RENAME TO rooms");
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    if (!hasColumn("rooms", "slug")) db.exec("ALTER TABLE rooms ADD COLUMN slug TEXT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS rooms_slug ON rooms(slug)");
    const update = db.prepare("UPDATE rooms SET slug = ? WHERE id = ?");
    for (const room of all<{ id: number; name: string }>("SELECT id, name FROM rooms WHERE slug IS NULL ORDER BY id"))
      update.run(availableRoomSlug(db, room.name), room.id);
    db.exec("COMMIT");
  } catch (cause) {
    db.exec("ROLLBACK");
    throw cause;
  }

  /**
   * Give `characters.system` the same reference. It has never carried a constraint
   * of any kind, so a character could be recorded against a system that was never
   * installed and nothing would notice until its sheet failed to render.
   */
  const charactersSchema = storedSchema("characters");
  const inferCharacterOrigins = !hasColumn("characters", "origin_room_id");
  // Stale wizard requests and browser drafts must never address a replacement character.
  if (
    charactersSchema &&
    (!/system\s+TEXT[^,]*REFERENCES\s+systems/i.test(charactersSchema) || !/\bAUTOINCREMENT\b/i.test(charactersSchema))
  ) {
    const preservedColumns = [
      "id",
      "system",
      "owner_account_id",
      "pool_room_id",
      "origin_room_id",
      "name",
      "sheet_json",
      "portrait_filename",
      "portrait_stored_name",
      "portrait_mime_type",
      "portrait_size",
      "creation_json",
      "rule_context_json",
      "created_by",
      "updated_at"
    ].filter((column) => hasColumn("characters", column));
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE characters_rebuilt (${charactersColumns}
    )`);
      db.exec(`INSERT INTO characters_rebuilt (${preservedColumns.join(", ")})
             SELECT ${preservedColumns.join(", ")} FROM characters`);
      db.exec("DROP TABLE characters");
      db.exec("ALTER TABLE characters_rebuilt RENAME TO characters");
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }

  for (const table of ["rooms", "memberships"]) {
    if (!hasColumn(table, "private_rolls_cleared_through"))
      db.exec(`ALTER TABLE ${table} ADD COLUMN private_rolls_cleared_through INTEGER NOT NULL DEFAULT 0`);
  }
  if (!/\bAUTOINCREMENT\b/i.test(storedSchema("private_rolls"))) {
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE private_rolls_new (${privateRollColumns});
        INSERT INTO private_rolls_new (id, room_id, account_id, expression, result, created_at)
          SELECT id, room_id, account_id, expression, result, created_at FROM private_rolls;
        DROP TABLE private_rolls;
        ALTER TABLE private_rolls_new RENAME TO private_rolls;
      `);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
  db.exec("CREATE INDEX IF NOT EXISTS private_rolls_room ON private_rolls (room_id, id)");

  if (!hasColumn("messages", "dcc_skill_json")) db.exec("ALTER TABLE messages ADD COLUMN dcc_skill_json TEXT");
  if (!hasColumn("messages", "dcc_attack_json")) db.exec("ALTER TABLE messages ADD COLUMN dcc_attack_json TEXT");
  if (!hasColumn("messages", "dcc_cast_json")) db.exec("ALTER TABLE messages ADD COLUMN dcc_cast_json TEXT");
  if (!hasColumn("messages", "save_check_json")) db.exec("ALTER TABLE messages ADD COLUMN save_check_json TEXT");
  if (!hasColumn("messages", "push_source_id"))
    db.exec("ALTER TABLE messages ADD COLUMN push_source_id INTEGER REFERENCES messages(id) ON DELETE SET NULL");
  if (!hasColumn("messages", "mercurial_option")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const hadMercurialLinks = hasColumn("messages", "mercurial_message_id");
      if (!hadMercurialLinks) {
        db.exec("ALTER TABLE messages ADD COLUMN mercurial_message_id INTEGER");
        db.exec("ALTER TABLE messages ADD COLUMN mercurial_effect_index INTEGER");
      }
      db.exec("ALTER TABLE messages ADD COLUMN mercurial_option INTEGER NOT NULL DEFAULT 0");
      db.exec("ALTER TABLE messages ADD COLUMN mercurial_draft TEXT");
      db.exec("DROP INDEX IF EXISTS mercurial_chat_roll");
      db.exec(
        "CREATE UNIQUE INDEX mercurial_chat_roll ON messages(mercurial_message_id, mercurial_effect_index, mercurial_option) WHERE mercurial_message_id IS NOT NULL"
      );
      migrateMercurialHistory(db, hadMercurialLinks);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  if (!hasColumn("messages", "mercurial_target")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec("ALTER TABLE messages ADD COLUMN mercurial_target TEXT NOT NULL DEFAULT ''");
      db.exec("ALTER TABLE messages ADD COLUMN mercurial_result_json TEXT");
      db.exec("DROP INDEX IF EXISTS mercurial_chat_roll");
      db.exec(
        "CREATE UNIQUE INDEX mercurial_chat_roll ON messages(mercurial_message_id, mercurial_effect_index, mercurial_option, mercurial_target) WHERE mercurial_message_id IS NOT NULL"
      );
      db.exec(
        "CREATE UNIQUE INDEX mercurial_dialog_roll ON messages(room_id, account_id, mercurial_draft, mercurial_effect_index, mercurial_option, mercurial_target) WHERE mercurial_draft IS NOT NULL AND mercurial_result_json IS NOT NULL"
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  if (!hasColumn("messages", "matching_result_json"))
    db.exec("ALTER TABLE messages ADD COLUMN matching_result_json TEXT");
  if (!hasColumn("messages", "dice_pair_json")) db.exec("ALTER TABLE messages ADD COLUMN dice_pair_json TEXT");
  if (!hasColumn("messages", "roll_class")) {
    db.exec("ALTER TABLE messages ADD COLUMN roll_class TEXT");
    // Older Boy Problems cards only recorded the exact match in the public roll text.
    db.exec(`UPDATE messages SET roll_class = 'crit'
      WHERE kind = 'roll' AND room_id IN (SELECT id FROM rooms WHERE system = 'boy-problems')
        AND detail IN ('[2]', '[3]', '[4]', '[5]')
        AND body LIKE '% · 1d6 → ' || substr(detail, 2, 1) || ' · Matched ' || substr(detail, 2, 1) || ' — Cut to the Feeling!%'`);
  }
  if (!hasColumn("core_roulette_outcomes", "heat_bullets"))
    db.exec("ALTER TABLE core_roulette_outcomes ADD COLUMN heat_bullets INTEGER NOT NULL DEFAULT 0");
  if (!hasColumn("accounts", "account_role")) {
    db.exec("ALTER TABLE accounts ADD COLUMN account_role TEXT NOT NULL DEFAULT 'player'");
    db.exec(`UPDATE accounts SET account_role = CASE
    WHEN is_admin = 1 THEN 'admin'
    WHEN EXISTS (
      SELECT 1 FROM memberships WHERE memberships.account_id = accounts.id AND memberships.role = 'gm'
    ) THEN 'gm'
    ELSE 'player'
  END`);
  }

  if (!hasColumn("rooms", "calendar_enabled")) {
    db.exec("ALTER TABLE rooms ADD COLUMN calendar_enabled INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("rooms", "calendar_json")) {
    db.exec("ALTER TABLE rooms ADD COLUMN calendar_json TEXT");
  }
  if (!hasColumn("rooms", "map_notation_enabled")) {
    db.exec("ALTER TABLE rooms ADD COLUMN map_notation_enabled INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("rooms", "music_enabled")) {
    db.exec("ALTER TABLE rooms ADD COLUMN music_enabled INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("rooms", "show_other_room_characters"))
    db.exec("ALTER TABLE rooms ADD COLUMN show_other_room_characters INTEGER NOT NULL DEFAULT 0");
  if (!hasColumn("rooms", "character_wizard_on_entry"))
    db.exec(
      "ALTER TABLE rooms ADD COLUMN character_wizard_on_entry INTEGER CHECK(character_wizard_on_entry IN (0, 1))"
    );
  if (inferCharacterOrigins) {
    // Older owned sheets did not record their room. Infer it only when there is one candidate.
    db.exec(`UPDATE characters SET origin_room_id = (
      SELECT MIN(r.id) FROM rooms r JOIN memberships m ON m.room_id = r.id
      WHERE r.system = characters.system AND m.account_id = characters.owner_account_id
        AND r.created_at <= characters.updated_at HAVING COUNT(*) = 1
    ) WHERE pool_room_id IS NULL`);
  }
  // Snapshot plausible rooms once for older sheets whose origin could not be inferred.
  // Rooms joined later must still opt in to see these characters.
  if (!tableExists("legacy_character_rooms")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE legacy_character_rooms (
        character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        PRIMARY KEY (character_id, room_id)
      );
      INSERT INTO legacy_character_rooms (character_id, room_id)
        SELECT c.id, r.id FROM characters c
        JOIN memberships m ON m.account_id = c.owner_account_id
        JOIN rooms r ON r.id = m.room_id AND r.system = c.system
        WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND r.created_at <= c.updated_at`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  if (!hasColumn("rooms", "wiki_enabled")) {
    db.exec("ALTER TABLE rooms ADD COLUMN wiki_enabled INTEGER NOT NULL DEFAULT 1");
  }
  if (!hasColumn("rooms", "dice_3d_enabled")) {
    db.exec("ALTER TABLE rooms ADD COLUMN dice_3d_enabled INTEGER NOT NULL DEFAULT 0");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS dice_preferences (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL
)`);
  if (!hasColumn("accounts", "created_by"))
    db.exec("ALTER TABLE accounts ADD COLUMN created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL");
  if (!hasColumn("characters", "created_by"))
    db.exec("ALTER TABLE characters ADD COLUMN created_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL");
  if (!hasColumn("characters", "rule_context_json"))
    db.exec("ALTER TABLE characters ADD COLUMN rule_context_json TEXT");
  if (!hasColumn("characters", "portrait_filename"))
    db.exec("ALTER TABLE characters ADD COLUMN portrait_filename TEXT");
  if (!hasColumn("characters", "portrait_stored_name"))
    db.exec("ALTER TABLE characters ADD COLUMN portrait_stored_name TEXT");
  if (!hasColumn("characters", "portrait_mime_type"))
    db.exec("ALTER TABLE characters ADD COLUMN portrait_mime_type TEXT");
  if (!hasColumn("characters", "portrait_size")) db.exec("ALTER TABLE characters ADD COLUMN portrait_size INTEGER");
  // A half-built character, and nothing else. One nullable column rather than a
  // table: there is exactly one draft per character, it has no rows of its own,
  // and it goes with the character it belongs to by being part of it. NULL is
  // both "never started" and "finished", which is the point — a finished
  // character is a sheet and carries no record of having been built.
  if (!hasColumn("characters", "creation_json")) db.exec("ALTER TABLE characters ADD COLUMN creation_json TEXT");
  if (!hasColumn("custom_npcs", "statblock_json"))
    db.exec("ALTER TABLE custom_npcs ADD COLUMN statblock_json TEXT NOT NULL DEFAULT '{}'");
  // The cast may be named to players without exposing the GM's notes or
  // statblock. It is deliberately a column on the NPC itself, like Library
  // visibility, rather than a per-account reveal ledger.
  if (!hasColumn("custom_npcs", "revealed"))
    db.exec("ALTER TABLE custom_npcs ADD COLUMN revealed INTEGER NOT NULL DEFAULT 0");
  // A nested wiki tree originally used RESTRICT on its parent link.  That guards
  // an individual folder delete, but it also stops SQLite half way through a
  // room's own cascade: the parent is removed before the child can follow it.
  // The route remains the user-facing non-empty-delete guard; the schema instead
  // must let a room take its entire tree with it.
  const wikiFoldersSchema = storedSchema("wiki_folders");
  if (
    wikiFoldersSchema &&
    !/parent_id\s+INTEGER\s+REFERENCES\s+wiki_folders\s*\(\s*id\s*\)\s+ON\s+DELETE\s+CASCADE/i.test(wikiFoldersSchema)
  ) {
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE wiki_folders_rebuilt (${wikiFolderColumns}
    )`);
      db.exec(`INSERT INTO wiki_folders_rebuilt
      (id, room_id, parent_id, name, sort_order, owner_account_id, created_at, updated_at)
      SELECT id, room_id, parent_id, name, sort_order, owner_account_id, created_at, updated_at
        FROM wiki_folders`);
      db.exec("DROP TABLE wiki_folders");
      db.exec("ALTER TABLE wiki_folders_rebuilt RENAME TO wiki_folders");
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS wiki_folders_name
      ON wiki_folders (room_id, COALESCE(parent_id, 0), name COLLATE NOCASE)`);
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
  // An early wiki build carried the row-backed targets but predates catalogue
  // items. Keep its derived index readable while new saves write the stable text
  // identity too; the index itself is rewritten whole on the next page save.
  if (!hasColumn("wiki_mentions", "item_id")) db.exec("ALTER TABLE wiki_mentions ADD COLUMN item_id TEXT");
  if (!hasColumn("wiki_mentions", "room_item_id"))
    db.exec("ALTER TABLE wiki_mentions ADD COLUMN room_item_id INTEGER REFERENCES room_items(id) ON DELETE CASCADE");
  // `wiki_mentions` was introduced while the wiki was being built.  An early
  // development schema represented items solely by their room-row key, which
  // cannot represent a system catalogue item.  Rebuild its CHECK from the same
  // current shape rather than leaving a newly added text column unusable.
  const wikiMentionSql =
    one<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'wiki_mentions'")?.sql ?? "";
  if (!wikiMentionSql.includes("kind = 'item' AND item_id IS NOT NULL")) {
    db.exec("PRAGMA foreign_keys = OFF");
    try {
      db.exec("BEGIN");
      db.exec(`
      CREATE TABLE wiki_mentions_replacement (
        page_id INTEGER NOT NULL REFERENCES wiki_pages(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('pc', 'npc', 'follower', 'asset', 'item', 'page')),
        character_id INTEGER REFERENCES characters(id) ON DELETE CASCADE,
        npc_id INTEGER REFERENCES custom_npcs(id) ON DELETE CASCADE,
        hireling_id INTEGER REFERENCES group_hirelings(id) ON DELETE CASCADE,
        media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
        item_id TEXT,
        room_item_id INTEGER REFERENCES room_items(id) ON DELETE CASCADE,
        target_page_id INTEGER REFERENCES wiki_pages(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        CHECK (
          (kind = 'pc' AND character_id IS NOT NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
          (kind = 'npc' AND npc_id IS NOT NULL AND character_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
          (kind = 'follower' AND hireling_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
          (kind = 'asset' AND media_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL AND item_id IS NULL AND room_item_id IS NULL AND target_page_id IS NULL) OR
          (kind = 'item' AND item_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND target_page_id IS NULL) OR
          (kind = 'page' AND target_page_id IS NOT NULL AND character_id IS NULL AND npc_id IS NULL AND hireling_id IS NULL AND media_id IS NULL AND item_id IS NULL AND room_item_id IS NULL)
        ),
        PRIMARY KEY (page_id, sort_order)
      );
      INSERT INTO wiki_mentions_replacement
        (page_id, kind, character_id, npc_id, hireling_id, media_id, item_id, room_item_id, target_page_id, sort_order)
      SELECT page_id, kind, character_id, npc_id, hireling_id, media_id,
             CASE WHEN kind = 'item' THEN (SELECT item_id FROM room_items WHERE id = room_item_id) END,
             room_item_id, target_page_id, sort_order
        FROM wiki_mentions;
      DROP TABLE wiki_mentions;
      ALTER TABLE wiki_mentions_replacement RENAME TO wiki_mentions;
      COMMIT;
    `);
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
  db.exec(`
  CREATE INDEX IF NOT EXISTS wiki_mentions_character ON wiki_mentions (character_id) WHERE character_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_npc ON wiki_mentions (npc_id) WHERE npc_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_hireling ON wiki_mentions (hireling_id) WHERE hireling_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_media ON wiki_mentions (media_id) WHERE media_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_room_item ON wiki_mentions (room_item_id) WHERE room_item_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_item ON wiki_mentions (item_id) WHERE item_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS wiki_mentions_page_target ON wiki_mentions (target_page_id) WHERE target_page_id IS NOT NULL;
`);
  // A record cloned out of the bestiary to put something into a fight is a spawn,
  // not a monster the GM wrote. It is tracked, but it does not belong in the
  // bestiary beside the entries it was copied from.
  if (!hasColumn("custom_npcs", "spawned"))
    db.exec("ALTER TABLE custom_npcs ADD COLUMN spawned INTEGER NOT NULL DEFAULT 0");
  if (!hasColumn("custom_npcs", "catalog_key")) db.exec("ALTER TABLE custom_npcs ADD COLUMN catalog_key TEXT");
  if (!hasColumn("custom_npcs", "source_catalog_key"))
    db.exec("ALTER TABLE custom_npcs ADD COLUMN source_catalog_key TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS custom_npcs_catalog_key ON custom_npcs (room_id, catalog_key)");
  if (!hasColumn("media", "category")) db.exec("ALTER TABLE media ADD COLUMN category TEXT");
  if (!hasColumn("media", "display_name")) db.exec("ALTER TABLE media ADD COLUMN display_name TEXT");
  if (!hasColumn("media", "artist")) db.exec("ALTER TABLE media ADD COLUMN artist TEXT");
  if (!hasColumn("media", "title")) db.exec("ALTER TABLE media ADD COLUMN title TEXT");
  // Album and track number arrived after rooms already held music, and every one
  // of those tracks is marked as read. Marking them unread sends them back
  // through the tag reader once; it fills only what is missing, so an artist or a
  // title the GM corrected by hand survives the second pass.
  if (!hasColumn("media", "album")) {
    db.exec("ALTER TABLE media ADD COLUMN album TEXT");
    db.exec("ALTER TABLE media ADD COLUMN track_no INTEGER");
    db.exec("UPDATE media SET metadata_loaded = 0 WHERE kind = 'audio'");
  }
  if (!hasColumn("table_sets", "tags_json"))
    db.exec("ALTER TABLE table_sets ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'");
  // A short-lived JSON migration stored the original Markdown alongside its JSON.
  // Restore that exact source where possible; JSON-only rows are serialized once
  // so Markdown remains the sole active custom-table format from this point on.
  if (hasColumn("table_sets", "tables_json")) {
    const hasBackup = hasColumn("table_sets", "migration_markdown");
    const oldRows = db
      .prepare(
        `SELECT id, name, tables_json, ${hasBackup ? "migration_markdown" : "NULL AS migration_markdown"}, tags_json, created_by, created_at, updated_at FROM table_sets`
      )
      .all() as {
      id: number;
      name: string;
      tables_json: string;
      migration_markdown: string | null;
      tags_json: string;
      created_by: number;
      created_at: string;
      updated_at: string;
    }[];
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE table_sets_rebuilt (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      markdown TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      created_by INTEGER NOT NULL REFERENCES accounts(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
      const insert = db.prepare(
        "INSERT INTO table_sets_rebuilt (id, name, markdown, tags_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      );
      for (const row of oldRows) {
        let markdown = row.migration_markdown;
        if (markdown === null) {
          const document = JSON.parse(row.tables_json) as { tables?: Parameters<typeof serializeSet>[0] };
          markdown = serializeSet(document.tables ?? [], row.name);
        }
        insert.run(row.id, row.name, markdown, row.tags_json, row.created_by, row.created_at, row.updated_at);
      }
      db.exec("DROP TABLE table_sets");
      db.exec("ALTER TABLE table_sets_rebuilt RENAME TO table_sets");
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
  if (!hasColumn("media", "metadata_loaded"))
    db.exec("ALTER TABLE media ADD COLUMN metadata_loaded INTEGER NOT NULL DEFAULT 0");
  if (!hasColumn("media", "visible")) {
    db.exec("ALTER TABLE media ADD COLUMN visible INTEGER NOT NULL DEFAULT 0");
    db.exec(`UPDATE media SET visible = 1
    WHERE id IN (SELECT map_id FROM room_state WHERE map_id IS NOT NULL)
       OR id IN (SELECT scene_id FROM room_state WHERE scene_id IS NOT NULL)
       OR id IN (SELECT media_id FROM revealed_references WHERE removed_at IS NULL)`);
  }
  // What the encounter tab shows above the roster: the chosen map, or the zones
  // the GM laid out. Existing encounters keep showing their image.
  if (!hasColumn("encounters", "display"))
    db.exec("ALTER TABLE encounters ADD COLUMN display TEXT NOT NULL DEFAULT 'map'");
  if (!hasColumn("encounters", "core_adrenaline"))
    db.exec("ALTER TABLE encounters ADD COLUMN core_adrenaline INTEGER NOT NULL DEFAULT 0 CHECK(core_adrenaline >= 0)");
  if (!hasColumn("encounters", "dcc_round"))
    db.exec("ALTER TABLE encounters ADD COLUMN dcc_round INTEGER NOT NULL DEFAULT 1");
  if (!hasColumn("encounters", "core_reaction_round"))
    db.exec("ALTER TABLE encounters ADD COLUMN core_reaction_round INTEGER NOT NULL DEFAULT 0");
  if (!hasColumn("encounter_combatants", "zone_id"))
    db.exec(
      "ALTER TABLE encounter_combatants ADD COLUMN zone_id INTEGER REFERENCES encounter_zones(id) ON DELETE SET NULL"
    );
  // Coordinates are normalized against the image so a token stays in place as
  // the encounter map scales from a desktop table to a phone.
  if (!hasColumn("encounter_combatants", "map_x")) db.exec("ALTER TABLE encounter_combatants ADD COLUMN map_x REAL");
  if (tableExists("encounter_cards")) {
    const waited = hasColumn("encounter_cards", "waited") ? "waited" : "0";
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`INSERT INTO initiative_slots(encounter_id,rank,used,waited)
        SELECT encounter_id,rank,used,${waited} FROM encounter_cards;
        INSERT INTO initiative_slot_members(slot_id,combatant_id)
        SELECT s.id,c.combatant_id FROM encounter_cards c JOIN initiative_slots s USING(encounter_id,rank);
        DROP TABLE encounter_cards`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  if (!hasColumn("encounter_combatants", "map_y")) db.exec("ALTER TABLE encounter_combatants ADD COLUMN map_y REAL");
  if (!hasColumn("room_state", "map_id"))
    db.exec("ALTER TABLE room_state ADD COLUMN map_id INTEGER REFERENCES media(id)");
  if (!hasColumn("room_state", "group_json"))
    db.exec("ALTER TABLE room_state ADD COLUMN group_json TEXT NOT NULL DEFAULT '{}'");
  if (!hasColumn("room_state", "group_revision"))
    db.exec("ALTER TABLE room_state ADD COLUMN group_revision INTEGER NOT NULL DEFAULT 0");

  /*
   * Hirelings, ships, and obligations were array entries inside `room_state`'s
   * `group_json` blob, identified by a string the browser minted and that nothing
   * enforced. They are rows now, each with its own sheet in the shape `characters`
   * already uses. Three steps, each idempotent and each detectable from the stored
   * schema rather than from a version counter.
   */

  /** One row per entry, in the order the array had them. */
  function backfillGroupRows() {
    const rows = all<{ room_id: number; group_json: string }>("SELECT room_id, group_json FROM room_state");
    const record = (value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

    const insertHireling = db.prepare(
      `INSERT INTO group_hirelings (room_id, name, sort_order, sheet_json, legacy_id) VALUES (?, ?, ?, ?, ?)`
    );
    const insertAsset = db.prepare(
      `INSERT INTO group_assets (room_id, kind, name, sort_order, sheet_json, legacy_id) VALUES (?, 'starship', ?, ?, ?, ?)`
    );
    const insertObligation = db.prepare(
      `INSERT INTO group_obligations (room_id, name, owed_to, amount, details, sort_order, legacy_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const writeState = db.prepare("UPDATE room_state SET group_json = ? WHERE room_id = ?");

    for (const row of rows) {
      const state = record(JSON.parse(row.group_json || "{}")) ?? {};
      // Two shapes predate the arrays and are still in real databases: one ship
      // under `starship`, and the whole of a group's debt as one `groupDebt`
      // string. This is the last thing that ever has to know about either.
      const hirelings = Array.isArray(state.hirelings) ? state.hirelings : [];
      const legacyShip = record(state.starship);
      const ships = Array.isArray(state.starships)
        ? state.starships
        : legacyShip && Object.keys(legacyShip).length
          ? [{ ...legacyShip, id: "legacy-starship" }]
          : [];
      const legacyDebt = typeof state.groupDebt === "string" ? state.groupDebt.trim() : "";
      const obligations = Array.isArray(state.obligations)
        ? state.obligations
        : legacyDebt
          ? [{ id: "legacy-debt", name: "Group debt", details: legacyDebt }]
          : [];
      if (!("hirelings" in state) && !ships.length && !obligations.length && !("starship" in state)) {
        if (!("groupDebt" in state)) continue;
      }

      hirelings.forEach((entry, index) => {
        const hireling = record(entry);
        if (!hireling) return;
        const { id, name, ...sheet } = hireling;
        insertHireling.run(
          row.room_id,
          String(name ?? ""),
          index,
          JSON.stringify(sheet),
          String(id || `hireling-${index + 1}`)
        );
      });
      ships.forEach((entry, index) => {
        const ship = record(entry);
        if (!ship) return;
        const { id, name, ...sheet } = ship;
        insertAsset.run(
          row.room_id,
          String(name ?? ""),
          index,
          JSON.stringify(sheet),
          String(id || `starship-${index + 1}`)
        );
      });
      obligations.forEach((entry, index) => {
        const obligation = record(entry);
        if (!obligation) return;
        insertObligation.run(
          row.room_id,
          String(obligation.name ?? ""),
          String(obligation.owedTo ?? ""),
          String(obligation.amount ?? ""),
          String(obligation.details ?? ""),
          index,
          String(obligation.id || `obligation-${index + 1}`)
        );
      });

      // Stripping the moved keys is what makes this idempotent: a second run finds
      // nothing left to move, so it cannot duplicate a roster.
      const { hirelings: _h, starships: _s, starship: _ss, obligations: _o, groupDebt: _d, ...kept } = state;
      writeState.run(JSON.stringify(kept), row.room_id);
    }
  }

  // Detected by the blob still holding one of the keys. Old rows keep them until
  // they are moved; a database created today has none and does no work.
  const blobsToMove =
    one<{ count: number }>(
      `SELECT COUNT(*) AS count FROM room_state
      WHERE group_json LIKE '%"hirelings"%' OR group_json LIKE '%"starships"%' OR group_json LIKE '%"starship"%'
         OR group_json LIKE '%"obligations"%' OR group_json LIKE '%"groupDebt"%'`
    )?.count ?? 0;
  if (blobsToMove) {
    db.exec("BEGIN IMMEDIATE");
    try {
      backfillGroupRows();
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    }
  }

  /**
   * Portraits move onto the rows they belong to, and the side tables go. Their
   * absence from `sqlite_master` is what says this has run.
   */
  for (const [table, target, key] of [
    ["hireling_images", "group_hirelings", "hireling_id"],
    ["starship_images", "group_assets", "starship_id"]
  ] as const) {
    if (!tableExists(table)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`UPDATE ${target} SET
      portrait_filename = (SELECT filename FROM ${table} i WHERE i.room_id = ${target}.room_id AND i.${key} = ${target}.legacy_id),
      portrait_stored_name = (SELECT stored_name FROM ${table} i WHERE i.room_id = ${target}.room_id AND i.${key} = ${target}.legacy_id),
      portrait_mime_type = (SELECT mime_type FROM ${table} i WHERE i.room_id = ${target}.room_id AND i.${key} = ${target}.legacy_id),
      portrait_size = (SELECT size FROM ${table} i WHERE i.room_id = ${target}.room_id AND i.${key} = ${target}.legacy_id)
      WHERE EXISTS (SELECT 1 FROM ${table} i WHERE i.room_id = ${target}.room_id AND i.${key} = ${target}.legacy_id)`);
      db.exec(`DROP TABLE ${table}`);
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    }
  }

  /*
   * `encounter_combatants.hireling_id` was a bare TEXT column naming a string in
   * the blob, with no foreign key and nothing to stop it outliving what it named.
   * It becomes an integer reference that cascades. Changing a column's type, its
   * CHECK, and its foreign key all at once is the rooms-style rebuild.
   */
  if (
    tableExists("encounter_combatants") &&
    !storedSchema("encounter_combatants").includes("REFERENCES group_hirelings")
  ) {
    const preserved = [
      "id",
      "encounter_id",
      "kind",
      "character_id",
      "npc_id",
      "name",
      "side",
      "initiative",
      "acts_first_turn",
      "sort_order",
      "hp_current",
      "hp_max",
      "statblock_json",
      "conditions",
      "included",
      "zone_id",
      "map_x",
      "map_y",
      "created_at",
      "updated_at"
    ].filter((column) => hasColumn("encounter_combatants", column));
    db.exec("PRAGMA foreign_keys = OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`CREATE TABLE encounter_combatants_rebuilt (${encounterCombatantColumns}
    )`);
      // A combatant whose hireling no longer resolves is dropped rather than
      // carried across. It was already invisible: the encounter view scanned the
      // blob for its id and skipped it when nothing answered.
      db.exec(`INSERT INTO encounter_combatants_rebuilt (${preserved.join(", ")}, hireling_id)
             SELECT ${preserved.map((column) => `c.${column}`).join(", ")},
                    CASE WHEN c.kind = 'hireling' THEN (
                      SELECT h.id FROM group_hirelings h
                       JOIN encounters e ON e.id = c.encounter_id
                       WHERE h.room_id = e.room_id AND h.legacy_id = c.hireling_id
                    ) END
               FROM encounter_combatants c
              WHERE c.kind <> 'hireling' OR EXISTS (
                    SELECT 1 FROM group_hirelings h
                     JOIN encounters e ON e.id = c.encounter_id
                     WHERE h.room_id = e.room_id AND h.legacy_id = c.hireling_id)`);
      db.exec("DROP TABLE encounter_combatants");
      db.exec("ALTER TABLE encounter_combatants_rebuilt RENAME TO encounter_combatants");
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS encounter_combatants_character
               ON encounter_combatants (encounter_id, character_id) WHERE character_id IS NOT NULL`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS encounter_combatants_hireling
               ON encounter_combatants (encounter_id, hireling_id) WHERE hireling_id IS NOT NULL`);
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }

  // These tables arrived with the roster migration, so only a database made
  // between that change and this one lacks the counter that replaced comparing
  // timestamps a second apart.
  for (const table of ["group_hirelings", "group_assets", "group_obligations"])
    if (!hasColumn(table, "revision")) db.exec(`ALTER TABLE ${table} ADD COLUMN revision INTEGER NOT NULL DEFAULT 0`);

  if (!one("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'characters_require_room'")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      // Preserve the only recorded room for older characters identified solely by their active seat.
      db.exec(`INSERT OR IGNORE INTO legacy_character_rooms (character_id, room_id)
        SELECT c.id, m.room_id FROM characters c JOIN memberships m ON m.active_character_id = c.id
        WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL`);
      const unplaced = `pool_room_id IS NULL AND origin_room_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM legacy_character_rooms link WHERE link.character_id = characters.id)`;
      for (const { system } of all<{ system: string }>(`SELECT DISTINCT system FROM characters WHERE ${unplaced}`)) {
        const admin = one<{ id: number; is_admin: number }>(
          "SELECT id, is_admin FROM accounts ORDER BY is_admin DESC, id LIMIT 1"
        );
        if (!admin) continue;
        const name = `Unassigned characters (${system})`;
        const room = db
          .prepare("INSERT INTO rooms (name, slug, system, theme, archived, created_by) VALUES (?, ?, ?, 'used', 1, ?)")
          .run(name, availableRoomSlug(db, name), system, admin.id).lastInsertRowid;
        if (admin.is_admin)
          db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'gm')").run(room, admin.id);
        db.prepare("INSERT INTO room_state (room_id) VALUES (?)").run(room);
        db.prepare(`UPDATE characters SET origin_room_id = ? WHERE system = ? AND ${unplaced}`).run(room, system);
      }
      db.exec(`CREATE TRIGGER characters_require_room BEFORE INSERT ON characters
        WHEN NEW.origin_room_id IS NULL AND NEW.pool_room_id IS NULL
        BEGIN SELECT RAISE(ABORT, 'Choose a room for this character.'); END`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  // The tag vocabulary is editable, so the tags shipped with the application are
  // seeded rather than fixed. Ignoring a conflict leaves a tag that has since been
  // relabelled exactly as the instance renamed it.
  const seedTableTag = db.prepare(
    "INSERT OR IGNORE INTO table_tags (slug, label, builtin, sort_order) VALUES (?, ?, 1, ?)"
  );
  BUILTIN_TABLE_TAGS.forEach((slug, position) => seedTableTag.run(slug, defaultTagLabel(slug), position));

  // A tag added to the application after a database was made would otherwise take
  // its new position while the tags already there kept their old ones, leaving the
  // vocabulary interleaved. Position is presentation only, so it is safe to
  // restate: built-ins sit where they are declared, and anything this instance
  // added keeps its own order after them.
  const placeBuiltinTag = db.prepare("UPDATE table_tags SET sort_order = ? WHERE slug = ? AND sort_order <> ?");
  BUILTIN_TABLE_TAGS.forEach((slug, position) => placeBuiltinTag.run(position, slug, position));
  db.prepare("UPDATE table_tags SET sort_order = sort_order + ? WHERE builtin = 0 AND sort_order < ?").run(
    BUILTIN_TABLE_TAGS.length,
    BUILTIN_TABLE_TAGS.length
  );
}

export function one<T>(sql: string, ...params: (string | number | bigint | null | Uint8Array)[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function all<T>(sql: string, ...params: (string | number | bigint | null | Uint8Array)[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
