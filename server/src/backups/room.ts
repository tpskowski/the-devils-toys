import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { BackupPreview } from "@devils-toys/shared";
import { capture, installedHash } from "./capture.js";
import { copyFile, database, fileHash, filesUnder, integrity, withDatabase } from "./files.js";
import { uploads, installed } from "./manifest.js";
import { probe } from "./runtime.js";

// Deliberately explicit. Never infer ownership by simply following all FKs:
// avatars, themes, accounts, custom table sets and travelling sheets are shared.
// Delete children first and insert parents first, keeping ids used inside JSON,
// wiki Markdown, transaction receipts and live encounter state intact.
const byRoom = [
  "room_state",
  "room_tags",
  "room_system_configuration",
  "room_system_rules",
  "room_imports",
  "room_playlists",
  "revealed_references",
  "wiki_pages",
  "wiki_folders",
  "map_notations",
  "room_items",
  "room_retired_items",
  "media",
  "custom_npcs",
  "group_assets",
  "group_hirelings",
  "group_obligations",
  "encounters",
  "meter_checks",
  "private_rolls",
  "messages",
  "room_easter_eggs",
  "core_roll_spends",
  "core_spotlight_actions",
  "core_time_outs"
];
const byEncounter = [
  "encounter_sides",
  "core_punch_reloads",
  "core_covering_fire",
  "core_accurate_aims",
  "core_encounter_action_commits",
  "core_combat_cover",
  "encounter_zones",
  "encounter_combatants",
  "encounter_action_uses",
  "dcc_round_deeds",
  "encounter_card_rounds",
  "initiative_slots"
];
const byCharacter = [
  "dcc_wizard_studies",
  "dcc_mercurial_dice",
  "dcc_hp_rolls",
  "character_resource_spends",
  "core_plan_b_heroes"
];
export const roomTables = [
  ...byRoom,
  ...byEncounter,
  ...byCharacter,
  "room_import_entries",
  "wiki_mentions",
  "room_playlist_tracks",
  "initiative_slot_members",
  "encounter_attack_history",
  "characters",
  "core_advancement_grants",
  "core_roulette_outcomes",
  "character_links",
  "rooms",
  "legacy_character_rooms",
  "memberships"
];

function scopes(r: number, schema: "main" | "saved") {
  const encounters = `SELECT id FROM ${schema}.encounters WHERE room_id=${r}`;
  const owned = "SELECT id FROM temp.owned";
  return new Map<string, string>([
    [
      "initiative_slot_members",
      `slot_id IN (SELECT id FROM ${schema}.initiative_slots WHERE encounter_id IN (${encounters}))`
    ],
    [
      "encounter_attack_history",
      `combatant_id IN (SELECT id FROM ${schema}.encounter_combatants WHERE encounter_id IN (${encounters}))`
    ],
    ["room_import_entries", `import_id IN (SELECT id FROM ${schema}.room_imports WHERE room_id=${r})`],
    ["wiki_mentions", `page_id IN (SELECT id FROM ${schema}.wiki_pages WHERE room_id=${r})`],
    ["room_playlist_tracks", `playlist_id IN (SELECT id FROM ${schema}.room_playlists WHERE room_id=${r})`],
    ...byEncounter.map((t) => [t, `encounter_id IN (${encounters})`] as [string, string]),
    ...byRoom.map((t) => [t, `room_id=${r}`] as [string, string]),
    ...byCharacter.map((t) => [t, `character_id IN (${owned})`] as [string, string]),
    // Consumed grants and pending Death Roulette checks must travel with
    // the sheet. Pending checks affect that character in every room.
    ["core_advancement_grants", `room_id=${r} AND character_id IN (${owned})`],
    ["core_roulette_outcomes", `room_id=${r} AND character_id IN (${owned})`],
    ["legacy_character_rooms", `room_id=${r}`],
    ["character_links", `real_character_id IN (${owned}) AND avatar_character_id IN (${owned})`],
    ["characters", `id IN (${owned})`],
    ["rooms", `id=${r}`]
  ]);
}

// A character is eligible only when it belonged solely to this room at the
// checkpoint AND still does (or was deleted). Follow both halves of links.
function chooseSheets(db: DatabaseSync, r: number) {
  db.exec(`
    CREATE TEMP TABLE owned(id INTEGER PRIMARY KEY);
    INSERT INTO owned SELECT id FROM saved.characters WHERE COALESCE(pool_room_id,origin_room_id)=${r};
    CREATE TEMP TABLE shared(id INTEGER PRIMARY KEY);
    INSERT INTO shared SELECT c.id FROM main.characters c JOIN saved.characters s ON s.id=c.id
      WHERE c.owner_account_id IS NOT s.owner_account_id OR c.system<>s.system;`);
  for (const schema of ["main", "saved"]) {
    db.exec(`INSERT OR IGNORE INTO shared
      SELECT id FROM ${schema}.characters WHERE COALESCE(pool_room_id,origin_room_id,-1)<>${r} OR origin_room_id<>${r}
      UNION SELECT character_id FROM ${schema}.legacy_character_rooms WHERE room_id<>${r}
      UNION SELECT active_character_id FROM ${schema}.memberships WHERE room_id<>${r} AND active_character_id IS NOT NULL
      UNION SELECT character_id FROM ${schema}.room_tags WHERE room_id<>${r} AND character_id IS NOT NULL
      UNION SELECT character_id FROM ${schema}.meter_checks WHERE room_id<>${r}
      UNION SELECT character_id FROM ${schema}.core_roulette_outcomes WHERE room_id<>${r}
      UNION SELECT character_id FROM ${schema}.core_advancement_grants WHERE room_id<>${r}
      UNION SELECT w.character_id FROM ${schema}.wiki_mentions w JOIN ${schema}.wiki_pages p ON p.id=w.page_id
        WHERE p.room_id<>${r} AND w.character_id IS NOT NULL
      UNION SELECT c.id FROM ${schema}.characters c JOIN ${schema}.rooms other ON other.system=c.system
        JOIN ${schema}.memberships m ON m.room_id=other.id AND m.account_id=c.owner_account_id
        WHERE other.id<>${r} AND other.show_other_room_characters=1;`);
    for (const table of byEncounter) {
      if (
        !db
          .prepare(`PRAGMA ${schema}.table_info(${table})`)
          .all()
          .some((c) => c.name === "character_id")
      )
        continue;
      db.exec(`INSERT OR IGNORE INTO shared SELECT character_id FROM ${schema}.${table}
        WHERE character_id IS NOT NULL AND encounter_id IN (SELECT id FROM ${schema}.encounters WHERE room_id<>${r});`);
    }
  }
  // Linked sheets are a unit, including when the pairing changed after capture.
  db.exec(`WITH RECURSIVE edges(a,b) AS (
    SELECT real_character_id,avatar_character_id FROM main.character_links
    UNION SELECT avatar_character_id,real_character_id FROM main.character_links
    UNION SELECT real_character_id,avatar_character_id FROM saved.character_links
    UNION SELECT avatar_character_id,real_character_id FROM saved.character_links
  ), protected(id) AS (
    SELECT id FROM shared UNION SELECT a FROM edges WHERE a NOT IN (SELECT id FROM owned)
    UNION SELECT b FROM edges JOIN protected ON a=protected.id
  ) DELETE FROM owned WHERE id IN (SELECT id FROM protected)`);
}

// Check only identities referenced by the selected room. Unrelated account or
// character churn in a different game must not make this recovery impossible.
function checkIdentities(db: DatabaseSync, r: number, desired: Map<string, string>) {
  const refs = {
    accounts: [] as string[],
    characters: [
      "SELECT id FROM saved.characters WHERE COALESCE(pool_room_id,origin_room_id)=" + r,
      "SELECT active_character_id FROM saved.memberships WHERE room_id=" + r,
      "SELECT character_id FROM saved.meter_checks WHERE room_id=" + r
    ]
  };
  for (const [table, clause] of desired) {
    for (const fk of db.prepare(`PRAGMA main.foreign_key_list(${table})`).all()) {
      if (fk.table !== "accounts" && fk.table !== "characters") continue;
      const column = String(fk.from);
      if (!/^\w+$/.test(column)) throw Error("Incompatible room schema.");
      refs[fk.table].push(`SELECT "${column}" FROM saved.${table} WHERE ${clause}`);
    }
  }
  for (const kind of ["accounts", "characters"] as const) {
    const mismatch = db
      .prepare(
        `SELECT 1 FROM main.backup_identity a JOIN saved.backup_identity b USING(kind,entity_id)
      WHERE a.kind=? AND a.token<>b.token AND a.entity_id IN (${refs[kind].join(" UNION ")}) LIMIT 1`
      )
      .get(kind);
    if (mismatch)
      throw Error(
        "Reused " +
          kind +
          " ID found. Recover to a separate server to avoid associating private records with the wrong person."
      );
  }
}

export function transferRoom(db: DatabaseSync, file: string, r: number, report: Pick<BackupPreview, "warnings">) {
  if (!Number.isSafeInteger(r) || r < 1) throw Error("Invalid room.");
  db.prepare("ATTACH DATABASE ? AS saved").run(file);
  const target = db.prepare("SELECT * FROM main.rooms WHERE id=?").get(r);
  const room = db.prepare("SELECT * FROM saved.rooms WHERE id=?").get(r);
  if (!room) throw Error("Room missing from backup.");
  if (
    !db
      .prepare(
        `SELECT 1 FROM main.backup_identity a JOIN saved.backup_identity b
      USING(kind,entity_id,token) WHERE kind='server'`
      )
      .get()
  )
    throw Error("Room recovery requires the same server identity.");
  if (
    target &&
    (!db
      .prepare(
        `SELECT 1 FROM main.backup_identity a JOIN saved.backup_identity b
      USING(kind,entity_id,token) WHERE kind='rooms' AND entity_id=?`
      )
      .get(r) ||
      room.system !== target.system)
  ) {
    throw Error("This room ID now belongs to another room.");
  }
  const desired = scopes(r, "saved");
  // FK actions are intentionally off on THIS disposable staging copy. A
  // cascade could clear other rooms' links. Validate before and after commit.
  db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
  try {
    chooseSheets(db, r);
    checkIdentities(db, r, desired);
    const count = Number(db.prepare("SELECT count(*) n FROM owned").get()!.n);
    report.warnings.push(
      `Rewind ${count} exclusive character sheet${count === 1 ? "" : "s"}. Keep shared and visiting sheets, later characters, accounts, server tables and installed systems.`
    );
    for (const [table, clause] of scopes(r, "main")) {
      db.exec(`DELETE FROM main.${table} WHERE ${clause}`);
    }
    for (const [table, clause] of [...desired].reverse()) {
      const columns = db
        .prepare(`PRAGMA main.table_info(${table})`)
        .all()
        .map((c) => String(c.name));
      if (!columns.length || columns.some((c) => !/^\w+$/.test(c))) throw Error("Incompatible room schema.");
      const list = columns.map((column) => '"' + column + '"').join(",");
      try {
        db.exec(`INSERT INTO main.${table} (${list}) SELECT ${list} FROM saved.${table} WHERE ${clause}`);
      } catch {
        throw Error("Cannot restore " + table + " safely. Check for reused IDs, conflicting slugs or schema changes.");
      }
    }
    db.exec(`UPDATE main.backup_identity AS dst SET token=(
      SELECT src.token FROM saved.backup_identity src WHERE src.kind=dst.kind AND src.entity_id=dst.entity_id)
      WHERE (kind='rooms' AND entity_id=${r}) OR (kind='characters' AND entity_id IN (SELECT id FROM owned))`);
    if (target) {
      db.prepare("UPDATE main.rooms SET created_by=? WHERE id=?").run(target.created_by, r);
      db.exec(`UPDATE main.memberships AS seat SET active_character_id=(
        SELECT s.active_character_id FROM saved.memberships s JOIN main.characters c ON c.id=s.active_character_id
        WHERE s.room_id=seat.room_id AND s.account_id=seat.account_id AND c.owner_account_id=seat.account_id
      ) WHERE seat.room_id=${r} AND seat.role='player' AND EXISTS (
        SELECT 1 FROM saved.memberships s WHERE s.room_id=seat.room_id AND s.account_id=seat.account_id)`);
      report.warnings.push("Current membership, roles and invitations stay in place.");
    } else {
      const gm = db
        .prepare("SELECT id FROM main.accounts WHERE id=? AND account_role IN ('admin','gm')")
        .get(room.created_by);
      if (!gm) throw Error("The original room owner is no longer eligible to run this room.");
      db.prepare("INSERT INTO main.memberships(room_id,account_id,role) VALUES(?,?,'gm')").run(r, gm.id);
      report.warnings.push("Recover a deleted room with its original GM only. Invite players again.");
    }
    db.exec(`DELETE FROM main.room_admin_sessions WHERE room_id=${r}`);
    const invalid = db.prepare("PRAGMA main.foreign_key_check").get();
    if (invalid)
      throw Error(
        "Missing or conflicting dependency in " +
          invalid.table +
          ". Restore the whole server to a separate directory instead."
      );
    db.exec("COMMIT; PRAGMA foreign_keys=ON");
    integrity(db);
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

// Capture pins immutable originals to avoid holding up live writers while
// copying a library. Unlink these pins before publishing a trial or replacing
// the live tree, so even out-of-band edits cannot mutate another generation.
export function separateRoomFiles(root: string) {
  const temporary = path.join(path.dirname(root), "detached-file");
  for (const folder of ["uploads", "systems"]) {
    const base = path.join(root, folder);
    if (!fs.existsSync(base)) continue;
    for (const file of filesUnder(base)) {
      const target = path.join(base, file);
      if (fs.lstatSync(target).nlink <= 1) continue;
      copyFile(target, temporary);
      fs.renameSync(temporary, target);
    }
  }
}

// Both directories are private scratch copies. Nothing touched here is live.
export async function prepareRoom(saved: string, current: string, roomId: number, report: BackupPreview) {
  report.room = report.rooms.find((r) => r.id === roomId);
  if (!report.room) throw Error("This backup has no such room.");
  capture(current, { allowMissingUploads: true });
  const id = report.room.system;
  const expected = report.systems.find((s) => s.id === id);
  if (
    !expected ||
    !fs.existsSync(path.join(current, "systems", id)) ||
    (await installedHash(current, id)) !== expected.hash
  )
    throw Error(
      "This room needs the exact backed-up system files. Restore the full backup separately or install the matching version."
    );
  const { required, retained } = withDatabase(
    path.join(current, database),
    (db) => {
      const currentSystem = installed(db).find((s) => s.id === id);
      if (!currentSystem || currentSystem.version !== expected.version)
        throw Error("The room system version differs. Install the backed-up release first.");
      transferRoom(db, path.join(saved, database), roomId, report);
      return { required: uploads(db), retained: uploads(db, roomId) };
    },
    false
  );
  const existing = path.join(current, "uploads");
  if (fs.existsSync(existing)) {
    for (const name of fs.readdirSync(existing))
      if (!required.has("uploads/" + name)) fs.unlinkSync(path.join(existing, name));
  }
  for (const file of required.keys()) {
    const dest = path.join(current, file),
      src = path.join(saved, file);
    if (!retained.has(file)) {
      // Only unlink the private staging pin. Use the verified original even
      // when the damaged live copy happens to have the correct byte count.
      fs.rmSync(dest, { force: true });
      copyFile(src, dest, true);
    } else if (!fs.existsSync(dest)) throw Error("Missing or incomplete retained " + file);
    else if (fs.existsSync(src) && (await fileHash(dest)) !== (await fileHash(src)))
      throw Error("Conflicting upload names. No files were replaced.");
  }
  probe(current);
}
