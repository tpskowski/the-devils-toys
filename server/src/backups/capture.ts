import fs from "node:fs";
import path from "node:path";
import type { BackupProfile } from "@devils-toys/shared";
import {
  checkSpace,
  copyFile,
  data,
  database,
  directory,
  fileHash,
  fileSize,
  filesUnder,
  integrity,
  newId,
  schemaHash,
  withDatabase,
  writeJson
} from "./files.js";
import {
  allowedPath,
  checkInventory,
  configuration,
  describe,
  installed,
  systemHash,
  uploads,
  validateManifest,
  type BackupFile,
  type Inventory
} from "./manifest.js";
import { clearSessions } from "./promote.js";
import { instance } from "./identity.js";
import { currentBuild } from "./runtime.js";

export interface CaptureOptions {
  profile: BackupProfile;
  label?: string;
  roomId?: number;
  logs?: boolean;
  build?: { build: string; version: string; runtime?: { node: string; sqlite: string } };
}

// Upload names are immutable. A replacement gets a new name, and system
// installs swap a whole directory. Pin these exact inodes (or make copies)
// under a writer reservation, then release both servers before hashing/ZIP.
export function capture(root: string, { logs = false, allowMissingUploads = false } = {}) {
  directory(root);
  const live = path.join(data, database);
  checkSpace(root, fileSize(live));
  const copy = path.join(root, database);
  const created = withDatabase(
    live,
    (writer) => {
      writer.exec("BEGIN IMMEDIATE");
      try {
        const now = new Date().toISOString();
        // A second connection reads the committed WAL view. Never copy a live
        // main file or reuse the caller's connection/transaction.
        withDatabase(live, (reader) => reader.prepare("VACUUM INTO ?").run(copy));
        const media = uploads(writer);
        const dir = path.join(data, "uploads");
        if (media.size && fs.existsSync(dir) && !fs.lstatSync(dir).isDirectory())
          throw Error("Invalid uploads directory.");
        for (const [name, size] of media) {
          const src = path.join(data, name);
          if (!fs.existsSync(src) || (size !== null && fileSize(src) !== size)) {
            if (allowMissingUploads) continue;
            throw Error("Missing or incomplete " + name);
          }
          copyFile(src, path.join(root, name), true);
        }
        for (const system of installed(writer)) {
          if (!fs.lstatSync(path.join(data, "systems")).isDirectory()) throw Error("Invalid systems directory.");
          const prefix = "systems/" + system.id;
          for (const file of filesUnder(path.join(data, prefix))) {
            const name = prefix + "/" + file;
            allowedPath(name);
            copyFile(path.join(data, name), path.join(root, name), true);
          }
        }
        return now;
      } finally {
        writer.exec("ROLLBACK");
      }
    },
    false
  );
  const log = path.join(data, "logs", "server.log");
  if (logs && fs.existsSync(log)) copyFile(log, path.join(root, "logs", "server.log"));
  return created;
}

export async function tree(root: string) {
  const files: BackupFile[] = [];
  for (const name of filesUnder(root)) {
    allowedPath(name);
    const file = path.join(root, name);
    files.push({ path: name, hash: await fileHash(file), size: fileSize(file), from: "archive" });
  }
  return files;
}

export async function installedHash(root: string, id: string) {
  const files: BackupFile[] = [];
  const prefix = "systems/" + id;
  allowedPath(prefix + "/system.json");
  for (const name of filesUnder(path.join(root, prefix))) {
    const file = path.join(root, prefix, name);
    files.push({ path: prefix + "/" + name, hash: await fileHash(file), size: fileSize(file), from: "archive" });
  }
  return systemHash(id, files);
}

export async function snapshot(root: string, options: CaptureOptions, base?: Inventory) {
  const created = capture(root, { logs: options.logs, allowMissingUploads: options.profile === "database" });
  // An archive must not hand out usable cookies, even before restoration.
  // Only scrub the private snapshot. Live connections and invites stay valid.
  clearSessions(root);
  writeJson(path.join(root, "configuration.json"), configuration());
  const files = await tree(root);
  return withDatabase(path.join(root, database), (db) => {
    integrity(db);
    const server = instance(db);
    const useBase =
      options.profile === "differential" &&
      base?.manifest.profile === "full" &&
      !base.manifest.roomId &&
      server &&
      server === base.manifest.instance
        ? base
        : undefined;
    const profile = options.profile === "differential" && !useBase ? "full" : options.profile;
    const hashes = new Set(useBase?.manifest.files.filter((f) => f.path.startsWith("uploads/")).map((f) => f.hash));
    const markdown = new Set(
      db
        .prepare("SELECT stored_name FROM media WHERE mime_type='text/markdown'")
        .all()
        .map((m) => "uploads/" + m.stored_name)
    );
    const included = new Set<string>();
    for (const entry of files) {
      const media = entry.path.startsWith("uploads/");
      if (profile === "database" && (media || entry.path.startsWith("systems/"))) entry.from = "external";
      if (!media) continue;
      if (!markdown.has(entry.path)) {
        if (profile === "compact") entry.from = "external";
        if (profile === "differential" && hashes.has(entry.hash)) entry.from = "base";
      }
      if (entry.from === "archive") {
        if (included.has(entry.hash)) entry.from = "duplicate";
        else included.add(entry.hash);
      }
    }
    if (profile === "database") {
      // Keep the complete reference inventory even if an original was lost.
      // Never invent a digest or trust a loose file on its size alone.
      const present = new Set(files.map((f) => f.path));
      for (const [name, size] of uploads(db))
        if (!present.has(name)) files.push({ path: name, size: size ?? 0, hash: "unavailable", from: "external" });
    }
    const manifest = validateManifest({
      format: 1,
      app: "the-devils-toys",
      id: newId(),
      created,
      profile,
      ...(useBase ? { base: { id: useBase.manifest.id, digest: useBase.digest } } : {}),
      ...(options.build ?? currentBuild()),
      schema: schemaHash(db),
      instance: server,
      label: options.label ?? "",
      roomId: options.roomId,
      ...describe(db, files),
      files
    });
    checkInventory(db, manifest);
    return manifest;
  });
}
