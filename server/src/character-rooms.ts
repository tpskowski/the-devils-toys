import { all, db, one } from "./db.js";
import { detachCharacterForDeletion } from "./character-links.js";

// Use the same home for management and room-scoped ownership changes.
// An active membership alone never transfers a visiting character.
export const characterHomeRoom = `COALESCE(c.pool_room_id, c.origin_room_id,
  (SELECT MIN(room_id) FROM legacy_character_rooms WHERE character_id = c.id))`;

export function belongsToRoom(characterId: number, roomId: number) {
  return Boolean(one(`SELECT 1 FROM characters c WHERE c.id = ? AND ${characterHomeRoom} = ?`, characterId, roomId));
}

// A room that merely offers visiting sheets has no claim on their lifecycle.
export const characterRoomLinks = `SELECT id AS character_id, COALESCE(pool_room_id, origin_room_id) AS room_id
  FROM characters WHERE COALESCE(pool_room_id, origin_room_id) IS NOT NULL
  UNION SELECT legacy.character_id, legacy.room_id FROM legacy_character_rooms legacy
    JOIN characters c ON c.id = legacy.character_id WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL
  UNION SELECT active_character_id, room_id FROM memberships WHERE active_character_id IS NOT NULL`;

export const hasActiveCharacterRoom = `EXISTS (
  SELECT 1 FROM (${characterRoomLinks}) link JOIN rooms active ON active.id = link.room_id
  WHERE link.character_id = c.id AND active.archived = 0)`;

const affectedCharacters = `WITH links AS (${characterRoomLinks})
  SELECT c.id, c.portrait_stored_name FROM characters c JOIN links here ON here.character_id = c.id JOIN rooms target ON target.id = here.room_id
  WHERE here.room_id = ? AND NOT EXISTS (
    SELECT 1 FROM links other JOIN rooms r ON r.id = other.room_id
    WHERE other.character_id = c.id AND other.room_id <> here.room_id AND (r.archived = 0 OR target.archived = 1))`;

export function roomCharacterImpact(roomId: number) {
  return one<{ count: number }>(`SELECT COUNT(*) AS count FROM (${affectedCharacters})`, roomId)!.count;
}

// Called inside the room deletion transaction, before foreign keys remove the links.
export function deleteRoomCharacters(roomId: number) {
  const affected = all<{ id: number; portrait_stored_name: string | null }>(affectedCharacters, roomId);
  for (const character of affected) {
    detachCharacterForDeletion(character.id);
    db.prepare("UPDATE memberships SET active_character_id = NULL WHERE active_character_id = ?").run(character.id);
    db.prepare("DELETE FROM characters WHERE id = ?").run(character.id);
  }
  // Preserve a home for survivors, even after the player switches their active sheet.
  db.prepare(
    `WITH links AS MATERIALIZED (${characterRoomLinks})
    UPDATE characters AS c SET origin_room_id = (
      SELECT link.room_id FROM links link JOIN rooms r ON r.id = link.room_id
      WHERE link.character_id = c.id AND r.id <> ? ORDER BY r.archived, r.id LIMIT 1
    ) WHERE COALESCE(c.pool_room_id, c.origin_room_id) = ?`
  ).run(roomId, roomId);
  return affected.flatMap((character) => (character.portrait_stored_name ? [character.portrait_stored_name] : []));
}
