import fs from "node:fs";
import type { NextFunction, Response } from "express";
import { z } from "zod";
import { DEFAULT_MAINTENANCE_MESSAGE, MAINTENANCE_MESSAGE_LIMIT, type MaintenanceState } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";

// A missing row means normal operation. Consult SQLite on every admission so
// a second process or an offline CLI change never needs a server restart.
export function readMaintenance(): MaintenanceState {
  const row = one<{ message: string }>("SELECT message FROM maintenance WHERE id = 1");
  return { enabled: !!row, message: row?.message ?? "" };
}

export const maintenanceInput = z
  .object({
    enabled: z.boolean(),
    message: z.string().trim().max(MAINTENANCE_MESSAGE_LIMIT).optional()
  })
  .strict();

export function setMaintenance(input: z.infer<typeof maintenanceInput>) {
  if (input.enabled) {
    db.prepare(
      "INSERT INTO maintenance (id, message) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET message = excluded.message"
    ).run(input.message || DEFAULT_MAINTENANCE_MESSAGE);
  } else {
    db.prepare("DELETE FROM maintenance WHERE id = 1").run();
  }
  return readMaintenance();
}

export function maintenanceResponse(res: Response, state: MaintenanceState) {
  return res.set("Cache-Control", "no-store").status(503).json({ code: "MAINTENANCE", error: state.message });
}

export function maintenanceBlocked(req: AuthedRequest, res: Response) {
  if (req.account?.isAdmin) return false;
  const state = readMaintenance();
  if (!state.enabled) return false;
  maintenanceResponse(res, state);
  return true;
}

// Session creation and password recovery authorize the target account in
// their own handlers. No application routes, including uploads, run first.
export function maintenanceGate(req: AuthedRequest, res: Response, next: NextFunction) {
  const path = req.path.toLowerCase().replace(/\/$/, "");
  if (
    res.locals.cliKeyId === undefined &&
    ["GET", "HEAD"].includes(req.method) &&
    ["/maintenance", "/status", "/me", "/themes"].includes(path)
  )
    return next();
  if (req.method === "POST" && ["/login", "/password-reset/open", "/password-reset"].includes(path)) return next();
  if (!maintenanceBlocked(req, res)) next();
}

// Multipart parsing can take minutes. Discard a staged file if the pause
// started while streaming, before any route can attach it to a room.
export function checkUploadedFile(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.account?.isAdmin) return next();
  const state = readMaintenance();
  if (!state.enabled) return next();
  if (req.file?.path) fs.rmSync(req.file.path, { force: true });
  return maintenanceResponse(res, state);
}
