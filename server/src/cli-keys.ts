import crypto from "node:crypto";
import express from "express";
import { z } from "zod";
import { requireAuth, roomRole, type AuthAccount, type AuthedRequest } from "./auth.js";
import { db, all, one } from "./db.js";
import { logger } from "./logger.js";
import { requireSystemAdmin } from "./system-permissions.js";

// Limit bearer access to this client's HTTP operations. Each actual handler
// still applies the same membership, role and feature checks as for a cookie.
const operations: Record<string, RegExp> = {
  GET: /^\/(?:me|status|help|rooms(?:\/\d+(?:\/media|\/campaign\/(?:export|[0-9a-f-]{36}))?)?|room-config\/(?:rooms|\d+)|admin\/systems(?:\/(?:updates|catalog))?)$/,
  POST: /^\/(?:rooms(?:\/from-campaign|\/\d+\/(?:media|campaign\/(?:stage|[0-9a-f-]{36}\/apply)))?|admin\/systems(?:\/import|\/[a-z][a-z0-9-]{1,31}\/(?:retire|restore|update))?)$/,
  PATCH: /^\/rooms\/\d+(?:\/(?:map|scene|media\/\d+\/visibility))?$/,
  DELETE: /^\/(?:cli-keys\/current|rooms\/\d+\/campaign\/[0-9a-f-]{36})$/
};

// These routes also serve players or browser admins in some contexts. Restrict
// the extra automation surface to the GM seated in this exact room. Match the
// method and the entire suffix so new routes don't silently accept keys.
const gmOperations: Record<string, RegExp[]> = {
  GET: [
    /^(?:invitations|member-options|characters|system-configuration|tags|group|items|audio|playlists|private-rolls)$/,
    /^npcs(?:\/spawned)?$/,
    /^encounters(?:\/\d+)?$/,
    /^tables(?:\/[^/]+\/[^/]+)?$/,
    /^wiki(?:\/search|\/pages\/[a-z0-9-]+)?$/,
    /^maps\/\d+\/notations$/
  ],
  POST: [
    /^(?:invitations|members|characters|media\/bulk-delete|audio|playlists|rolls|tables\/roll)$/,
    /^characters\/\d+\/(?:unassign|portrait)$/,
    /^group\/(?:hirelings|assets)\/\d+\/image$/,
    /^calendar\/(?:events|advance|set-time)$/,
    /^items(?:\/[^/]+\/(?:customise|retire|restore))?$/,
    /^group\/(?:hirelings|assets|obligations)$/,
    /^npcs(?:\/from-catalog|\/\d+\/(?:clone|reveal))?$/,
    /^encounters(?:\/\d+\/(?:activate|combatants|zones|roll-initiative|opening-saves|dcc-next-round|core-reaction-turn|cards))?$/,
    /^wiki\/(?:folders|pages|pages\/[a-z0-9-]+\/reveal|pages\/from-reference\/\d+)$/,
    /^maps\/\d+\/(?:legend|notations|notations\/undo)$/
  ],
  PATCH: [
    /^(?:system-configuration|media\/(?:bulk|\d+)|audio\/(?:playback|\d+\/tags)|playlists\/\d+)$/,
    /^characters\/\d+(?:\/(?:assignment|fields))?$/,
    /^(?:items\/[^/]+|npcs\/\d+|wiki\/folders\/\d+)$/,
    /^group(?:\/order|\/(?:hirelings|assets|obligations)\/\d+)?$/,
    /^encounters\/\d+(?:\/combatants\/\d+|\/zones(?:\/\d+)?|\/sides\/[^/]+)?$/
  ],
  PUT: [/^(?:calendar|wiki\/pages\/[a-z0-9-]+|npcs\/catalog\/[^/]+)$/, /^tags\/(?:scene|character|npc|hireling)\/\d+$/],
  DELETE: [
    /^(?:characters\/\d+\/portrait|group\/(?:hirelings|assets)\/\d+\/image)$/,
    /^(?:invitations|members|characters|media|npcs|audio|playlists|group\/(?:assets|hirelings|obligations))\/\d+$/,
    /^(?:items\/[^/]+|wiki\/pages\/[a-z0-9-]+|wiki\/folders\/\d+)$/,
    /^encounters\/\d+(?:\/activate|\/opening-saves|\/(?:combatants|zones)\/\d+)?$/,
    /^maps\/\d+\/notations(?:\/\d+)?$/
  ]
};

function allowedOperation({ method, path, body }: AuthedRequest, accountId: number) {
  if (operations[method]?.test(path)) return true;
  const room = /^\/rooms\/([1-9]\d*)\/(.+)$/.exec(path);
  if (!room || !Number.isSafeInteger(Number(room[1])) || roomRole(accountId, Number(room[1])) !== "gm") return false;
  // Copy operations also write to the room named by the body. Require a GM
  // seat at both tables, including for a server administrator.
  if (method === "POST" && /^(?:items|npcs\/\d+)\/copy-to$/.test(room[2]))
    return Number.isSafeInteger(body?.roomId) && roomRole(accountId, body.roomId) === "gm";
  return gmOperations[method]?.some((route) => route.test(room[2])) ?? false;
}

const digest = (secret: string) => crypto.createHash("sha256").update(secret).digest("hex");

function readCliGrant(req: AuthedRequest): { account: AuthAccount; keyId: number } | { status: number; error: string } {
  const token = /^Bearer (tdt_[A-Za-z0-9_-]{43})$/i.exec(req.get("authorization") ?? "")?.[1];
  if (req.cookies?.devils_session !== undefined || !token) {
    return { status: 401, error: "Use a valid API key without a browser session." };
  }
  const row = one<AuthAccount & { keyId: number }>(
    `
    SELECT a.id, a.username, a.account_role AS role, a.is_admin AS isAdmin, k.id AS keyId
    FROM cli_keys k JOIN accounts a ON a.id = k.account_id
    WHERE k.secret_hash = ? AND k.revoked_at IS NULL AND julianday(k.expires_at) > julianday('now')
  `,
    digest(token)
  );
  if (!row) return { status: 401, error: "API key is invalid, expired or revoked." };
  if (!allowedOperation(req, row.id)) return { status: 403, error: "API keys cannot access this operation." };
  const { keyId, ...account } = row;
  // Mirror Room Config's privacy screen. Keys never inherit a browser's
  // temporary admin session, even if their owner is playing in that room.
  const target = /^\/(?:room-config|rooms)\/(\d+)(?:\/|$)/.exec(req.path);
  if (account.isAdmin && target && !roomRole(account.id, Number(target[1])) && req.get("X-TDT-View-Private") !== "1") {
    return { status: 403, error: "Reviewing another GM's private room requires --view-private." };
  }
  return { account: { ...account, isAdmin: Boolean(account.isAdmin) }, keyId };
}

// A long-running operation can outlive a key, its owner's role, or a GM
// seat. Repeat the checks without updating last_used_at or logging twice.
export function recheckCliAccount(req: AuthedRequest, keyId: number): AuthAccount | undefined {
  const grant = readCliGrant(req);
  if ("account" in grant && grant.keyId === keyId) return grant.account;
}

export function cliAuthentication(req: AuthedRequest, res: express.Response, next: express.NextFunction) {
  const header = req.get("authorization");
  if (!header || !/^Bearer\b/i.test(header)) return next();
  res.setHeader("Cache-Control", "no-store");
  const grant = readCliGrant(req);
  if ("error" in grant) return res.status(grant.status).json({ error: grant.error });
  const { keyId, account } = grant;
  req.account = account;
  // Refuse non-admin keys before buffering an uploaded system in memory.
  if (req.path.startsWith("/admin/") && !requireSystemAdmin(req, res)) return;
  res.locals.cliKeyId = keyId;
  if (req.method !== "GET") {
    const operation = req.path
      .replace(/\/campaign\/[0-9a-f-]{36}/, "/campaign/:stage")
      .replace(/\/wiki\/pages\/[a-z0-9-]+/, "/wiki/pages/:slug")
      .replace(/\/npcs\/catalog\/[^/]+/, "/npcs/catalog/:key")
      .replace(/\/items\/[^/]+/, "/items/:item");
    res.on("finish", () =>
      logger.info("CLI operation", { keyId, by: account.id, method: req.method, operation, status: res.statusCode })
    );
  }
  next();
}

export const cliKeysRouter = express.Router();
const path = "/account/cli-keys";

// Authentication runs before the maintenance gate so it can identify admins.
// Only record use after the gate has admitted the request.
cliKeysRouter.use((_req, res, next) => {
  if (res.locals.cliKeyId !== undefined)
    db.prepare("UPDATE cli_keys SET last_used_at = ? WHERE id = ?").run(new Date().toISOString(), res.locals.cliKeyId);
  next();
});

// Browser only. The custom header requires a same-origin request or a CORS
// preflight, which the game server does not allow from other origins.
cliKeysRouter.use(path, requireAuth, (req: AuthedRequest, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (
    !req.cookies?.devils_session ||
    res.locals.cliKeyId ||
    req.get("X-TDT-Keys") !== "1" ||
    req.get("Sec-Fetch-Site") === "cross-site"
  ) {
    return res.status(403).json({ error: "Manage API keys from your account page." });
  }
  // A second tab can change the shared session between page load and submit.
  // Only the session determines ownership. The header pins the account shown.
  if (req.get("X-TDT-Account") !== String(req.account!.id))
    return res.status(409).json({ error: "Your signed-in account changed. Reload the API Keys page." });
  next();
});

cliKeysRouter.get(path, (req: AuthedRequest, res) => {
  const keys = all(
    `SELECT id, label, created_at AS createdAt, expires_at AS expiresAt, last_used_at AS lastUsedAt
    FROM cli_keys WHERE account_id = ? AND revoked_at IS NULL ORDER BY id DESC`,
    req.account!.id
  );
  res.json({ keys, account: req.account });
});

cliKeysRouter.post(path, (req: AuthedRequest, res) => {
  const parsed = z
    .object({ label: z.string().trim().min(1).max(80), days: z.number().int().min(1).max(365) })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Name the key and choose an expiry of 1 to 365 days." });
  const { label, days } = parsed.data;
  const key = "tdt_" + crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  const expiresAt = new Date(now + days * 86400000).toISOString();
  const { lastInsertRowid } = db
    .prepare("INSERT INTO cli_keys(account_id, secret_hash, label, created_at, expires_at) VALUES (?,?,?,?,?)")
    .run(req.account!.id, digest(key), label, new Date(now).toISOString(), expiresAt);
  const id = Number(lastInsertRowid);
  logger.info("API key created", { by: req.account!.id, keyId: id });
  res.status(201).json({ id, key, expiresAt });
});

function revoke(accountId: number, id: number, res: express.Response) {
  const result = db
    .prepare("UPDATE cli_keys SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL")
    .run(new Date().toISOString(), id, accountId);
  if (!result.changes) return res.status(404).json({ error: "API key not found." });
  logger.info("API key revoked", { by: accountId, keyId: id });
  res.status(204).end();
}

cliKeysRouter.delete(path + "/:id", (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id)) return res.status(404).json({ error: "API key not found." });
  return revoke(req.account!.id, id, res);
});

cliKeysRouter.delete("/cli-keys/current", requireAuth, (req: AuthedRequest, res) => {
  if (!res.locals.cliKeyId) return res.status(403).json({ error: "An API key is required." });
  return revoke(req.account!.id, res.locals.cliKeyId, res);
});
