import { isDeepStrictEqual } from "node:util";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { SYSTEM_ID_PATTERN } from "@devils-toys/shared";
import { config } from "../config.js";
import { database, idPattern, maxBytes, sha } from "./files.js";

const number = z.number().int().min(0).safe();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const systemId = z.string().regex(SYSTEM_ID_PATTERN);
const room = z.object({ id: number.positive(), name: z.string(), system: systemId }).strict();
export const profile = z.enum(["full", "differential", "compact", "database"]);

export const manifestSchema = z
  .object({
    format: z.literal(1),
    app: z.literal("the-devils-toys"),
    id: z.string().regex(idPattern),
    created: z.string().datetime(),
    profile,
    base: z
      .object({ id: z.string().regex(idPattern), digest })
      .strict()
      .optional(),
    version: z.string(),
    build: z.string(),
    runtime: z.object({ node: z.string(), sqlite: z.string() }).strict().optional(),
    schema: digest,
    instance: z.string().nullable(),
    label: z.string().max(100),
    roomId: number.positive().optional(),
    rooms: z.array(room),
    systems: z.array(
      z
        .object({
          id: systemId,
          name: z.string(),
          version: z.string().nullable(),
          retired: z.boolean(),
          hash: digest,
          source: z.object({ repository: z.string(), ref: z.string(), revision: z.string() }).strict().optional()
        })
        .strict()
    ),
    counts: z
      .object({ accounts: number, characters: number, messages: number, uploads: number, includedUploads: number })
      .strict(),
    files: z
      .array(
        z
          .object({
            path: z.string().max(1024),
            size: number,
            hash: z.union([digest, z.literal("unavailable")]),
            from: z.enum(["archive", "base", "external", "duplicate"])
          })
          .strict()
      )
      .max(200000)
  })
  .strict();

export type Manifest = z.infer<typeof manifestSchema>;
export type BackupFile = Manifest["files"][number];
export interface Inventory {
  manifest: Manifest;
  digest: string;
}

export function safeComponent(name: string) {
  if (
    !name ||
    name.length > 255 ||
    /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
  )
    throw Error("Unsafe file name in backup.");
  return name;
}

export function allowedPath(name: string) {
  if (name === database || name === "configuration.json" || name === "logs/server.log") return;
  const parts = name.split("/");
  parts.forEach(safeComponent);
  if (parts[0] === "uploads" && parts.length === 2) return;
  if (parts[0] === "systems" && systemId.safeParse(parts[1]).success) {
    if (parts.length === 3 && ["system.json", "traits.json", "items.json"].includes(parts[2])) return;
    if (parts.length === 4 && ["rules", "tables", "sounds"].includes(parts[2])) return;
  }
  throw Error("Unexpected file in backup.");
}

export function validateManifest(value: unknown) {
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) throw Error("Unsupported or malformed TDT backup manifest.");
  const m = parsed.data;
  if ((m.profile === "differential") !== !!m.base || m.base?.id === m.id) throw Error("Invalid base dependency.");
  if (m.roomId !== undefined && !m.rooms.some((r) => r.id === m.roomId)) throw Error("The selected room is missing.");
  const names = new Set<string>();
  const media = new Map<string, number>();
  let size = 0;
  for (const entry of m.files) {
    allowedPath(entry.path);
    const name = entry.path.normalize("NFC").toLowerCase();
    if (names.has(name)) throw Error("Duplicate backup path.");
    names.add(name);
    if (
      entry.hash === "unavailable" &&
      !(entry.from === "external" && m.profile === "database" && name.startsWith("uploads/"))
    )
      throw Error("Missing file checksum.");
    if (entry.from === "duplicate" && (!name.startsWith("uploads/") || media.get(entry.hash) !== entry.size))
      throw Error("Invalid duplicate media reference.");
    if (entry.from === "archive" && name.startsWith("uploads/")) media.set(entry.hash, entry.size);
    if (entry.from === "base" && (!m.base || !name.startsWith("uploads/"))) throw Error("Invalid differential entry.");
    if (
      entry.from === "external" &&
      !(
        (m.profile === "database" && (name.startsWith("systems/") || name.startsWith("uploads/"))) ||
        (m.profile === "compact" && name.startsWith("uploads/"))
      )
    )
      throw Error("Unexpected external dependency.");
    size += entry.size;
    if (!Number.isSafeInteger(size) || size > maxBytes) throw Error("Backup exceeds DEVILS_TOYS_BACKUP_LIMIT_MB.");
  }
  for (const required of [database, "configuration.json"])
    if (!m.files.some((f) => f.path === required)) throw Error("Missing " + required);
  return m;
}

export function configuration() {
  // Keep only portable limits. Never collect .env, command lines, URLs, access
  // tokens, recovery keys, database paths or settings for the restore host.
  return {
    DEVILS_TOYS_UPLOAD_LIMIT_MB: config.uploadLimitMb,
    DEVILS_TOYS_SCENE_IMAGE_LIMIT_MB: config.sceneImageUploadLimitMb,
    DEVILS_TOYS_REFERENCE_IMAGE_LIMIT_MB: config.referenceImageUploadLimitMb,
    DEVILS_TOYS_AUDIO_LIMIT_MB: config.audioUploadLimitMb,
    DEVILS_TOYS_CAMPAIGN_LIMIT_MB: config.campaignUploadLimitMb,
    DEVILS_TOYS_CAMPAIGN_ENTRY_LIMIT: config.campaignEntryLimit,
    DEVILS_TOYS_CAMPAIGN_STAGE_TTL_HOURS: config.campaignStageTtlHours,
    DEVILS_TOYS_SYSTEM_LIMIT_MB: config.systemUploadLimitMb
  };
}

// After a room transfer, temp.owned identifies the rewound character sheets.
// Excluding these and the room's rows yields the files that must stay live.
export function uploads(db: DatabaseSync, excludeRoom?: number) {
  const files = new Map<string, number | null>();
  const otherRoom = excludeRoom === undefined ? "" : " AND room_id <> " + excludeRoom;
  const keptSheet = excludeRoom === undefined ? "" : " AND id NOT IN (SELECT id FROM temp.owned)";
  const refs = db
    .prepare(
      `SELECT stored_name AS name,size FROM media WHERE 1${otherRoom}
    UNION ALL SELECT portrait_stored_name,portrait_size FROM characters WHERE portrait_stored_name IS NOT NULL${keptSheet}
    UNION ALL SELECT portrait_stored_name,portrait_size FROM group_hirelings WHERE portrait_stored_name IS NOT NULL${otherRoom}
    UNION ALL SELECT portrait_stored_name,portrait_size FROM group_assets WHERE portrait_stored_name IS NOT NULL${otherRoom}`
    )
    .iterate();
  for (const row of refs) {
    const file = "uploads/" + safeComponent(String(row.name));
    const size = row.size === null ? null : Number(row.size);
    if (files.get(file) != null && size != null && files.get(file) !== size)
      throw Error("Conflicting upload sizes in the database.");
    files.set(file, size ?? files.get(file) ?? null);
  }
  return files;
}
export function installed(db: DatabaseSync) {
  return (
    db.prepare("SELECT id,name,retired,manifest_json FROM systems WHERE origin='installed' ORDER BY id").all() as {
      id: string;
      name: string;
      retired: number;
      manifest_json: string;
    }[]
  ).map((s) => {
    if (!systemId.safeParse(s.id).success) throw Error("Unsafe installed system ID.");
    const saved = JSON.parse(s.manifest_json);
    const source = saved?.source;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      id: s.id,
      name: s.name,
      version: text(saved?.version) || null,
      retired: !!s.retired,
      ...(typeof source?.repository === "string"
        ? { source: { repository: source.repository, ref: text(source.ref), revision: text(source.revision) } }
        : {})
    };
  });
}

export function systemHash(id: string, files: BackupFile[]) {
  const tree = files
    .filter((f) => f.path.startsWith("systems/" + id + "/"))
    .map((f) => [f.path, f.hash])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return sha(JSON.stringify(tree));
}

export function describe(db: DatabaseSync, files: BackupFile[]) {
  const counts = (table: string) => Number(db.prepare("SELECT COUNT(*) AS n FROM " + table).get()!.n);
  return {
    rooms: db.prepare("SELECT id,name,system FROM rooms ORDER BY id").all() as Manifest["rooms"],
    systems: installed(db).map((s) => ({ ...s, hash: systemHash(s.id, files) })),
    counts: {
      accounts: counts("accounts"),
      characters: counts("characters"),
      messages: counts("messages"),
      uploads: files.filter((f) => f.path.startsWith("uploads/")).length,
      includedUploads: files.filter(
        (f) => (f.from === "archive" || f.from === "duplicate") && f.path.startsWith("uploads/")
      ).length
    }
  };
}
export function checkInventory(db: DatabaseSync, m: Manifest) {
  const refs = uploads(db);
  const description = describe(db, m.files);
  if (
    !isDeepStrictEqual(JSON.parse(JSON.stringify(description)), {
      rooms: m.rooms,
      systems: m.systems,
      counts: m.counts
    })
  )
    throw Error("Backup metadata does not match the database.");
  const systemIds = new Set(m.systems.map((s) => s.id));
  for (const f of m.files) {
    if (f.path.startsWith("uploads/")) {
      if (!refs.has(f.path) || (refs.get(f.path) ?? f.size) !== f.size)
        throw Error("Unexpected or mismatched upload in backup.");
      refs.delete(f.path);
    }
    if (f.path.startsWith("systems/") && !systemIds.has(f.path.split("/")[1]))
      throw Error("Unregistered system in backup.");
  }
  if (refs.size) throw Error("Uploads are missing from the inventory.");
  for (const id of systemIds)
    for (const name of ["system.json", "items.json", "traits.json"])
      if (!m.files.some((f) => f.path === "systems/" + id + "/" + name)) throw Error("Incomplete system " + id + ".");
}

export function assertUploads(db: DatabaseSync, root: string) {
  for (const [file, size] of uploads(db)) {
    const stat = fs.lstatSync(path.join(root, file));
    if (!stat.isFile() || (size !== null && size !== stat.size)) throw Error("Missing or damaged upload " + file);
  }
}
