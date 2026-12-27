import fs from "node:fs";
import path from "node:path";
import type { RestoreRequest } from "@devils-toys/shared";
import { control, data, database, directory, inside, publicError, withDatabase, writeJson } from "./files.js";
import { verifyEntry, sourceFor } from "./operations.js";
import { history, lookup, pending, pendingFile, type Catalog } from "./policy.js";
import { clearSessions, promote } from "./promote.js";
import { rehearse, requireComplete, type Source } from "./rehearse.js";
import { prepareRoom, separateRoomFiles } from "./room.js";
import { serviceLock } from "./runtime.js";

interface RestoreOptions {
  entry?: string;
  roomId?: number;
  /** Without an explicit destination this is always a rehearsal. */
  to?: string;
  replace?: boolean;
  queueBy?: number;
  digest?: string;
}
export async function restore(state: Catalog, scratch: string, source: Source, options: RestoreOptions = {}) {
  const replacing = !!options.replace;
  const destination = options.to ?? data;
  if (options.to) {
    if (
      replacing ||
      inside(data, destination) ||
      inside(fs.realpathSync(data), fs.realpathSync(directory(destination))) ||
      fs.readdirSync(destination).some((f) => f !== "backup-service.sqlite")
    )
      throw Error("Choose an empty destination outside the current server data directory.");
  }
  const lock = replacing || options.to ? serviceLock(destination, true) : undefined;
  let work = scratch;
  try {
    if (options.to) work = fs.mkdtempSync(path.join(destination, ".restore-"));
    const recovered = path.join(work, "recovered");
    const { manifest, details } =
      options.entry && !source.assets
        ? await verifyEntry(state, lookup(state, options.entry), source, recovered, work)
        : await rehearse(source, recovered, work);
    if (options.digest && options.digest !== details.digest) throw Error("Review the selected backup again.");
    if (manifest.roomId && options.roomId !== undefined && manifest.roomId !== options.roomId)
      throw Error("This restore point belongs to a different room.");
    const roomId = manifest.roomId ?? options.roomId;
    const active = roomId ? path.join(work, "merged") : recovered;
    if (details.status === "complete" && roomId) {
      try {
        await prepareRoom(recovered, active, roomId, details);
      } catch (error) {
        details.status = "invalid";
        details.problem = publicError(error);
      }
    }
    if (options.queueBy !== undefined) {
      requireComplete(details);
      if (!options.entry || !options.digest || pending())
        throw Error("Review the backup or cancel the pending restore first.");
      const request: RestoreRequest = { id: options.entry, digest: details.digest, roomId };
      const until = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const token = withDatabase(
        path.join(data, database),
        (db) =>
          db
            .prepare(
              "SELECT token FROM backup_identity JOIN accounts ON entity_id=accounts.id WHERE kind='accounts' AND accounts.id=? AND account_role='admin'"
            )
            .get(options.queueBy!)?.token
      );
      if (!token) throw Error("Administrator access required.");
      writeJson(pendingFile, { ...request, by: options.queueBy, token, until });
      history(
        state,
        "queue",
        true,
        "Queued " + details.id + " for the next restart by administrator " + options.queueBy + "."
      );
    }
    let rollback: string | undefined;
    if (replacing || options.to) {
      requireComplete(details);
      if (roomId) separateRoomFiles(active);
      if (!roomId || options.to) clearSessions(active);
      rollback = promote(destination, active, !!roomId && !options.to);
      history(
        state,
        "restore",
        true,
        (roomId ? "Room " + roomId : "Server") +
          " restored from " +
          details.id +
          (rollback ? ". Rollback " + rollback : "")
      );
    }
    return { ...details, rollback, applied: !!(replacing || options.to) };
  } finally {
    lock?.close();
    if (work !== scratch) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export async function applyPending(state: Catalog, scratch: string) {
  const request = pending();
  if (!request) {
    fs.rmSync(pendingFile, { force: true });
    history(state, "restore", false, "Request expired. Review it again.");
    return { applied: false };
  }
  // Never replay a queued destructive operation on the following boot.
  // The journal handles recovery independently of this single-use request.
  fs.rmSync(pendingFile);
  try {
    if (Date.parse(request.until) <= Date.now()) throw Error("Restore request expired. Review it again.");
    const authorized = withDatabase(path.join(data, database), (db) =>
      db
        .prepare(
          `
      SELECT 1 FROM accounts a JOIN backup_identity i ON a.id=i.entity_id AND i.kind='accounts'
      WHERE a.id=? AND i.token=? AND a.account_role='admin' AND a.is_admin=1`
        )
        .get(request.by, request.token)
    );
    if (!authorized) throw Error("The requesting administrator no longer has access.");
    return await restore(state, scratch, sourceFor(state, request.id), {
      entry: request.id,
      digest: request.digest,
      roomId: request.roomId,
      replace: true
    });
  } catch (error) {
    if (fs.existsSync(path.join(control, "switch.json"))) throw error;
    history(state, "restore", false, publicError(error));
    return { applied: false, problem: publicError(error) };
  }
}
