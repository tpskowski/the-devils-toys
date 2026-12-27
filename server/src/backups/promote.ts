import fs from "node:fs";
import path from "node:path";
import { allowedPath, assertUploads, uploads, type Manifest } from "./manifest.js";
import { instance } from "./identity.js";
import {
  copyFile,
  database,
  fileHash,
  fileSize,
  directory,
  idPattern,
  integrity,
  newId,
  readJson,
  withDatabase,
  writeJson,
  filesUnder
} from "./files.js";
import { probe } from "./runtime.js";

const sqlite = [database, database + "-shm", database + "-wal", database + "-journal"];
const transferable = [...sqlite, "uploads", "systems", "logs", "imports", "thumbnails"];
interface Journal {
  id: string;
  names: string[];
  originals: string[];
}
const marker = (root: string) => path.join(root, "backup-control", "switch.json");
const saved = (root: string, id: string) => path.join(root, "backup-rollback", id);

export function clearSessions(root: string) {
  withDatabase(
    path.join(root, database),
    (db) => {
      db.exec(`PRAGMA secure_delete=ON;
      BEGIN IMMEDIATE;
      DELETE FROM sessions;
      DELETE FROM password_resets;
      UPDATE invitations SET revoked_at=CURRENT_TIMESTAMP WHERE redeemed_at IS NULL AND revoked_at IS NULL;
      COMMIT;
      PRAGMA wal_checkpoint(TRUNCATE);`);
      integrity(db);
    },
    false
  );
}

// A container cannot rename a volume mount. Exchange its payload under
// exclusive lock and keep the old generation intact. Each move can be undone
// after a crash, even if the staging directory is already gone.
export function recoverSwitch(root: string) {
  const journal = readJson<Journal | null>(marker(root), null);
  if (!journal) return false;
  if (!idPattern.test(journal.id) || !journal.names.every((n) => transferable.includes(n)))
    throw Error("Malformed recovery journal.");
  const prior = saved(root, journal.id);
  for (const name of journal.names) {
    const current = path.join(root, name),
      old = path.join(prior, name);
    if (!fs.existsSync(old) && journal.originals.includes(name)) continue;
    if (fs.existsSync(current)) fs.renameSync(current, path.join(prior, "failed-" + name));
    if (fs.existsSync(old)) fs.renameSync(old, current);
  }
  fs.rmSync(marker(root));
  return true;
}

type Repairs = Record<string, string>;

// Keep the untouched old generation for crash recovery. For an intentional
// rollback, also retain independent, verified replacements for damaged media
// referenced by that generation. Immutable names are installation-specific.
export async function rollbackRepairs(root: string, stage: string, manifest: Manifest) {
  const repairs: Repairs = {};
  if (!fs.existsSync(path.join(root, database))) return repairs;
  const previous = withDatabase(path.join(root, database), (db) => {
    integrity(db);
    return { id: instance(db), files: uploads(db) };
  });
  const available = new Map(manifest.files.filter((f) => f.path.startsWith("uploads/")).map((f) => [f.path, f]));
  for (const [file, size] of previous.files) {
    const original = path.join(root, file);
    const validSize = fs.existsSync(original) && (size === null || fileSize(original) === size);
    const replacement = previous.id && previous.id === manifest.instance && available.get(file);
    if (!replacement || (size !== null && size !== replacement.size) || !fs.existsSync(path.join(stage, file))) {
      if (!validSize) throw Error("No matching original for rollback of " + file + ".");
      continue;
    }
    const hash = replacement.hash === "unavailable" ? await fileHash(path.join(stage, file)) : replacement.hash;
    if (!validSize || (await fileHash(original)) !== hash) {
      const copy = path.join(stage, "rollback-repairs", file);
      copyFile(path.join(stage, file), copy);
      if ((await fileHash(copy)) !== hash) throw Error("Rollback repair failed verification for " + file + ".");
      repairs[file] = hash;
    }
  }
  return repairs;
}

export function promote(root: string, stage: string, room = false, repairs: Repairs = {}) {
  if (fs.existsSync(marker(root))) throw Error("Finish the interrupted data switch first.");
  const names = room ? [...sqlite, "uploads", "thumbnails"] : transferable;
  const id = newId();
  const prior = directory(saved(root, id));
  const originals = names.filter((n) => fs.existsSync(path.join(root, n)));
  const journal: Journal = { id, names, originals };
  for (const name of originals)
    if (fs.lstatSync(path.join(root, name)).isSymbolicLink()) throw Error("Cannot replace linked server data.");
  if (Object.keys(repairs).length) fs.renameSync(path.join(stage, "rollback-repairs"), path.join(prior, "repairs"));
  // The live system tree is left in place by a room restore. Keep the exact
  // pinned tree with the previous registry so a later rollback can verify it.
  const pinned = path.join(stage, "systems");
  if (room && fs.existsSync(pinned)) fs.renameSync(pinned, path.join(prior, "systems"));
  writeJson(path.join(prior, "generation.json"), { ...journal, room, repairs });
  writeJson(marker(root), journal);
  try {
    for (const name of originals) fs.renameSync(path.join(root, name), path.join(prior, name));
    for (const name of names) {
      const entry = path.join(stage, name);
      if (fs.existsSync(entry)) fs.renameSync(entry, path.join(root, name));
    }
    withDatabase(path.join(root, database), (db) => {
      integrity(db);
      assertUploads(db, root);
    });
    fs.rmSync(marker(root));
    return originals.includes(database) ? id : undefined;
  } catch (error) {
    recoverSwitch(root);
    throw error;
  }
}

// Rollback is a whole-instance operation, including after a room restore.
// Copy first so that a failed reversal never consumes the rollback point.
export async function prepareRollback(root: string, id: string, stage: string) {
  if (!idPattern.test(id)) throw Error("Invalid rollback ID.");
  const dir = saved(root, id);
  const info = readJson<(Journal & { room: boolean; repairs?: Repairs }) | null>(
    path.join(dir, "generation.json"),
    null
  );
  if (!info || info.id !== id || !info.originals.includes(database)) throw Error("No such rollback generation.");
  const names = info.room ? [...sqlite, "uploads", "systems"] : transferable;
  for (const name of names) {
    const source = path.join(dir, name);
    if (info.room && name === "systems") {
      const current = path.join(root, name);
      const expected = fs.existsSync(source) ? filesUnder(source) : [];
      const actual = fs.existsSync(current) ? filesUnder(current) : [];
      const mismatch =
        "Installed systems changed after the room restore. Recover the matching server backup separately.";
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(mismatch);
      for (const file of expected) {
        if ((await fileHash(path.join(current, file))) !== (await fileHash(path.join(source, file))))
          throw Error(mismatch);
      }
    }
    if (!fs.existsSync(source)) continue;
    if (fs.lstatSync(source).isDirectory()) {
      for (const file of filesUnder(source)) {
        if (name === "uploads" && info.repairs?.["uploads/" + file]) continue;
        copyFile(path.join(source, file), path.join(stage, name, file));
      }
    } else copyFile(source, path.join(stage, name));
  }
  for (const [file, hash] of Object.entries(info.repairs ?? {})) {
    allowedPath(file);
    if (!file.startsWith("uploads/")) throw Error("Invalid rollback repair.");
    const target = path.join(stage, file);
    copyFile(path.join(dir, "repairs", file), target);
    if ((await fileHash(target)) !== hash) throw Error("Rollback repair failed verification for " + file + ".");
  }
  clearSessions(stage);
  probe(stage);
  return info.room;
}
