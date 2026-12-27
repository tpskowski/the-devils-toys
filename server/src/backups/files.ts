import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "../config.js";
import { projectFile } from "../paths.js";

export const database = "devils-toys.sqlite";
export const data = config.dataDir;
export const control = path.join(data, "backup-control");
export const staging = path.join(data, "backup-stage");
export const repository = process.env.DEVILS_TOYS_BACKUP_DIR
  ? projectFile(process.env.DEVILS_TOYS_BACKUP_DIR)
  : path.join(data, "backups");
export const mirror = process.env.DEVILS_TOYS_BACKUP_MIRROR_DIR
  ? projectFile(process.env.DEVILS_TOYS_BACKUP_MIRROR_DIR)
  : undefined;
export const keyFile = process.env.DEVILS_TOYS_BACKUP_KEY_FILE
  ? projectFile(process.env.DEVILS_TOYS_BACKUP_KEY_FILE)
  : undefined;
export const maxBytes = Number(process.env.DEVILS_TOYS_BACKUP_LIMIT_MB ?? 65536) * 1024 * 1024;
export const idPattern = /^\d{8}T\d{9}Z-[a-f0-9]{32}$/;
export const newId = () => new Date().toISOString().replace(/[-:.]/g, "") + "-" + randomUUID().replaceAll("-", "");
export function filename(id: string, encrypted: boolean) {
  if (!idPattern.test(id)) throw Error("Invalid backup identifier.");
  return id + ".tdtbackup.zip" + (encrypted ? ".enc" : "");
}

export function directory(dir: string) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw Error("Expected a local directory without symbolic links.");
  return dir;
}
export function inside(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}
export function checkKeyLocation(file: string) {
  // Resolve the parent before generating a key as well as existing keys
  // (e.g. a mounted secret). A key beside the archive defeats off-site encryption.
  const key = fs.existsSync(file)
    ? fs.realpathSync(file)
    : path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
  for (const dir of [data, repository, mirror]) {
    if (dir && (inside(dir, file) || inside(fs.existsSync(dir) ? fs.realpathSync(dir) : dir, key)))
      throw Error("Keep the backup key outside the data and backup directories.");
  }
}
export function checkStorage() {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw Error("Invalid backup size limit.");
  const root = fs.realpathSync(directory(data));
  const primary = fs.realpathSync(directory(repository));
  if (inside(root, primary) && primary !== path.join(root, "backups"))
    throw Error("Choose a backup directory outside the live data or use the default.");
  if (mirror && !keyFile) throw Error("Configure a backup key before mirroring archives.");
  if (keyFile) checkKeyLocation(keyFile);
}

// Losing the remote mount must not prevent a local backup. Check here, when
// copying the verified archive, and never create a missing mount point.
export function checkMirror() {
  if (!mirror || !fs.existsSync(mirror)) throw Error("The backup mirror is unavailable.");
  const remote = fs.realpathSync(directory(mirror));
  const primary = fs.realpathSync(repository);
  if (
    inside(fs.realpathSync(data), remote) ||
    inside(primary, remote) ||
    inside(remote, primary) ||
    (keyFile && inside(remote, fs.realpathSync(keyFile)))
  )
    throw Error("The mirror must be separate from the live data, key and primary backups.");
}

export const sha = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
export async function fileHash(file: string) {
  const h = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
export function fileSize(file: string) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw Error("Expected a regular file, not a link or device.");
  return stat.size;
}
export function available(dir: string) {
  const stats = fs.statfsSync(dir);
  return stats.bavail * stats.bsize;
}
export function checkSpace(dir: string, bytes: number) {
  if (available(dir) < bytes) throw Error("Insufficient free space for backup or recovery staging.");
}
export function filesUnder(root: string, prefix = ""): string[] {
  const dir = path.join(root, prefix);
  if (!fs.lstatSync(dir).isDirectory()) throw Error("Refusing a symlink in the data directory.");
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => {
      const name = prefix ? prefix + "/" + e.name : e.name;
      if (e.isDirectory()) return filesUnder(root, name);
      if (!e.isFile()) throw Error("Only regular files can be backed up.");
      return [name];
    })
    .sort();
}
export function fileTotals() {
  const size = (p: string) => (fs.existsSync(p) ? fileSize(p) : 0);
  const total = (p: string) => (fs.existsSync(p) ? filesUnder(p).reduce((n, f) => n + size(path.join(p, f)), 0) : 0);
  return {
    database: size(path.join(data, database)) + size(path.join(data, database + "-wal")),
    systems: total(path.join(data, "systems")),
    uploads: total(path.join(data, "uploads")),
    logs: total(path.join(data, "logs")),
    available: available(fs.existsSync(repository) ? repository : data)
  };
}

export function readJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
export function writeJson(file: string, value: unknown) {
  directory(path.dirname(file));
  const tmp = file + "." + randomUUID() + ".part";
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx", flush: true });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function withDatabase<T>(file: string, run: (db: DatabaseSync) => T, readOnly = true): T {
  fileSize(file);
  const db = new DatabaseSync(file, { readOnly });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON");
    return run(db);
  } finally {
    db.close();
  }
}
export function integrity(db: DatabaseSync) {
  if (db.prepare("PRAGMA integrity_check(1)").get()?.integrity_check !== "ok")
    throw Error("SQLite integrity check failed.");
  if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("SQLite foreign key check failed.");
}
export function schemaHash(db: DatabaseSync) {
  return sha(
    JSON.stringify(
      db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all()
    )
  );
}

export function copyFile(src: string, target: string, pin = false) {
  fileSize(src);
  directory(path.dirname(target));
  if (pin) {
    try {
      fs.linkSync(src, target);
      return;
    } catch {
      /* Fall back on filesystems without hard links. */
    }
  }
  fs.copyFileSync(src, target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
export function publicError(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    /^E[A-Z]+$/.test(error.code)
  )
    return "Backup storage error (" + error.code + "). Check the server paths, permissions and free space.";
  return errorText(error).slice(0, 500);
}
