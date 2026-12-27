import express from "express";
import { z } from "zod";
import type { PrivateRollClearPreview } from "@devils-toys/shared";
import { requireAuth, roomRole, type AuthedRequest } from "./auth.js";
import { all, db, one } from "./db.js";
import { notifyPrivateRollClear } from "./realtime.js";

type PendingRolls = ReadonlyMap<string, { roomId: number; private: boolean }>;
const path = "/rooms/:roomId/private-rolls";

/** A reconnect can miss the live clear. Return only the boundary this seat
 * would have received, even after an admin gives up temporary GM access. */
export function privateRollClearBoundary(roomId: number, accountId: number, role: "gm" | "player") {
  const row =
    role === "gm"
      ? one<{ throughId: number }>("SELECT private_rolls_cleared_through AS throughId FROM rooms WHERE id = ?", roomId)
      : one<{ throughId: number }>(
          "SELECT private_rolls_cleared_through AS throughId FROM memberships WHERE room_id = ? AND account_id = ?",
          roomId,
          accountId
        );
  return row?.throughId ?? 0;
}

function preview(roomId: number) {
  return one<PrivateRollClearPreview>(
    `SELECT r.id AS roomId, r.name AS roomName, COALESCE(MAX(p.id), 0) AS lastId,
       COUNT(p.id) FILTER (WHERE json_extract(p.result, '$.visibility') IS NOT 'invisible') AS privateCount,
       COUNT(p.id) FILTER (WHERE json_extract(p.result, '$.visibility') = 'invisible') AS invisibleCount
     FROM rooms r LEFT JOIN private_rolls p ON p.room_id = r.id WHERE r.id = ? GROUP BY r.id`,
    roomId
  );
}

export function privateRollCleanupRouter(pending: PendingRolls) {
  const router = express.Router();
  router.get(`${path}/clear-preview`, requireAuth, (req: AuthedRequest, res) => {
    const roomId = Number(req.params.roomId);
    if (roomRole(req.account!.id, roomId) !== "gm")
      return res.status(403).json({ error: "Only the room GM can review private roll history." });
    res.set("Cache-Control", "no-store").json(preview(roomId));
  });
  router.delete(path, requireAuth, (req: AuthedRequest, res) => clearPrivateRolls(req, res, pending));
  return router;
}

const confirmation = z
  .object({
    confirm: z.literal(true),
    roomId: z.number().int().positive(),
    roomName: z.string(),
    privateCount: z.number().int().nonnegative(),
    invisibleCount: z.number().int().nonnegative(),
    lastId: z.number().int().positive()
  })
  .strict();

function clearPrivateRolls(req: AuthedRequest, res: express.Response, pending: PendingRolls) {
  const roomId = Number(req.params.roomId);
  db.exec("BEGIN IMMEDIATE");
  let lastId: number;
  let recipients: Map<number, number>;
  try {
    if (roomRole(req.account!.id, roomId) !== "gm") {
      db.exec("ROLLBACK");
      return res.status(403).json({ error: "Only the room GM can clear private roll history." });
    }
    const input = confirmation.safeParse(req.body);
    if (!input.success || input.data.roomId !== roomId) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "Review and confirm this room’s private and invisible roll history." });
    }
    const current = preview(roomId);
    if (
      !current ||
      current.roomName !== input.data.roomName ||
      current.lastId !== input.data.lastId ||
      current.privateCount !== input.data.privateCount ||
      current.invisibleCount !== input.data.invisibleCount
    ) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "The room or its roll history changed. Review the counts again." });
    }
    // A keep (including a timeout) would write the same dice back to history.
    // Leave the pending decision and its game effects with the roller.
    for (const roll of pending.values()) {
      if (roll.roomId === roomId && roll.private) {
        db.exec("ROLLBACK");
        return res.status(409).json({
          error: "A private or invisible roll is still pending. Wait for it to be kept, then review the counts again."
        });
      }
    }
    lastId = current.lastId;
    // Match privateHistoryQuery, including a push made on the original roller's behalf.
    recipients = new Map(
      all<{ recipient: number; lastId: number }>(
        `SELECT COALESCE(json_extract(result, '$.recipientId'), account_id) AS recipient, MAX(id) AS lastId
       FROM private_rolls WHERE room_id = ?
       GROUP BY recipient`,
        roomId
      ).map(({ recipient, lastId }) => [recipient, lastId])
    );
    // Persist the same boundaries as the socket notification atomically with
    // the deletion. A later clear for other players leaves this player's ID alone.
    db.prepare("UPDATE rooms SET private_rolls_cleared_through = ? WHERE id = ?").run(lastId, roomId);
    const markRecipient = db.prepare(
      "UPDATE memberships SET private_rolls_cleared_through = ? WHERE room_id = ? AND account_id = ?"
    );
    for (const [account, throughId] of recipients) markRecipient.run(throughId, roomId, account);
    // Keep the request IDs spent, but never replay a deleted result or charge the character again.
    db.prepare(
      `UPDATE core_roll_spends SET response_json = '{"cleared":true}'
      WHERE room_id = ? AND (json_extract(response_json, '$.private') = 1
        OR json_extract(response_json, '$.message.private') = 1)`
    ).run(roomId);
    db.prepare("DELETE FROM private_rolls WHERE room_id = ?").run(roomId);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
  notifyPrivateRollClear(roomId, lastId, recipients);
  res.status(204).end();
}
