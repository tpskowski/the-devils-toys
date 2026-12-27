import { db } from "./db.js";

export * from "./easter-egg-messages.js";

/**
 * Easter-egg ledger: stable IDs make each surprise a once-per-room event and
 * leave one shared place to register the additional easter eggs planned later.
 */
export function claimRoomEasterEgg(roomId: number, eggId: string) {
  const result = db
    .prepare("INSERT OR IGNORE INTO room_easter_eggs (room_id, egg_id) VALUES (?, ?)")
    .run(roomId, eggId);
  return Boolean(result.changes);
}
