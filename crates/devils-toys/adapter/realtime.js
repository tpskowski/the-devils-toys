import { all } from "./db.js";
import { inGameDisplayName } from "../../../server/src/display-name.js";
import { characterIsAdmitted } from "../../../server/src/character-context.js";
export function attachRealtime() {}
export function roomMembers(roomId) {
  const online = new Set(native("online", roomId));
  return all(
    "SELECT m.account_id,a.username,c.name AS character_name,m.active_character_id,m.role FROM memberships m JOIN accounts a ON a.id=m.account_id LEFT JOIN characters c ON c.id=m.active_character_id WHERE m.room_id=? ORDER BY m.role,a.username",
    roomId
  ).map((row) => {
    const admitted = row.active_character_id && characterIsAdmitted(row.active_character_id, roomId);
    return {
      accountId: row.account_id,
      username: row.username,
      displayName: inGameDisplayName(row.username, admitted ? row.character_name : null),
      activeCharacterId: admitted ? row.active_character_id : null,
      role: row.role,
      online: online.has(row.account_id)
    };
  });
}
globalThis.getMembers = (roomId) => JSON.stringify(roomMembers(roomId));
const push = (target, roomId, event, accountId) => native("broadcast", { target, roomId, event, accountId });
export const broadcastThemesChanged = () => push("everyone", 0, { type: "themes-updated" });
export const broadcastRoom = (id, event) => push("room", id, event);
export const broadcastRoomByRole = (id, build) => push("role", id, { gm: build("gm"), player: build("player") });
export const sendToRoomAccount = (id, account, event) => push("account", id, event, account);
export const sendToRoomGms = (id, event) => push("gm", id, event);
export const sendToRoomPlayers = (id, event) => push("player", id, event);
export const refreshRoomAccess = (id) => push("access", id, roomMembers(id));
export const refreshRoomPresence = (id) => push("presence", id, roomMembers(id));
export function refreshCharacterRosters(system) {
  for (const { id } of all("SELECT id FROM rooms WHERE system=?", system))
    broadcastRoom(id, { type: "characters-updated" });
}
export const disconnectSession = (id) => id && push("session", 0, id);
export const disconnectAccount = (account) => push("disconnect", 0, null, account);
