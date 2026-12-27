// Standalone process. Database imports run migrations and populate registries
// as a side effect, so they must never run in the CLI or the live server here.
import fs from "node:fs";
import path from "node:path";
import { data, filesUnder, fileSize, integrity, publicError } from "./backups/files.js";
import { assertUploads, installed } from "./backups/manifest.js";
import { config } from "./config.js";

if (process.env.DEVILS_TOYS_PROBE !== "1" || !process.env.DEVILS_TOYS_DATA_DIR)
  throw Error("Run backup verify instead.");
try {
  const { db } = await import("./db.js");
  try {
    const { systemContentFromFiles } = await import("./system-bundles.js");
    const { refuseUninstallableBundle, refuseUninstallableCreation } = await import("./system-install.js");
    const { loadInstalledSystem } = await import("./system-registry.js");
    integrity(db);
    assertUploads(db, data);
    for (const { id } of installed(db)) {
      const root = path.join(data, "systems", id);
      const files = filesUnder(root);
      const size = files.reduce((n, f) => n + fileSize(path.join(root, f)), 0);
      if (size > Math.max(64, config.systemUploadLimitMb) * 1024 * 1024)
        throw Error("Increase the system upload limit to check " + id + ".");
      const content = systemContentFromFiles(
        Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(root, f))])),
        id
      );
      refuseUninstallableBundle(content);
      refuseUninstallableCreation(content);
      loadInstalledSystem(id);
    }
    if (db.prepare("SELECT id FROM rooms WHERE id NOT IN (SELECT room_id FROM room_state)").get())
      throw Error("Missing room state.");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    db.close();
  }
} catch (error) {
  console.log(publicError(error));
  process.exitCode = 1;
}
