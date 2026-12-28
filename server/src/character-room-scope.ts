// A room that merely offers visiting sheets has no claim on their lifecycle.
export const characterRoomLinks = `SELECT id AS character_id, COALESCE(pool_room_id, origin_room_id) AS room_id
  FROM characters WHERE COALESCE(pool_room_id, origin_room_id) IS NOT NULL
  UNION SELECT legacy.character_id, legacy.room_id FROM legacy_character_rooms legacy
    JOIN characters c ON c.id = legacy.character_id WHERE c.pool_room_id IS NULL AND c.origin_room_id IS NULL
  UNION SELECT active_character_id, room_id FROM memberships WHERE active_character_id IS NOT NULL`;

export const hasActiveCharacterRoom = `EXISTS (
  SELECT 1 FROM (${characterRoomLinks}) link JOIN rooms active ON active.id = link.room_id
  WHERE link.character_id = c.id AND active.archived = 0)`;
