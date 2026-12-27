import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import express from "express";
import multer from "multer";
import { z } from "zod";
import { accountForSession, requireAuth, type AuthedRequest } from "./auth.js";
import { db } from "./db.js";
import { logger } from "./logger.js";
import { control, directory, filename, fileSize, idPattern, keyFile, maxBytes, publicError } from "./backups/files.js";
import { profile } from "./backups/manifest.js";
import { catalog, fileFor, history, job, lookup, setSettings } from "./backups/policy.js";
import { due, type JobResult } from "./backups/operations.js";
import { runWorker } from "./backups/runtime.js";

export const backupRouter = express.Router();
backupRouter.use(requireAuth, (req: AuthedRequest, res, next) => {
  res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
  if (!req.account?.isAdmin || req.account.role !== "admin")
    return res.status(403).json({ error: "Server administrator access required." });
  if (req.method !== "GET" && req.method !== "HEAD" && req.get("sec-fetch-site") === "cross-site")
    return res.status(403).json({ error: "Use Management on this server." });
  next();
});

const room = z.number().int().positive().safe().optional();
const input = z
  .object({ profile, roomId: room, logs: z.boolean().default(false), label: z.string().trim().max(100).default("") })
  .strict();
const selected = z.string().regex(idPattern);
const roomArgs = (roomId?: number) => (roomId ? ["--room", String(roomId)] : []);
const password = z.string().min(1).max(1024);
const permitted = new Map<string, { id: string; until: number }>();

async function reauthenticate(req: AuthedRequest, res: express.Response) {
  const hash = db.prepare("SELECT password_hash FROM accounts WHERE id=?").get(req.account!.id)?.password_hash;
  if (
    typeof hash !== "string" ||
    !(await bcrypt.compare(password.parse(req.body.password), hash)) ||
    accountForSession(req.cookies.devils_session)?.role !== "admin"
  ) {
    res.status(403).json({ error: "Confirm your current administrator password." });
    return false;
  }
  return true;
}

backupRouter.get("/", async (_req, res) => res.json(await runWorker(["list"])));
backupRouter.put("/settings", async (req, res) => {
  res.json(
    await job("settings", async (state) => {
      const policy = setSettings(state, req.body);
      history(state, "settings", true, "Saved backup policy.");
      return policy;
    })
  );
});
backupRouter.post("/", async (req, res) => {
  const opts = input.parse(req.body);
  const args = [
    "create",
    opts.profile,
    ...roomArgs(opts.roomId),
    "--label=" + opts.label,
    ...(opts.logs ? ["--logs"] : [])
  ];
  res.status(201).json(await runWorker(args));
});

const receive = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => {
      try {
        done(null, directory(path.join(control, "incoming")));
      } catch (error) {
        done(error as Error, "");
      }
    }
  }),
  limits: { fileSize: maxBytes + 300 * 1024 * 1024, files: 1, fields: 0, parts: 2 }
});
backupRouter.post(
  "/import",
  (req, res, next) => {
    if (!keyFile)
      return res.status(403).json({
        error: "Import plaintext backups with the host CLI. Browser uploads require an authenticated archive."
      });
    next();
  },
  receive.single("archive"),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "Select an encrypted backup." });
    try {
      if (accountForSession(req.cookies.devils_session)?.role !== "admin") return res.sendStatus(403);
      res.status(201).json(await runWorker(["import-encrypted", req.file.path]));
    } finally {
      fs.rmSync(req.file.path, { force: true });
    }
  }
);

backupRouter.post("/cancel", async (_req, res) => res.json(await runWorker(["cancel"])));
backupRouter.post("/:id/verify", async (req, res) => {
  const id = selected.parse(req.params.id);
  const opts = z
    .object({ roomId: room })
    .strict()
    .parse(req.body ?? {});
  res.json(await runWorker(["verify", id, ...roomArgs(opts.roomId)]));
});
backupRouter.post("/:id/restore", async (req: AuthedRequest, res) => {
  const id = selected.parse(req.params.id);
  const opts = z
    .object({ password, digest: z.string().regex(/^[0-9a-f]{64}$/), roomId: room })
    .strict()
    .parse(req.body);
  if (!(await reauthenticate(req, res))) return;
  res
    .status(202)
    .json(
      await runWorker(["queue", id, "--digest", opts.digest, "--by", String(req.account!.id), ...roomArgs(opts.roomId)])
    );
});

backupRouter.delete("/:id", async (req: AuthedRequest, res) => {
  const id = selected.parse(req.params.id);
  if (!(await reauthenticate(req, res))) return;
  res.json(await runWorker(["delete", id]));
});

// Fresh password confirmation, then one streaming browser download. Neither
// passwords nor temporary bearer tokens are put into URLs or logs.
backupRouter.post("/:id/download", async (req: AuthedRequest, res) => {
  const id = selected.parse(req.params.id);
  if (!(await reauthenticate(req, res))) return;
  lookup(catalog(), id);
  const now = Date.now();
  for (const [session, permit] of permitted) if (permit.until < now) permitted.delete(session);
  permitted.set(req.cookies.devils_session, { id, until: now + 60000 });
  res.status(204).end();
});
backupRouter.get("/:id/download", (req: AuthedRequest, res) => {
  const id = selected.parse(req.params.id);
  const permit = permitted.get(req.cookies.devils_session);
  if (!permit || permit.id !== id || permit.until < Date.now())
    return res.status(403).json({ error: "Confirm the download again." });
  permitted.delete(req.cookies.devils_session);
  const entry = lookup(catalog(), id);
  const file = fileFor(entry);
  if (fileSize(file) !== entry.size) throw Error("The archive size changed. Verify it before downloading.");
  logger.info("Backup downloaded", { id, by: req.account!.id });
  res.download(file, filename(id, entry.encrypted), { dotfiles: "allow", cacheControl: false });
});

backupRouter.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(error);
  if (error instanceof z.ZodError)
    return res.status(400).json({ error: "Invalid backup request. Check the selection and fields." });
  if (error instanceof multer.MulterError)
    return res.status(400).json({ error: "Check the archive and upload size limit." });
  const message = publicError(error);
  logger.warn("Backup request failed", { message });
  res.status(409).json({ error: message });
});

export function scheduleBackups() {
  let active = false;
  async function tick() {
    if (active) return;
    active = true;
    try {
      if (!due()) return;
      const results = await runWorker<JobResult[]>(["run-due"]);
      for (const result of results) {
        if (!result.ok) logger.error("Scheduled backup needs attention", { job: result.job, message: result.problem });
      }
      logger.info("Backup schedule checked", { completed: results.filter((r) => r.ok).length });
    } catch (error) {
      logger.error("Backup schedule failed", { error: publicError(error) });
    } finally {
      active = false;
    }
  }
  setInterval(tick, 60000).unref();
  void tick();
}
