import type express from "express";
import type { RoomConfigAccess, RoomRuleSettings, SystemId, ThemeId } from "@devils-toys/shared";
import type { AuthAccount, AuthedRequest } from "./auth.js";
import { roomRole } from "./auth.js";
import { all, one } from "./db.js";
import { roomRules } from "./system-rules.js";
import { characterWizardOnEntry } from "./systems.js";

/**
 * Who may open a room's configuration, in one place because Room Config is a
 * second surface onto rooms and a second copy of this rule is a second chance to
 * get it wrong. It says three things:
 *
 * - a **player** configures nothing, in any room, ever;
 * - a **GM** configures the rooms their membership makes them GM of, and no
 *   others — being a GM-level account is not on its own enough;
 * - an **admin** seated as a player must assume access for this session first.
 *
 * The admin case is the reason this module exists. `roomRole` answers from
 * `memberships` alone, so an admin who never joined a room has no role in it and
 * reaches nothing. Widening `roomRole` to cover them would hand admins GM
 * presence, GM-only broadcasts, and GM roll privacy in every room at the same
 * time, so the widening lives here and applies only to configuration routes.
 *
 * Nothing here makes an admin a member. `roomMembers` and presence keep reading
 * `memberships`, and an admin configuring a room is not at its table.
 */

/** A room as the panel's selector lists it. */
export interface ConfigurableRoom {
  id: number;
  name: string;
  system: SystemId;
  theme: ThemeId;
  archived: boolean;
  calendarEnabled: boolean;
  mapNotationEnabled: boolean;
  musicEnabled: boolean;
  wikiEnabled: boolean;
  characterWizardOnEntry?: boolean;
  /** Where the room stands on its system's optional rules, already resolved. */
  rules: RoomRuleSettings;
  access: RoomConfigAccess;
  requiresPrivacyScreen?: boolean;
}

interface RoomRow {
  id: number;
  name: string;
  system: SystemId;
  theme: ThemeId;
  archived: number;
  calendar_enabled: number;
  map_notation_enabled: number;
  music_enabled: number;
  wiki_enabled: number;
  character_wizard_on_entry: number | null;
}

const roomColumns =
  "id, name, system, theme, archived, calendar_enabled, map_notation_enabled, music_enabled, wiki_enabled, character_wizard_on_entry";
const prefixedRoomColumns = roomColumns
  .split(", ")
  .map((column) => `r.${column}`)
  .join(", ");

function publicRoom(row: RoomRow, access: RoomConfigAccess): ConfigurableRoom {
  return {
    id: row.id,
    name: row.name,
    system: row.system,
    theme: row.theme,
    archived: Boolean(row.archived),
    calendarEnabled: Boolean(row.calendar_enabled),
    mapNotationEnabled: Boolean(row.map_notation_enabled),
    musicEnabled: Boolean(row.music_enabled),
    wikiEnabled: Boolean(row.wiki_enabled),
    characterWizardOnEntry: characterWizardOnEntry(row.system, row.character_wizard_on_entry),
    rules: roomRules(row.id, row.system),
    access
  };
}

/**
 * Whether this account may configure this room, and on what footing. Returns
 * undefined for a room that does not exist as well as for one the account may
 * not reach, so a caller cannot accidentally tell the two apart.
 */
export function roomConfigAccess(
  account: AuthAccount,
  roomId: number,
  sessionId?: string
): RoomConfigAccess | undefined {
  if (!Number.isInteger(roomId) || roomId <= 0) return;
  const membership = roomRole(account.id, roomId, sessionId);
  if (account.role === "player" || membership === "player") return;
  // `is_admin` is written from `account_role` at the single site that changes a
  // role, so the two cannot disagree; this reads the same field the rest of the
  // server's admin checks read.
  if (account.isAdmin) return one<{ id: number }>("SELECT id FROM rooms WHERE id = ?", roomId) ? "admin" : undefined;
  return membership === "gm" ? "gm" : undefined;
}

/** A player membership takes precedence over server administration. */
export function roomAccessRole(account: AuthAccount, roomId: number): "gm" | "player" | undefined {
  if (roomConfigAccess(account, roomId)) return "gm";
  return roomRole(account.id, roomId);
}

/**
 * The rooms this account may configure. Archived rooms are included and marked:
 * retiring a room is exactly when a GM wants to go and tidy it up.
 */
export function configurableRooms(account: AuthAccount): ConfigurableRoom[] {
  if (account.role === "player") return [];
  if (account.isAdmin)
    return all<RoomRow & { role: "gm" | "player" | null }>(
      `SELECT ${prefixedRoomColumns}, m.role FROM rooms r
       LEFT JOIN memberships m ON m.room_id = r.id AND m.account_id = ?
       ORDER BY r.archived, r.name`,
      account.id
    )
      .filter((row) => row.role !== "player" || roomRole(account.id, row.id) === "gm")
      .map((row) => ({ ...publicRoom(row, "admin"), requiresPrivacyScreen: row.role === null }));
  return all<RoomRow>(
    `SELECT ${prefixedRoomColumns} FROM rooms r
       JOIN memberships m ON m.room_id = r.id
       WHERE m.account_id = ? AND m.role = 'gm'
       ORDER BY r.archived, r.name`,
    account.id
  ).map((row) => publicRoom(row, "gm"));
}

/** One room this account may configure, or undefined. */
export function configurableRoom(account: AuthAccount, roomId: number): ConfigurableRoom | undefined {
  const access = roomConfigAccess(account, roomId);
  if (!access) return;
  const row = one<RoomRow>(`SELECT ${roomColumns} FROM rooms WHERE id = ?`, roomId);
  return row && publicRoom(row, access);
}

/**
 * Route gate. Resolves `:roomId`, answers the request itself when the account
 * may not have it, and otherwise returns the id.
 *
 * A room the account may not configure and a room that does not exist get the
 * same 404, matching how `media.ts` and `group.ts` already refuse: a GM must not
 * be able to enumerate another GM's rooms by watching status codes.
 */
export function requireRoomConfig(req: AuthedRequest, res: express.Response): number | undefined {
  if (!req.account) {
    res.status(401).json({ error: "Sign in required." });
    return;
  }
  if (req.account.role === "player") {
    res.status(403).json({ error: "Room configuration is reserved for GMs and admins." });
    return;
  }
  const roomId = Number(req.params.roomId);
  if (!roomConfigAccess(req.account, roomId)) {
    res.status(404).json({ error: "Room not found." });
    return;
  }
  return roomId;
}
