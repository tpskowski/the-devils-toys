import {
  groupAssetDefinitions,
  groupPageForConfiguration,
  GROUP_ASSET_PROFILE_KEY,
  type GameSystem,
  type resolveSystemConfiguration
} from "@devils-toys/shared";
import { all, db, one } from "./db.js";
import { catalogKey, npcCatalog } from "./npcs.js";
import { detachCharacterForDeletion } from "./character-links.js";
import { characterIsAdmitted } from "./character-context.js";
import { readItemCatalog } from "./item-catalog.js";
import { removeStoredPortrait } from "./portrait-files.js";

type Selection = ReturnType<typeof resolveSystemConfiguration>;

/** Snapshot admission before writing the new configuration. Only newly incompatible PCs leave. */
export function admittedRoomCharacters(roomId: number) {
  return all<{ id: number; pool: number; portrait_stored_name: string | null }>(
    `SELECT id, owner_account_id IS NULL AND pool_room_id = ? AS pool, portrait_stored_name FROM characters
    WHERE (owner_account_id IS NULL AND pool_room_id = ?)
    OR id IN (SELECT active_character_id FROM memberships WHERE room_id = ?)
    OR id IN (SELECT character_id FROM encounter_combatants JOIN encounters ON encounters.id = encounter_id WHERE room_id = ?)`,
    roomId,
    roomId,
    roomId,
    roomId
  ).filter((row) => characterIsAdmitted(row.id, roomId));
}

export function removeModuleAssets(
  roomId: number,
  system: GameSystem,
  before: Selection,
  after: Selection,
  characters: ReturnType<typeof admittedRoomCharacters>
) {
  const portraits: (string | null)[] = [];
  const keys = new Set(npcCatalog(system.id, after.configuration).map(catalogKey));
  const previousCatalog = npcCatalog(system.id, before.configuration);
  const removedKeys = new Set(previousCatalog.map(catalogKey).filter((key) => !keys.has(key)));
  const deleteNpcs = db.prepare(
    "DELETE FROM custom_npcs WHERE room_id = ? AND (catalog_key = ? OR source_catalog_key = ?)"
  );
  for (const key of removedKeys) deleteNpcs.run(roomId, key, key);

  if (removedKeys.size) {
    const deleteLegacyNpc = db.prepare("DELETE FROM custom_npcs WHERE id = ? AND room_id = ?");
    for (const npc of all<{ id: number; notes: string }>(
      `SELECT id, notes FROM custom_npcs
       WHERE room_id = ? AND spawned = 1 AND catalog_key IS NULL AND source_catalog_key IS NULL`,
      roomId
    )) {
      // Legacy spawns kept the source text even when the GM gave the combatant a new name.
      // A missing or shared text cannot establish which module owns the row.
      if (!npc.notes.trim()) continue;
      const sources = previousCatalog.filter((entry) => entry.markdown === npc.notes);
      if (sources.length === 1 && removedKeys.has(catalogKey(sources[0]))) deleteLegacyNpc.run(npc.id, roomId);
    }
  }

  const oldPage = groupPageForConfiguration(system, before);
  const page = groupPageForConfiguration(system, after);
  const byKind = new Map(groupAssetDefinitions(page).map((asset) => [asset.kind, asset]));
  for (const old of groupAssetDefinitions(oldPage)) {
    const next = byKind.get(old.kind);
    for (const row of all<{ id: number; sheet_json: string; portrait_stored_name: string | null }>(
      "SELECT id, sheet_json, portrait_stored_name FROM group_assets WHERE room_id = ? AND kind = ?",
      roomId,
      old.kind
    )) {
      const profile = JSON.parse(row.sheet_json)[GROUP_ASSET_PROFILE_KEY] ?? old.defaultProfile;
      if (next && (!old.profiles?.some((p) => p.id === profile) || next.profiles?.some((p) => p.id === profile)))
        continue;
      db.prepare("DELETE FROM group_assets WHERE room_id = ? AND id = ?").run(roomId, row.id);
      portraits.push(row.portrait_stored_name);
    }
  }
  if (oldPage?.hirelings && !page?.hirelings) {
    for (const row of all<{ portrait_stored_name: string | null }>(
      "SELECT portrait_stored_name FROM group_hirelings WHERE room_id = ?",
      roomId
    ))
      portraits.push(row.portrait_stored_name);
    db.prepare("DELETE FROM group_hirelings WHERE room_id = ?").run(roomId);
  }
  if (oldPage?.obligations && !page?.obligations)
    db.prepare("DELETE FROM group_obligations WHERE room_id = ?").run(roomId);
  const state = one<{ group_json: string }>("SELECT group_json FROM room_state WHERE room_id = ?", roomId);
  if (state) {
    const fields = new Set(page?.sections.flatMap((s) => s.fields.map((f) => f.key)));
    const data = JSON.parse(state.group_json);
    for (const section of oldPage?.sections ?? [])
      for (const field of section.fields) if (!fields.has(field.key)) delete data[field.key];
    db.prepare("UPDATE room_state SET group_json = ?, group_revision = group_revision + 1 WHERE room_id = ?").run(
      JSON.stringify(data),
      roomId
    );
  }
  const lost = new Set(before.moduleIds.filter((id) => !after.moduleIds.includes(id)));
  for (const item of Object.values(readItemCatalog(system.id).lists).flat()) {
    if (item.requires?.some((id) => lost.has(id)))
      db.prepare("DELETE FROM room_retired_items WHERE room_id = ? AND item_id = ?").run(roomId, item.id);
  }
  db.prepare(
    `DELETE FROM room_items WHERE room_id = ? AND EXISTS (SELECT 1 FROM json_each(item_json,'$.requires') WHERE value IN (SELECT value FROM json_each(?)))`
  ).run(roomId, JSON.stringify([...lost]));
  const incompatible = characters.filter((pc) => !characterIsAdmitted(pc.id, roomId));
  for (const pc of incompatible) {
    db.prepare("UPDATE memberships SET active_character_id = NULL WHERE room_id = ? AND active_character_id = ?").run(
      roomId,
      pc.id
    );
    db.prepare(
      "DELETE FROM encounter_combatants WHERE character_id = ? AND encounter_id IN (SELECT id FROM encounters WHERE room_id = ?)"
    ).run(pc.id, roomId);
    db.prepare("DELETE FROM room_tags WHERE character_id = ? AND room_id = ?").run(pc.id, roomId);
    if (pc.pool) {
      detachCharacterForDeletion(pc.id);
      db.prepare("DELETE FROM characters WHERE id = ? AND pool_room_id = ? AND owner_account_id IS NULL").run(
        pc.id,
        roomId
      );
      portraits.push(pc.portrait_stored_name);
    }
  }
  return portraits;
}

export function discardUnusedPortraits(portraits: (string | null)[]) {
  for (const name of new Set(portraits))
    if (
      name &&
      !one(
        `SELECT 1 FROM media WHERE stored_name = ? UNION ALL SELECT 1 FROM characters WHERE portrait_stored_name = ? UNION ALL SELECT 1 FROM group_hirelings WHERE portrait_stored_name = ? UNION ALL SELECT 1 FROM group_assets WHERE portrait_stored_name = ? LIMIT 1`,
        name,
        name,
        name,
        name
      )
    )
      removeStoredPortrait(name);
}
