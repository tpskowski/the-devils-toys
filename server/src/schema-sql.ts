// Shared DDL. Node uses these statements directly and the Rust build embeds
// this exact SQL. Importing this file must never open a database.
import { DICE_THEME_IDS, THEME_IDS } from "@devils-toys/shared";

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
export const roomsColumns = `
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
export const encounterCombatantColumns = `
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
export const wikiFolderColumns = `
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
export const charactersColumns = `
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
export const privateRollColumns = `
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    expression TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`;

export const baseSchema = `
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
    roll_class TEXT,
    dice_pair_json TEXT,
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
`;
