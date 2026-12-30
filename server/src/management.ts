import { returningChoiceConflict, returningChoiceError } from "./class-reservations.js";
import { roomThemeSchema } from "./themes.js";
import { themeRouter } from "./theme-routes.js";
import { accountInputs } from "./account-schema.js";
import { createPasswordReset } from "./password-resets.js";
import { seatableAccounts } from "./invitation-utils.js";
import express from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { type AccountRole, type SystemId, type ThemeId } from "@devils-toys/shared";
import type { AuthedRequest, AuthAccount } from "./auth.js";
import { requireAuth, roomRole } from "./auth.js";
import { maintenanceInput, setMaintenance, maintenanceBlocked } from "./maintenance.js";
import { all, db, one } from "./db.js";
import { removeStoredPortrait } from "./portrait-files.js";
import { broadcastRoom, disconnectAccount, refreshRoomAccess } from "./realtime.js";
import { allSystems, characterWarningsFor, characterWizardOnEntry, systemIdSchema, systemOrThrow } from "./systems.js";
import { isSystemOffered } from "./system-registry.js";
import { canCreateAccountRole, requiresRoomTransferConfirmation } from "./account-role-permissions.js";
import {
  canAssignRoomGm,
  canCreateRoomForAnother,
  canDeleteRoom,
  canHoldRoomGm
} from "./room-management-permissions.js";
import { hasActiveCharacterRoom } from "./character-room-scope.js";
import { characterHomeRoom, roomCharacterImpact } from "./character-rooms.js";
import { assignRoomGm, createRoom, deleteRoom } from "./rooms.js";
import { characterSheetDefaults } from "./sheet-choices.js";
import { characterAdmission, characterRules, newRoomCharacterRules } from "./character-context.js";
import { characterRuleContextSchema } from "./system-schema.js";
import { choiceTaken, choiceConflict, initialChoiceConflict } from "./class-reservations.js";
import { characterSheet, linkedCharacterIds, detachCharacterForDeletion } from "./character-links.js";

export const managementRouter = express.Router();

managementRouter.use("/management/themes", themeRouter);

managementRouter.put("/management/maintenance", requireAuth, (req: AuthedRequest, res) => {
  if (!req.account!.isAdmin)
    return res.status(403).json({ error: "Only an administrator can change maintenance mode." });
  const input = maintenanceInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Check the maintenance setting and message." });
  res.json(setMaintenance(input.data));
});

interface ManagedRoom {
  id: number;
  name: string;
  system: SystemId;
}

/**
 * A room as the Rooms section lists it: the room itself, whoever runs it, and
 * whoever plays in it. The panel manages a room from the room's own side, so it
 * needs the cast in one payload rather than assembling it from the accounts.
 */
interface ManagedRoomRecord extends ManagedRoom {
  affectedCharacterCount: number;
  theme: ThemeId;
  archived: boolean;
  gm: { id: number; username: string } | null;
  players: { id: number; username: string }[];
}

interface RoomRow extends ManagedRoom {
  theme: ThemeId;
  archived: number;
}

interface ManagedPlayer {
  id: number;
  username: string;
  is_admin: number;
  account_role: AccountRole;
  created_by: number | null;
  created_at: string;
}

interface ManagedCharacter {
  rule_context_json?: string | null;
  id: number;
  system: SystemId;
  owner_account_id: number | null;
  owner_username: string | null;
  pool_room_id: number | null;
  room_name: string | null;
  home_room_id: number | null;
  archived: number;
  created_by: number | null;
  name: string;
  sheet_json: string;
  portrait_stored_name: string | null;
  updated_at: string;
}

const asyncRoute =
  (handler: (req: AuthedRequest, res: express.Response) => Promise<unknown> | unknown) =>
  async (req: AuthedRequest, res: express.Response, next: express.NextFunction) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };

function managedRooms(account: AuthAccount): RoomRow[] {
  if (account.isAdmin)
    return all<RoomRow & { role: "gm" | "player" | null }>(
      `SELECT r.id, r.name, r.system, r.theme, r.archived, m.role FROM rooms r
       LEFT JOIN memberships m ON m.room_id = r.id AND m.account_id = ?
       ORDER BY r.archived, r.name`,
      account.id
    ).filter((room) => room.role !== "player" || roomRole(account.id, room.id) === "gm");
  if (account.role === "player") return [];
  return all<RoomRow>(
    `SELECT r.id, r.name, r.system, r.theme, r.archived FROM rooms r
       JOIN memberships m ON m.room_id = r.id
       WHERE m.account_id = ? AND m.role = 'gm'
       ORDER BY r.archived, r.name`,
    account.id
  );
}

/**
 * The managed rooms with their cast attached. One query for every membership
 * rather than one per room, since an admin's ledger is every room on the server.
 */
function roomRecords(rooms: RoomRow[]): ManagedRoomRecord[] {
  if (rooms.length === 0) return [];
  const members = all<{ room_id: number; id: number; username: string; role: "gm" | "player" }>(
    `SELECT m.room_id, a.id, a.username, m.role FROM memberships m
       JOIN accounts a ON a.id = m.account_id
       WHERE m.room_id IN (${rooms.map(() => "?").join(",")})
       ORDER BY a.username`,
    ...rooms.map((room) => room.id)
  );
  return rooms.map((room) => {
    const cast = members.filter((member) => member.room_id === room.id);
    const gm = cast.find((member) => member.role === "gm");
    return {
      id: room.id,
      name: room.name,
      system: room.system,
      theme: room.theme,
      archived: Boolean(room.archived),
      affectedCharacterCount: roomCharacterImpact(room.id),
      gm: gm ? { id: gm.id, username: gm.username } : null,
      players: cast
        .filter((member) => member.role === "player")
        .map((member) => ({ id: member.id, username: member.username }))
    };
  });
}

/**
 * The accounts an admin may seat as a room's GM. A player-level account is not
 * among them — `canHoldRoomGm` says why — and the admin doing the seating is,
 * since making a room for yourself is the ordinary case.
 */
function roomGmCandidates() {
  return all<{ id: number; username: string; account_role: AccountRole }>(
    "SELECT id, username, account_role FROM accounts ORDER BY username"
  )
    .filter((account) => canHoldRoomGm(account.account_role))
    .map((account) => ({ id: account.id, username: account.username, role: account.account_role }));
}

function managerContext(req: AuthedRequest, res: express.Response) {
  const rooms = managedRooms(req.account!);
  if (req.account!.role === "player") {
    res.status(403).json({ error: "Player and character management is reserved for admins and GMs." });
    return;
  }
  const roomIds = new Set(rooms.map((room) => room.id));
  const allPlayers = all<ManagedPlayer>(
    "SELECT id, username, is_admin, account_role, created_by, created_at FROM accounts ORDER BY username"
  );
  const roomPlayers =
    rooms.length === 0
      ? new Set<number>()
      : new Set(
          all<{ account_id: number }>(
            `SELECT DISTINCT account_id FROM memberships
             WHERE role = 'player' AND room_id IN (${rooms.map(() => "?").join(",")})`,
            ...rooms.map((room) => room.id)
          ).map((item) => item.account_id)
        );
  const players = allPlayers.filter(
    (player) =>
      player.id !== req.account!.id &&
      (req.account!.isAdmin ||
        (player.account_role === "player" &&
          !player.is_admin &&
          (player.created_by === req.account!.id || roomPlayers.has(player.id))))
  );
  // Seating someone grants no authority over their account or their other characters.
  const characterRoomIds =
    req.account!.isAdmin && req.method === "GET" && req.query.includePrivate !== "true"
      ? new Set(rooms.filter((room) => roomRole(req.account!.id, room.id) === "gm").map((room) => room.id))
      : roomIds;
  return {
    rooms,
    roomIds,
    characterRoomIds,
    players,
    playerIds: new Set(players.map((player) => player.id)),
    playerCandidates: all<Pick<ManagedPlayer, "id" | "username" | "account_role">>(
      `${seatableAccounts} ORDER BY a.username`
    ).map(({ id, username, account_role }) => ({ id, username, role: account_role }))
  };
}

const managedCharacterSelect = `SELECT c.*, NOT ${hasActiveCharacterRoom} AS archived,
  a.username AS owner_username, r.name AS room_name, r.id AS home_room_id
  FROM characters c LEFT JOIN accounts a ON a.id = c.owner_account_id
  LEFT JOIN rooms r ON r.id = ${characterHomeRoom}`;

function manageableCharacterRows(context: NonNullable<ReturnType<typeof managerContext>>, account: AuthAccount) {
  const rows = all<ManagedCharacter>(`${managedCharacterSelect} ORDER BY c.name`);
  return rows.filter((character) =>
    character.home_room_id !== null
      ? context.characterRoomIds.has(character.home_room_id)
      : account.isAdmin || character.created_by === account.id
  );
}

function playerMemberships(playerId: number, roomIds: Set<number>) {
  return all<{ id: number; name: string; system: SystemId }>(
    `SELECT r.id, r.name, r.system FROM memberships m
       JOIN rooms r ON r.id = m.room_id
       WHERE m.account_id = ? AND m.role = 'player'
       ORDER BY r.name`,
    playerId
  ).filter((room) => roomIds.has(room.id));
}

function managedGameRoomsForAccount(accountId: number) {
  return all<ManagedRoom>(
    `SELECT DISTINCT r.id, r.name, r.system FROM rooms r
       LEFT JOIN memberships m ON m.room_id = r.id AND m.account_id = ? AND m.role = 'gm'
       WHERE r.created_by = ? OR m.account_id IS NOT NULL
       ORDER BY r.name`,
    accountId,
    accountId
  );
}

function publicCharacter(row: ManagedCharacter) {
  let sheet: Record<string, unknown> = {};
  try {
    sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
  } catch {
    // Existing malformed data is presented as an empty sheet and can be repaired in the room editor.
  }
  return {
    id: row.id,
    system: row.system,
    name: row.name,
    ownerAccountId: row.owner_account_id,
    ownerUsername: row.owner_username,
    roomId: row.home_room_id,
    archived: Boolean(row.archived),
    roomName: row.room_name,
    warnings: characterWarningsFor(row.system, sheet),
    updatedAt: row.updated_at
  };
}

function broadcastCharacter(row: Pick<ManagedCharacter, "system" | "owner_account_id" | "pool_room_id">) {
  const roomIds = new Set<number>();
  if (row.pool_room_id) roomIds.add(row.pool_room_id);
  if (row.owner_account_id) {
    for (const membership of all<{ room_id: number }>(
      `SELECT m.room_id FROM memberships m JOIN rooms r ON r.id = m.room_id
       WHERE m.account_id = ? AND r.system = ?`,
      row.owner_account_id,
      row.system
    ))
      roomIds.add(membership.room_id);
  }
  for (const roomId of roomIds) broadcastRoom(roomId, { type: "characters-updated" });
}

managementRouter.get("/management", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  res.json({
    viewerRole: req.account!.role,
    // Named rather than implied: the Rooms section offers the reader their own
    // account as a room's GM, and "me" is not something a list of usernames says.
    viewerAccountId: req.account!.id,
    rooms: roomRecords(context.rooms),
    playerCandidates: context.playerCandidates,
    characterRoomIds: [...context.characterRoomIds],
    // Only an admin seats somebody else, so nobody else is sent the roster to
    // seat them from.
    gmCandidates: req.account!.isAdmin ? roomGmCandidates() : [],
    players: context.players.map((player) => ({
      id: player.id,
      username: player.username,
      role: player.account_role,
      createdAt: player.created_at,
      rooms: playerMemberships(player.id, context.roomIds),
      ownedRooms: req.account!.isAdmin ? managedGameRoomsForAccount(player.id) : []
    })),
    characters: manageableCharacterRows(context, req.account!).map(publicCharacter),
    systems: allSystems().map(({ id, name, glyph }) => ({
      id,
      name,
      glyph,
      defaultCharacterWizardOnEntry: characterWizardOnEntry(id)
    }))
  });
});

/*
 * The Rooms section.
 *
 * A room's cast is managed from both ends: an account's rooms under Accounts,
 * and a room's accounts under Rooms. Both write the same memberships, so the
 * player assignment routes further down serve either direction, and only the
 * room itself — making one, handing it over, destroying it — is new here.
 */

/** One room as the section lists it, for the response to a change. */
function roomRecord(roomId: number) {
  const row = one<RoomRow>("SELECT id, name, system, theme, archived FROM rooms WHERE id = ?", roomId)!;
  return roomRecords([row])[0];
}

/** The account being seated as a GM, or a refusal saying why it cannot be. */
function gmToSeat(accountId: number, res: express.Response) {
  const account = one<{ id: number; username: string; account_role: AccountRole }>(
    "SELECT id, username, account_role FROM accounts WHERE id = ?",
    accountId
  );
  if (!account) {
    res.status(404).json({ error: "Account not found." });
    return;
  }
  if (!canHoldRoomGm(account.account_role)) {
    res.status(409).json({
      error: `${account.username} is a player account. Make them a game master before giving them a room to run.`
    });
    return;
  }
  return account;
}

managementRouter.post("/management/rooms", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(80),
      system: systemIdSchema,
      characterWizardOnEntry: z.boolean().optional(),
      theme: roomThemeSchema.optional(),
      gmAccountId: z.number().int().positive().optional()
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid room." });
  // Registered but retired: the rooms already on it keep working, and this is
  // the difference between retiring a system and deleting one.
  if (!isSystemOffered(parsed.data.system))
    return res
      .status(409)
      .json({ error: `${systemOrThrow(parsed.data.system).name} is retired and cannot take new rooms.` });
  const gmAccountId = parsed.data.gmAccountId ?? req.account!.id;
  if (gmAccountId !== req.account!.id && !canCreateRoomForAnother(req.account!.role))
    return res.status(403).json({ error: "Only an admin can make a room for somebody else to run." });
  const gm = gmToSeat(gmAccountId, res);
  if (!gm) return;
  const theme = parsed.data.theme ?? systemOrThrow(parsed.data.system).defaultTheme;
  if (parsed.data.characterWizardOnEntry !== undefined && characterWizardOnEntry(parsed.data.system) === undefined)
    return res.status(400).json({ error: "This system has no character wizard." });
  const roomId = createRoom({
    name: parsed.data.name,
    system: parsed.data.system,
    theme,
    gmAccountId: gm.id,
    characterWizardOnEntry: parsed.data.characterWizardOnEntry
  });
  res.status(201).json({ room: roomRecord(roomId) });
});

managementRouter.patch("/management/rooms/:roomId", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const roomId = Number(req.params.roomId);
  if (!context.roomIds.has(roomId)) return res.status(404).json({ error: "Room not found." });
  if (!canAssignRoomGm(req.account!.role))
    return res.status(403).json({ error: "Only an admin can hand a room to a different GM." });
  const parsed = z.object({ gmAccountId: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose the account that will run this room." });
  const gm = gmToSeat(parsed.data.gmAccountId, res);
  if (!gm) return;
  if (returningChoiceConflict(roomId, gm.id)) return res.status(409).json({ error: returningChoiceError });
  assignRoomGm(roomId, gm.id);
  // Whoever was running it a moment ago is sitting in it as a player now, and
  // is told so where they sit rather than being signed out: the session is
  // still theirs, only their standing in this one room has changed.
  refreshRoomAccess(roomId);
  res.json({ room: roomRecord(roomId) });
});

managementRouter.delete("/management/rooms/:roomId", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  if (!canDeleteRoom(req.account!.role))
    return res.status(403).json({ error: "Only an admin can delete a room. Archive it instead." });
  const roomId = Number(req.params.roomId);
  if (!context.roomIds.has(roomId)) return res.status(404).json({ error: "Room not found." });
  if (req.body?.expectedCharacterCount !== undefined && req.body.expectedCharacterCount !== roomCharacterImpact(roomId))
    return res.status(409).json({ error: "The character count changed. Refresh the room before deleting it." });
  if (!deleteRoom(roomId)) return res.status(404).json({ error: "Room not found." });
  refreshRoomAccess(roomId);
  res.status(204).end();
});

managementRouter.post(
  "/management/players",
  requireAuth,
  asyncRoute(async (req, res) => {
    const context = managerContext(req, res);
    if (!context) return;
    const parsed = accountInputs.manage.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid account." });
    if (!canCreateAccountRole(req.account!.role, parsed.data.role))
      return res.status(403).json({ error: "GMs can only create player-level accounts." });
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    if (maintenanceBlocked(req, res)) return;
    try {
      const result = db
        .prepare(
          "INSERT INTO accounts (username, password_hash, is_admin, account_role, created_by) VALUES (?, ?, ?, ?, ?)"
        )
        .run(
          parsed.data.username,
          passwordHash,
          parsed.data.role === "admin" ? 1 : 0,
          parsed.data.role,
          req.account!.id
        );
      res.status(201).json({
        player: {
          id: Number(result.lastInsertRowid),
          username: parsed.data.username,
          role: parsed.data.role,
          rooms: [],
          ownedRooms: []
        }
      });
    } catch (error) {
      if (String(error).includes("UNIQUE")) return res.status(409).json({ error: "That username is already in use." });
      throw error;
    }
  })
);

managementRouter.post("/management/players/:playerId/password-reset", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const playerId = Number(req.params.playerId);
  if (!context.playerIds.has(playerId)) return res.status(404).json({ error: "Player not found." });
  res.set("Cache-Control", "no-store").json(createPasswordReset(playerId));
});

managementRouter.patch(
  "/management/players/:playerId/password",
  requireAuth,
  asyncRoute(async (req, res) => {
    const context = managerContext(req, res);
    if (!context) return;
    const playerId = Number(req.params.playerId);
    if (!context.playerIds.has(playerId)) return res.status(404).json({ error: "Player not found." });
    const parsed = accountInputs.password.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Passwords must contain 14–128 characters." });
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    if (maintenanceBlocked(req, res)) return;
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(passwordHash, playerId);
      db.prepare("DELETE FROM sessions WHERE account_id = ?").run(playerId);
      disconnectAccount(playerId);
      db.exec("COMMIT");
      res.status(204).end();
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  })
);

managementRouter.patch("/management/players/:playerId/role", requireAuth, (req: AuthedRequest, res) => {
  if (!req.account!.isAdmin) return res.status(403).json({ error: "Only admins can change account roles." });
  const context = managerContext(req, res);
  if (!context) return;
  const playerId = Number(req.params.playerId);
  if (!Number.isInteger(playerId) || playerId === req.account!.id || !context.playerIds.has(playerId))
    return res.status(404).json({ error: "Account not found." });
  const parsed = z
    .object({
      role: z.enum(["admin", "gm", "player"]),
      confirmRoomTransfer: z.boolean().default(false)
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid account role." });

  const roomsToTransfer = managedGameRoomsForAccount(playerId);
  if (requiresRoomTransferConfirmation(parsed.data.role, roomsToTransfer.length) && !parsed.data.confirmRoomTransfer) {
    return res.status(409).json({
      error: `Downgrading this account will transfer ${roomsToTransfer.length === 1 ? "their room" : "their rooms"} to you. Confirm the role change to continue.`
    });
  }

  if (
    parsed.data.role === "player" &&
    roomsToTransfer.some((room) => returningChoiceConflict(room.id, req.account!.id))
  )
    return res.status(409).json({ error: returningChoiceError });
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE accounts SET account_role = ?, is_admin = ? WHERE id = ?").run(
      parsed.data.role,
      parsed.data.role === "admin" ? 1 : 0,
      playerId
    );
    // A later promotion must require fresh confirmation in every room.
    if (parsed.data.role !== "admin") db.prepare("DELETE FROM room_admin_sessions WHERE account_id = ?").run(playerId);
    if (parsed.data.role === "player") {
      for (const room of roomsToTransfer) {
        db.prepare("UPDATE memberships SET role = 'player' WHERE room_id = ? AND account_id = ?").run(
          room.id,
          playerId
        );
        db.prepare(
          `INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'gm')
           ON CONFLICT(room_id, account_id) DO UPDATE SET role = 'gm'`
        ).run(room.id, req.account!.id);
        db.prepare("UPDATE rooms SET created_by = ? WHERE id = ?").run(req.account!.id, room.id);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  disconnectAccount(playerId);
  for (const room of roomsToTransfer) refreshRoomAccess(room.id);
  res.status(204).end();
});

managementRouter.put("/management/players/:playerId/rooms/:roomId", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const playerId = Number(req.params.playerId);
  const roomId = Number(req.params.roomId);
  if (!context.playerCandidates.some((candidate) => candidate.id === playerId))
    return res.status(404).json({ error: "Player not found." });
  if (!context.roomIds.has(roomId)) return res.status(403).json({ error: "You cannot manage that room." });
  if (returningChoiceConflict(roomId, playerId)) return res.status(409).json({ error: returningChoiceError });
  try {
    db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'player')").run(roomId, playerId);
  } catch (error) {
    if (String(error).includes("UNIQUE"))
      return res.status(409).json({ error: "That account already has room access." });
    throw error;
  }
  refreshRoomAccess(roomId);
  res.status(204).end();
});

managementRouter.delete("/management/players/:playerId/rooms/:roomId", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const playerId = Number(req.params.playerId);
  const roomId = Number(req.params.roomId);
  if (!context.playerCandidates.some((candidate) => candidate.id === playerId))
    return res.status(404).json({ error: "Player not found." });
  if (!context.roomIds.has(roomId)) return res.status(403).json({ error: "You cannot manage that room." });
  const result = db
    .prepare("DELETE FROM memberships WHERE room_id = ? AND account_id = ? AND role = 'player'")
    .run(roomId, playerId);
  if (!result.changes) return res.status(404).json({ error: "Player does not have access to that room." });
  refreshRoomAccess(roomId);
  res.status(204).end();
});

function validateAssignments(
  context: NonNullable<ReturnType<typeof managerContext>>,
  system: SystemId,
  ownerAccountId: number | null,
  roomId: number | null,
  res: express.Response
) {
  if (ownerAccountId !== null && !context.playerCandidates.some((candidate) => candidate.id === ownerAccountId)) {
    res.status(404).json({ error: "Player not found." });
    return false;
  }
  const room = roomId === null ? undefined : context.rooms.find((item) => item.id === roomId);
  if (roomId !== null && (!room || !context.characterRoomIds.has(roomId))) {
    res.status(403).json({ error: "You cannot manage that room." });
    return false;
  }
  if (room && room.system !== system) {
    res.status(409).json({ error: `This ${system} character cannot be assigned to a ${room.system} room.` });
    return false;
  }
  if (
    ownerAccountId !== null &&
    roomId !== null &&
    !one("SELECT 1 FROM memberships WHERE room_id = ? AND account_id = ? AND role = 'player'", roomId, ownerAccountId)
  ) {
    res.status(409).json({ error: "Give the player access to the room before assigning their character." });
    return false;
  }
  return true;
}

managementRouter.post("/management/characters", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(80),
      system: systemIdSchema,
      ownerAccountId: z.number().int().positive().nullable().default(null),
      roomId: z.number().int().positive(),
      ruleContext: characterRuleContextSchema.optional()
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid character." });
  if (!validateAssignments(context, parsed.data.system, parsed.data.ownerAccountId, parsed.data.roomId, res)) return;
  if (context.rooms.find((room) => room.id === parsed.data.roomId)?.archived)
    return res.status(409).json({ error: "Restore the room before creating a character." });
  const targetRoom = parsed.data.roomId;
  let initial = characterSheetDefaults(systemOrThrow(parsed.data.system).characterSheet);
  let ruleContext;
  try {
    if (parsed.data.ruleContext && !systemOrThrow(parsed.data.system).composition)
      return res.status(400).json({ error: "This system does not offer character rule contexts." });
    ruleContext = parsed.data.ruleContext ?? newRoomCharacterRules(parsed.data.system, targetRoom);
    const rules = characterRules({ id: 0, system: parsed.data.system, sheet_json: "{}" }, targetRoom, {}, ruleContext);
    if (targetRoom !== undefined && rules.missingModules.length)
      return res.status(409).json({ error: "Enable this character’s required rules in the target room first." });
    initial = characterSheetDefaults(rules.sheetDefinition);
    initialChoiceConflict(parsed.data.system, targetRoom, initial);
    ruleContext = rules.context;
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  const result = db
    .prepare(
      `INSERT INTO characters (system, owner_account_id, pool_room_id, created_by, name, sheet_json, rule_context_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      parsed.data.system,
      parsed.data.ownerAccountId,
      parsed.data.roomId,
      req.account!.id,
      parsed.data.name,
      JSON.stringify(initial),
      ruleContext ? JSON.stringify(ruleContext) : null
    );
  const row = one<ManagedCharacter>(`${managedCharacterSelect} WHERE c.id = ?`, Number(result.lastInsertRowid))!;
  broadcastCharacter(row);
  res.status(201).json({ character: publicCharacter(row) });
});

managementRouter.patch("/management/characters/:characterId", requireAuth, (req: AuthedRequest, res) =>
  editCharacter(req, res)
);

// A room key can assign sheets in this room, never transfer a sheet from a
// different room or access the server-wide management ledger.
managementRouter.patch("/rooms/:roomId/characters/:characterId/assignment", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomRole(req.account!.id, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can assign a character." });
  const input = z.object({ ownerAccountId: z.number().int().positive() }).strict().safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a player in this room." });
  return editCharacter(req, res, roomId);
});

function editCharacter(req: AuthedRequest, res: express.Response, scope?: number) {
  const context = managerContext(req, res);
  if (!context) return;
  const characterId = Number(req.params.characterId);
  const original = manageableCharacterRows(context, req.account!).find((character) => character.id === characterId);
  if (!original || (scope !== undefined && original.home_room_id !== scope))
    return res.status(404).json({ error: "Character not found." });
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(80).optional(),
      ownerAccountId: z.number().int().positive().nullable().optional(),
      roomId: z.number().int().positive().optional()
    })
    .refine((value) => value.name !== undefined || value.ownerAccountId !== undefined || value.roomId !== undefined)
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid character." });
  const ownerAccountId =
    parsed.data.ownerAccountId === undefined ? original.owner_account_id : parsed.data.ownerAccountId;
  const roomId = parsed.data.roomId ?? original.home_room_id;
  if (roomId === null) return res.status(400).json({ error: "Choose a room for this character." });
  if (!validateAssignments(context, original.system, ownerAccountId, roomId, res)) return;
  const assignmentIds = linkedCharacterIds(characterId);
  const manageable = manageableCharacterRows(context, req.account!);
  for (const id of assignmentIds) {
    const linked = manageable.find((character) => character.id === id);
    if (!linked || (scope !== undefined && linked.home_room_id !== scope))
      return res.status(403).json({ error: "You must be able to manage both linked sheets." });
    if (
      (roomId !== linked.home_room_id || ownerAccountId !== linked.owner_account_id) &&
      choiceTaken(original.system, roomId, id, characterSheet(linked))
    )
      return res.status(409).json({ error: choiceConflict(original.system) });
    const admission = characterAdmission(linked, roomId);
    if (!admission.allowed) return res.status(409).json({ error: admission.reason });
  }
  db.exec("BEGIN");
  try {
    for (const id of assignmentIds) {
      if (ownerAccountId !== original.owner_account_id || roomId !== original.home_room_id)
        db.prepare("UPDATE memberships SET active_character_id = NULL WHERE active_character_id = ?").run(id);
      db.prepare(
        `UPDATE characters SET name = COALESCE(?, name), owner_account_id = ?, pool_room_id = CASE WHEN ? THEN ? ELSE pool_room_id END,
       updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(
        id === characterId ? (parsed.data.name ?? null) : null,
        ownerAccountId,
        Number(roomId !== original.home_room_id || ownerAccountId === null),
        roomId,
        id
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const row = one<ManagedCharacter>(`${managedCharacterSelect} WHERE c.id = ?`, characterId)!;
  broadcastCharacter(original);
  broadcastCharacter(row);
  res.json({ character: publicCharacter(row) });
}

managementRouter.delete("/management/characters/:characterId", requireAuth, (req: AuthedRequest, res) => {
  const context = managerContext(req, res);
  if (!context) return;
  const characterId = Number(req.params.characterId);
  const original = manageableCharacterRows(context, req.account!).find((character) => character.id === characterId);
  if (!original) return res.status(404).json({ error: "Character not found." });
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE memberships SET active_character_id = NULL WHERE active_character_id = ?").run(characterId);
    detachCharacterForDeletion(characterId);
    db.prepare("DELETE FROM characters WHERE id = ?").run(characterId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  removeStoredPortrait(original.portrait_stored_name);
  broadcastCharacter(original);
  res.status(204).end();
});
