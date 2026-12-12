import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import type { AccountRole } from "@devils-toys/shared";
import { one, db } from "./db.js";
import { playerPreview } from "./preview-context.js";

export interface AuthAccount {
  id: number;
  username: string;
  isAdmin: boolean;
  role: AccountRole;
}

export type AuthedRequest = Request & { account?: AuthAccount };

const sessionCookie = "devils_session";
const adminSession = new AsyncLocalStorage<string>();

export function accountForSession(sessionId?: string): AuthAccount | undefined {
  if (!sessionId) return;
  const row = one<{ id: number; username: string; is_admin: number; account_role: AccountRole }>(
    `SELECT a.id, a.username, a.is_admin, a.account_role FROM sessions s
     JOIN accounts a ON a.id = s.account_id
     WHERE s.id = ? AND julianday(s.expires_at) > julianday('now')`,
    sessionId
  );
  return row && { id: row.id, username: row.username, isAdmin: Boolean(row.is_admin), role: row.account_role };
}

export function authMiddleware(req: AuthedRequest, _res: Response, next: NextFunction) {
  req.account = accountForSession(req.cookies?.[sessionCookie]);
  if (req.account?.isAdmin) return adminSession.run(req.cookies[sessionCookie], next);
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.account) return res.status(401).json({ error: "Sign in required." });
  next();
}

export function createSession(res: Response, accountId: number) {
  const id = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  db.prepare("INSERT INTO sessions (id, account_id, expires_at) VALUES (?, ?, ?)").run(
    id,
    accountId,
    expires.toISOString()
  );
  res.cookie(sessionCookie, id, { httpOnly: true, sameSite: "strict", secure: false, expires, path: "/" });
}

export function clearSession(req: AuthedRequest, res: Response): string | undefined {
  const id = req.cookies?.[sessionCookie];
  if (id) db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  res.clearCookie(sessionCookie, { path: "/" });
  return id;
}

export function setRoomAdminAccess(accountId: number, roomId: number, enabled: boolean) {
  const sessionId = adminSession.getStore();
  if (!sessionId || playerPreview.getStore()) return false;
  if (!enabled) {
    db.prepare("DELETE FROM room_admin_sessions WHERE session_id = ? AND room_id = ?").run(sessionId, roomId);
    return true;
  }
  return (
    db
      .prepare(
        `INSERT INTO room_admin_sessions (session_id, room_id, account_id)
     SELECT s.id, m.room_id, a.id FROM sessions s JOIN accounts a ON a.id = s.account_id
     JOIN memberships m ON m.account_id = a.id
     WHERE s.id = ? AND a.id = ? AND a.is_admin = 1 AND m.room_id = ? AND m.role = 'player'
     ON CONFLICT DO UPDATE SET account_id = excluded.account_id`
      )
      .run(sessionId, accountId, roomId).changes > 0
  );
}

// HTTP uses the caller's session. Broadcasts must supply each recipient's own session.
export function roomRole(
  accountId: number,
  roomId: number,
  sessionId = adminSession.getStore()
): "gm" | "player" | undefined {
  const preview = playerPreview.getStore();
  if (preview && preview.accountId === accountId) return preview.roomId === roomId ? "player" : undefined;
  const seat = one<{ role: "gm" | "player" }>(
    "SELECT role FROM memberships WHERE account_id = ? AND room_id = ?",
    accountId,
    roomId
  )?.role;
  if (
    seat === "player" &&
    sessionId &&
    one(
      `SELECT 1 FROM room_admin_sessions g JOIN accounts a ON a.id = g.account_id
     JOIN sessions s ON s.id = g.session_id AND s.account_id = a.id
     WHERE g.session_id = ? AND g.account_id = ? AND g.room_id = ?
       AND a.is_admin = 1 AND julianday(s.expires_at) > julianday('now')`,
      sessionId,
      accountId,
      roomId
    )
  )
    return "gm";
  return seat;
}
