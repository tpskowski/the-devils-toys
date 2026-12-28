import { returningPlaybookConflict, returningPlaybookError } from "./characters.js";
import express from "express";
import { z } from "zod";
import type { AuthedRequest } from "./auth.js";
import { requireAuth, roomRole, setRoomAdminAccess } from "./auth.js";
import { all, db, one } from "./db.js";
import { refreshRoomAccess } from "./realtime.js";
import { seatableAccounts } from "./invitation-utils.js";
import { canDeleteRoom } from "./room-management-permissions.js";
import { roomCharacterImpact } from "./character-rooms.js";
import { deleteRoom } from "./rooms.js";

export const roomAdminRouter = express.Router();

roomAdminRouter.put("/rooms/:roomId/admin-access", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (!req.account!.isAdmin) return res.status(403).json({ error: "Server admin access required." });
  const input = z
    .union([
      z.object({ enabled: z.literal(true), confirmed: z.literal(true) }).strict(),
      z.object({ enabled: z.literal(false) }).strict()
    ])
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Confirm access to private room content." });
  if (!Number.isSafeInteger(roomId) || !setRoomAdminAccess(req.account!.id, roomId, input.data.enabled))
    return res.status(403).json({ error: "You must be seated as a player in this room." });
  refreshRoomAccess(roomId);
  res.sendStatus(204);
});

function requireRoomGm(req: AuthedRequest, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId) || roomRole(req.account!.id, roomId) !== "gm") {
    res.status(403).json({ error: "Only the room GM can manage players." });
    return;
  }
  return roomId;
}

roomAdminRouter.get("/rooms/:roomId/member-options", requireAuth, (req: AuthedRequest, res: express.Response) => {
  const roomId = requireRoomGm(req, res);
  if (!roomId) return;
  const accounts = all<{ id: number; username: string }>(
    `SELECT a.id, a.username FROM (${seatableAccounts}) a
       WHERE NOT EXISTS (
         SELECT 1 FROM memberships m WHERE m.room_id = ? AND m.account_id = a.id
       )
       ORDER BY a.username`,
    roomId
  );
  res.json({ accounts });
});

roomAdminRouter.post("/rooms/:roomId/members", requireAuth, (req: AuthedRequest, res: express.Response) => {
  const roomId = requireRoomGm(req, res);
  if (!roomId) return;
  const parsed = z.object({ accountId: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid player account." });
  const account = one<{ id: number; username: string }>(`${seatableAccounts} AND a.id = ?`, parsed.data.accountId);
  if (!account) return res.status(404).json({ error: "Account not found." });
  if (returningPlaybookConflict(roomId, account.id)) return res.status(409).json({ error: returningPlaybookError });
  try {
    db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'player')").run(roomId, account.id);
  } catch (error) {
    if (String(error).includes("UNIQUE")) return res.status(409).json({ error: "That account is already a member." });
    throw error;
  }
  refreshRoomAccess(roomId);
  res.status(201).json({ member: { accountId: account.id, username: account.username, role: "player" } });
});

roomAdminRouter.delete(
  "/rooms/:roomId/members/:accountId",
  requireAuth,
  (req: AuthedRequest, res: express.Response) => {
    const roomId = requireRoomGm(req, res);
    if (!roomId) return;
    const accountId = Number(req.params.accountId);
    const result = db
      .prepare("DELETE FROM memberships WHERE room_id = ? AND account_id = ? AND role = 'player'")
      .run(roomId, accountId);
    if (!result.changes) return res.status(404).json({ error: "Player membership not found." });
    refreshRoomAccess(roomId);
    res.status(204).end();
  }
);

roomAdminRouter.delete("/rooms/:roomId", requireAuth, (req: AuthedRequest, res: express.Response) => {
  if (!canDeleteRoom(req.account!.role)) return res.status(403).json({ error: "Server admin access required." });
  const roomId = Number(req.params.roomId);
  if (roomRole(req.account!.id, roomId) === "player")
    return res.status(403).json({ error: "Players cannot delete their room." });
  if (req.body?.expectedCharacterCount !== undefined && req.body.expectedCharacterCount !== roomCharacterImpact(roomId))
    return res.status(409).json({ error: "The character count changed. Refresh the room before deleting it." });
  if (!deleteRoom(roomId)) return res.status(404).json({ error: "Room not found." });
  refreshRoomAccess(roomId);
  res.status(204).end();
});
