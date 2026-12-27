import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { control, data, database, readJson, writeJson } from "./files.js";
import { buildId, currentBuild, jobLock, serviceLock, startupWorker } from "./runtime.js";
import { catalog, legacyPendingFile } from "./policy.js";

const buildFile = path.join(control, "build.json");
const interrupted = path.join(control, "switch.json");

let serverStarting = false;
export function allowQueuedRestore() {
  serverStarting = true;
}

export function waitingForBackup() {
  const { action } = readJson(path.join(control, "running.json"), { action: "" });
  if (action !== "before-upgrade" && action !== "apply-pending") return false;
  // A stale marker alone (for example after a crash) never extends the wait.
  try {
    jobLock().close();
    return false;
  } catch {
    return true;
  }
}

// Called under the migration mutex *before* opening the application file.
// Both entry points must observe the same decision, including in Compose.
export function beforeDatabaseOpen() {
  if (fs.existsSync(interrupted)) startupWorker("recover-switch");
  let lock = serviceLock(data);
  try {
    if (fs.existsSync(interrupted))
      throw Error("Unfinished restore. Run backup recover-switch with both servers stopped.");
    const old = readJson<{ build?: string }>(buildFile, {});
    if (
      old.build !== buildId() &&
      fs.existsSync(path.join(data, database)) &&
      readJson<{ beforeUpgrade?: boolean }>(path.join(control, "settings.json"), {}).beforeUpgrade
    ) {
      startupWorker("before-upgrade");
    }
    // The safety copy must see the original database, even if this restart
    // also applies a queued restore. The worker needs the exclusive lease.
    if (serverStarting && (catalog().pending || fs.existsSync(legacyPendingFile))) {
      lock.close();
      startupWorker("apply-pending");
      lock = serviceLock(data);
      if (fs.existsSync(interrupted))
        throw Error("Unfinished restore. Run backup recover-switch with both servers stopped.");
    }
    return lock;
  } catch (error) {
    if (lock.isOpen) lock.close();
    throw error;
  }
}
export function recordBuild() {
  const release = currentBuild();
  if (JSON.stringify(readJson(buildFile, {})) !== JSON.stringify(release)) writeJson(buildFile, release);
}

export class ApplicationDatabase extends DatabaseSync {
  constructor(private readonly lease: DatabaseSync) {
    super(path.join(data, database));
  }
  override close() {
    super.close();
    this.lease.close();
  }
}
