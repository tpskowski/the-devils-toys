import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
import { accountForSession, type AuthedRequest } from "./auth.js";
import type { planRoomCampaign } from "./campaign-export.js";
import { recheckCliAccount } from "./cli-keys.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { maintenanceBlocked } from "./maintenance.js";
import { roomConfigAccess } from "./room-config-permissions.js";

let active = 0;
const current = new Set<string>();

/** Transitional Node integration. The worker sees one private directory of
 * pinned, immutable files. Neither a path from HTTP nor a DB connection crosses
 * the boundary. A hard link keeps the old upload alive if it is replaced. */
export async function streamNativeCampaign(
  binary: string,
  req: AuthedRequest,
  res: Response,
  roomId: number,
  plan: () => ReturnType<typeof planRoomCampaign>
) {
  if (active >= 2) return res.status(503).json({ error: "Campaign exports are busy. Please try again." });
  const root = path.join(config.dataDir, "exports");
  fs.mkdirSync(root, { recursive: true });
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name);
    if (/^job-[a-zA-Z0-9]{6}$/.test(name) && !current.has(dir) && Date.now() - fs.statSync(dir).mtimeMs > 86_400_000)
      fs.rmSync(dir, { recursive: true, force: true });
  }
  const job = fs.mkdtempSync(path.join(root, "job-"));
  active++;
  current.add(job);
  try {
    const { files, filename, warnings } = plan();
    const linked = new Set<string>();
    const target = path.join(job, "files");
    fs.mkdirSync(target);
    for (const src of Object.values(files)) {
      if ("text" in src || linked.has(src.upload)) continue;
      const original = path.join(config.dataDir, "uploads", src.upload);
      if (path.basename(src.upload) !== src.upload || !fs.lstatSync(original).isFile())
        throw new Error("Invalid campaign upload.");
      fs.linkSync(original, path.join(target, src.upload));
      linked.add(src.upload);
    }
    fs.writeFileSync(path.join(job, "plan.json"), JSON.stringify(files));
    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, ["pack-job", job], { stdio: "ignore", windowsHide: true });
      const stop = () => child.kill();
      res.once("close", stop);
      const timer = setTimeout(stop, 10 * 60_000);
      child.once("error", reject);
      child.once("close", (code) => {
        clearTimeout(timer);
        res.off("close", stop);
        if (code === 0) resolve();
        else reject(new Error("The native campaign export did not complete."));
      });
    });
    if (res.destroyed) return;
    const keyId = res.locals.cliKeyId;
    const account =
      keyId === undefined ? accountForSession(req.cookies?.devils_session) : recheckCliAccount(req, keyId);
    if (!account || account.id !== req.account?.id || !roomConfigAccess(account, roomId))
      return res.status(404).json({ error: "Room not found." });
    req.account = account;
    if (maintenanceBlocked(req, res)) return;
    const archive = path.join(job, "campaign.zip");
    const bytes = fs.statSync(archive).size;
    logger.info("Campaign exported", { room: roomId, bytes, by: account.username });
    for (const warning of warnings) logger.warn("Campaign export warning", { room: roomId, warning });
    res.type("application/zip").attachment(filename).set("Content-Length", String(bytes));
    await pipeline(fs.createReadStream(archive), res);
  } catch (error) {
    if (!res.destroyed) throw error;
  } finally {
    active--;
    current.delete(job);
    await fs.promises.rm(job, { recursive: true, force: true, maxRetries: 4 });
  }
}
