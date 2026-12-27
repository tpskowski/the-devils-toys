import fs from "node:fs";
import path from "node:path";
import type { BackupPreview } from "@devils-toys/shared";
import { openArchive, type Archive } from "./archive.js";
import {
  checkSpace,
  copyFile,
  database,
  directory,
  fileHash,
  fileSize,
  filename,
  inside,
  integrity,
  publicError,
  repository,
  schemaHash,
  withDatabase
} from "./files.js";
import { instance } from "./identity.js";
import { checkInventory, type Manifest } from "./manifest.js";
import { buildId, probe } from "./runtime.js";
import { prepareRoom } from "./room.js";

export interface Source {
  file: string;
  /** Digest pinned when catalogued, including the complete inventory. */
  digest?: string;
  checksum?: string;
  base?: string;
  assets?: string;
  requireEncryption?: boolean;
}

function baseFile(source: Source, id: string) {
  if (source.base) return source.base;
  for (const parent of new Set([path.dirname(source.file), repository])) {
    for (const encrypted of [true, false]) {
      const file = path.join(parent, filename(id, encrypted));
      if (fs.existsSync(file)) return file;
    }
  }
}

async function openBase(source: Source, scratch: string, archive: Archive) {
  const base = archive.manifest.base;
  // A database snapshot can have lost originals. Only a full archive of
  // this installation can attest to an otherwise unknown upload digest.
  if (!base && !archive.manifest.files.some((f) => f.hash === "unavailable")) return;
  const file = base ? baseFile(source, base.id) : source.base;
  if (!file || !fs.existsSync(file)) return;
  const opened = await openArchive(file, scratch, archive.encrypted);
  if (
    (base ? opened.digest !== base.digest || opened.manifest.id !== base.id : !archive.manifest.instance) ||
    opened.manifest.profile !== "full" ||
    opened.manifest.roomId ||
    opened.manifest.instance !== archive.manifest.instance
  ) {
    opened.close();
    throw Error(
      base
        ? "This is not the exact full backup required by this differential."
        : "Supply a full backup from the same server for lost uploads."
    );
  }
  return opened;
}

function preview(m: Manifest, digest: string): BackupPreview {
  const warnings: string[] = [];
  if (m.build !== buildId())
    warnings.push(
      "The application build differs. Migrations run only on the staged copy. Keep the original build available."
    );
  return {
    id: m.id,
    digest,
    build: m.build,
    version: m.version,
    runtime: m.runtime,
    schema: m.schema,
    counts: m.counts,
    logs: m.files.some((f) => f.path.startsWith("logs/")),
    rooms: m.rooms,
    systems: m.systems,
    bytes: m.files.reduce((n, f) => n + f.size, 0),
    warnings,
    status: "complete"
  };
}

// Expand only files named by this recovery point. A base can contain deleted
// maps, replaced portraits and other rooms' history that must stay in the past.
async function unpack(archive: Archive, source: Source, root: string, scratch: string, result: BackupPreview) {
  const m = archive.manifest;
  const base = await openBase(source, scratch, archive);
  try {
    const originals = new Map(
      base?.manifest.files.filter((f) => f.path.startsWith("uploads/") && f.from === "archive").map((f) => [f.hash, f])
    );
    const byName = new Map(m.profile === "database" ? base?.manifest.files.map((f) => [f.path, f]) : []);
    const missing: string[] = [];
    const unavailable: string[] = [];
    const uploaded = new Map<string, string>();
    if (m.base && !base) missing.push("full backup " + m.base.id);
    checkSpace(
      root,
      m.files
        .filter(
          (f) =>
            f.from === "archive" ||
            f.from === "duplicate" ||
            (f.from === "base" || f.hash === "unavailable" ? base : source.assets)
        )
        .reduce((n, f) => n + f.size, 0)
    );
    for (const file of m.files) {
      const target = path.join(root, file.path);
      switch (file.from) {
        case "archive":
          await archive.extract(file, target);
          if (file.path.startsWith("uploads/")) uploaded.set(file.hash, target);
          break;
        case "duplicate":
          // Recreate originals as independent files with their original names.
          copyFile(uploaded.get(file.hash)!, target);
          break;
        case "base": {
          if (!base) break;
          const original = originals.get(file.hash);
          if (!original || original.size !== file.size)
            throw Error("This file has no matching original in the base backup.");
          await base.extract(original, target);
          break;
        }
        case "external": {
          if (file.hash === "unavailable") {
            const match = byName.get(file.path);
            const original = match && originals.get(match.hash);
            if (!base || !original || (file.size && original.size !== file.size)) {
              unavailable.push(file.path);
              break;
            }
            await base.extract(original, target);
            break;
          }
          const location = source.assets && path.join(source.assets, file.path);
          if (!location || !fs.existsSync(location)) {
            missing.push(file.path);
            break;
          }
          if (!inside(fs.realpathSync(source.assets!), fs.realpathSync(location)) || fileSize(location) !== file.size)
            throw Error("Unsafe or mismatched external file.");
          copyFile(location, target);
          if ((await fileHash(target)) !== file.hash) throw Error("Wrong external file for " + file.path);
          break;
        }
      }
    }
    withDatabase(path.join(root, database), (db) => {
      integrity(db);
      if (schemaHash(db) !== m.schema || instance(db) !== m.instance)
        throw Error("Database identity or schema checksum mismatch.");
      checkInventory(db, m);
    });
    if (unavailable.length) {
      result.status = "partial";
      result.problem =
        "Missing " +
        unavailable.length +
        " uploads unavailable at capture, including " +
        unavailable.slice(0, 3).join(", ") +
        ". Supply a matching full backup with --base and other files with --assets.";
      return;
    }
    if (missing.length) {
      result.status = "partial";
      result.problem = "Missing " + missing.length + " dependencies including " + missing.slice(0, 3).join(", ") + ".";
      return;
    }
    // config is informational and must not change paths, credentials or policy.
    fs.rmSync(path.join(root, "configuration.json"));
    probe(root);
  } finally {
    base?.close();
  }
}

export async function rehearse(source: Source, root: string, scratch: string, requestedRoom?: number) {
  directory(root);
  if (source.checksum && (await fileHash(source.file)) !== source.checksum)
    throw Error("The stored archive failed its checksum.");
  const archive = await openArchive(source.file, scratch, source.requireEncryption);
  try {
    if (source.digest && archive.digest !== source.digest) throw Error("The backup changed since it was recorded.");
    const details = preview(archive.manifest, archive.digest);
    try {
      await unpack(archive, source, root, scratch, details);
    } catch (error) {
      details.status = "invalid";
      details.problem = publicError(error);
    }
    const roomId = archive.manifest.roomId ?? requestedRoom;
    const active = roomId ? path.join(scratch, "merged") : root;
    let roomFailed = false;
    if (details.status === "complete" && roomId) {
      try {
        await prepareRoom(root, active, roomId, details);
      } catch (error) {
        roomFailed = true;
        details.status = "invalid";
        details.problem = publicError(error);
      }
    }
    return { details, manifest: archive.manifest, encrypted: archive.encrypted, active, roomFailed };
  } finally {
    archive.close();
  }
}

export function requireComplete(report: BackupPreview) {
  if (report.status !== "complete") throw Error(report.problem || "An incomplete restore cannot be applied.");
}
