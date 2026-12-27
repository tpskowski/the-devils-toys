import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import { checkUploadedFile } from "./maintenance.js";
import sharp from "sharp";
import { z } from "zod";
import type { MediaAsset } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth } from "./auth.js";
import { config } from "./config.js";
import { storedUploadBytes } from "./upload-usage.js";
import { all, db, one } from "./db.js";
import { broadcastRoom } from "./realtime.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { mayReadWikiFile } from "./wiki-permissions.js";
import { imageFileUrl, imageVersion, redirectPreviewImage } from "./image-cache.js";

export const mediaRouter = express.Router();

interface MediaRow {
  id: number;
  room_id: number;
  kind: "map" | "scene" | "reference" | "audio";
  filename: string;
  display_name: string | null;
  stored_name: string;
  mime_type: string;
  size: number;
  visible: number;
  created_at: string;
}

const imageTypes = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/webp", ".webp"]
]);
const markdownTypes = new Set(["text/markdown", "text/plain", "application/octet-stream"]);
const uploadsDir = path.join(config.dataDir, "uploads");
const thumbnailsDir = path.join(config.dataDir, "thumbnails");
const thumbnailJobs = new Map<string, Promise<void>>();
function isMarkdownUpload(file: Express.Multer.File) {
  return path.extname(file.originalname).toLowerCase() === ".md" && markdownTypes.has(file.mimetype);
}

const upload = multer({
  defParamCharset: "utf8",
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename(_req, file, callback) {
      const extension = imageTypes.get(file.mimetype) ?? (isMarkdownUpload(file) ? ".md" : "");
      callback(null, `${crypto.randomUUID()}${extension}`);
    }
  }),
  limits: { fileSize: config.sceneImageUploadLimitMb * 1024 * 1024, files: 1 },
  fileFilter(_req, file, callback) {
    if (imageTypes.has(file.mimetype) || isMarkdownUpload(file)) callback(null, true);
    else callback(new Error("Only PNG, JPEG, WebP, and Markdown files are supported."));
  }
});

function publicMedia(row: MediaRow): MediaAsset {
  const thumbnailVersion = imageVersion(row.stored_name);
  return {
    id: row.id,
    roomId: row.room_id,
    kind: row.kind,
    filename: row.filename,
    displayName: row.display_name,
    mimeType: row.mime_type,
    size: row.size,
    visible: Boolean(row.visible),
    createdAt: row.created_at,
    url: imageTypes.has(row.mime_type) ? imageFileUrl(row.id, row.stored_name) : `/api/media/${row.id}/file`,
    ...(imageTypes.has(row.mime_type) ? { thumbnailUrl: `/api/media/${row.id}/thumbnail?v=${thumbnailVersion}` } : {})
  };
}

function thumbnailPath(row: MediaRow) {
  if (path.basename(row.stored_name) !== row.stored_name) return;
  const version = imageVersion(row.stored_name);
  return path.join(thumbnailsDir, `${row.id}-${version}.webp`);
}

async function ensureThumbnail(row: MediaRow) {
  const cached = thumbnailPath(row);
  if (!cached) throw new Error("Media file not found.");
  if (fs.existsSync(cached)) return cached;
  const existing = thumbnailJobs.get(cached);
  if (existing) {
    await existing;
    return cached;
  }
  const source = path.join(uploadsDir, row.stored_name);
  const temporary = `${cached}.${process.pid}.tmp`;
  const job = (async () => {
    fs.mkdirSync(thumbnailsDir, { recursive: true });
    try {
      await sharp(source)
        .rotate()
        .resize({ width: 240, height: 150, fit: "cover", position: "attention", withoutEnlargement: true })
        .webp({ quality: 78 })
        .toFile(temporary);
      fs.renameSync(temporary, cached);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  })().finally(() => thumbnailJobs.delete(cached));
  thumbnailJobs.set(cached, job);
  await job;
  return cached;
}

export function removeCachedThumbnails(mediaId: number) {
  if (!fs.existsSync(thumbnailsDir)) return;
  for (const name of fs.readdirSync(thumbnailsDir)) {
    if (!name.startsWith(`${mediaId}-`)) continue;
    fs.rmSync(path.join(thumbnailsDir, name), { force: true });
  }
}

/** A map tells a reader about its legend only after the ordinary wiki page
 * access gate permits that same reader to fetch it. */
function readableMapLegend(account: AuthedRequest["account"], roomId: number, mediaId: number) {
  const page = one<{
    room_id: number;
    owner_account_id: number | null;
    visible: number;
    slug: string;
    title: string;
  }>(
    `SELECT room_id, owner_account_id, visible, slug, title
       FROM wiki_pages WHERE room_id = ? AND map_media_id = ?`,
    roomId,
    mediaId
  );
  if (!page || !mayReadWikiFile(account!, page)) return null;
  return { slug: page.slug, title: page.title };
}

function removeUploaded(file?: Express.Multer.File) {
  if (!file || path.basename(file.filename) !== file.filename) return;
  try {
    fs.rmSync(file.path, { force: true });
  } catch {
    // A failed request remains authoritative even if an already-missing temporary file cannot be removed.
  }
}

/**
 * Whether a file is the image its type claims, by its first bytes rather than by
 * its name. Taken by path so the campaign importer can ask the same question of a
 * staged file: the rule about what this application will store is one rule, and a
 * second copy of it would be a second chance to get it wrong.
 */
export function imageSignatureMatches(file: string, mimeType: string) {
  const bytes = Buffer.alloc(12);
  let descriptor: number;
  try {
    descriptor = fs.openSync(file, "r");
  } catch {
    // Unreadable is not the image it claims to be, which is the only question
    // this answers. Saying why belongs to the caller, which has the context.
    return false;
  }
  try {
    fs.readSync(descriptor, bytes, 0, bytes.length, 0);
  } finally {
    fs.closeSync(descriptor);
  }
  if (mimeType === "image/png") return bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  if (mimeType === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
}

/** UTF-8, and no NUL bytes. The same question, asked of a path. */
export function isUtf8Markdown(file: string) {
  try {
    const bytes = fs.readFileSync(file);
    if (bytes.includes(0)) return false;
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

const validImageSignature = (file: Express.Multer.File) => imageSignatureMatches(file.path, file.mimetype);
const validMarkdownFile = (file: Express.Multer.File) => isUtf8Markdown(file.path);

function requireGm(req: AuthedRequest, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId) || roomAccessRole(req.account!, roomId) !== "gm") {
    res.status(403).json({ error: "Only the room GM can manage media." });
    return;
  }
  return roomId;
}

function setActiveMedia(roomId: number, kind: "map" | "scene", mediaId: number | null) {
  const column = kind === "map" ? "map_id" : "scene_id";
  db.exec("BEGIN IMMEDIATE");
  try {
    if (mediaId) db.prepare("UPDATE media SET visible = 1 WHERE id = ? AND room_id = ?").run(mediaId, roomId);
    db.prepare(
      `INSERT INTO room_state (room_id, ${column}, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(room_id) DO UPDATE SET ${column} = excluded.${column}, updated_at = CURRENT_TIMESTAMP`
    ).run(roomId, mediaId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

mediaRouter.get("/rooms/:roomId/media", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = roomAccessRole(req.account!, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const roomState = one<{ map_id: number | null; scene_id: number | null }>(
    "SELECT map_id, scene_id FROM room_state WHERE room_id = ?",
    roomId
  );
  const activeMap = roomState?.map_id
    ? one<MediaRow>(
        `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
         FROM media WHERE id = ? AND room_id = ? AND COALESCE(category, kind) = 'map'`,
        roomState.map_id,
        roomId
      )
    : undefined;
  const activeScene = roomState?.scene_id
    ? one<MediaRow>(
        `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
         FROM media WHERE id = ? AND room_id = ? AND COALESCE(category, kind) = 'scene'`,
        roomState.scene_id,
        roomId
      )
    : undefined;
  const map =
    activeMap && (role === "gm" || Boolean(activeMap.visible))
      ? { ...publicMedia(activeMap), legend: readableMapLegend(req.account, roomId, activeMap.id) }
      : null;
  const scene = activeScene && (role === "gm" || Boolean(activeScene.visible)) ? publicMedia(activeScene) : null;

  if (role === "gm") {
    const library = all<MediaRow & { notation_count: number }>(
      `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at,
              (SELECT COUNT(*) FROM map_notations WHERE map_notations.media_id = media.id) AS notation_count
       FROM media WHERE room_id = ? AND COALESCE(category, kind) IN ('map', 'scene', 'reference')
       ORDER BY id DESC`,
      roomId
    ).map((row) => ({ ...publicMedia(row), notationCount: row.notation_count }));
    const revealedReferenceIds = library
      .filter((item) => item.kind === "reference" && item.visible)
      .map((item) => item.id);
    return res.json({
      map,
      scene,
      references: library.filter((item) => item.kind === "reference"),
      library,
      revealedReferenceIds
    });
  }

  const library = all<MediaRow>(
    `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
     FROM media
     WHERE room_id = ? AND visible = 1 AND COALESCE(category, kind) IN ('map', 'scene', 'reference')
     ORDER BY id DESC`,
    roomId
  ).map(publicMedia);
  res.json({
    map,
    scene,
    references: library.filter((item) => item.kind === "reference"),
    library
  });
});
mediaRouter.post(
  "/rooms/:roomId/media",
  requireAuth,
  upload.single("file"),
  checkUploadedFile,
  (req: AuthedRequest, res: express.Response) => {
    const roomId = requireGm(req, res);
    if (!roomId) {
      removeUploaded(req.file);
      return;
    }
    const parsed = z.enum(["map", "scene", "reference"]).safeParse(req.body.kind);
    if (!parsed.success || !req.file) {
      removeUploaded(req.file);
      return res.status(400).json({ error: "Choose a supported file and classify it." });
    }
    const markdown = isMarkdownUpload(req.file);
    if (markdown && parsed.data !== "reference") {
      removeUploaded(req.file);
      return res.status(400).json({ error: "Markdown files can only be uploaded as References." });
    }
    const uploadLimitMb =
      parsed.data === "reference" ? config.referenceImageUploadLimitMb : config.sceneImageUploadLimitMb;
    if (req.file.size > uploadLimitMb * 1024 * 1024) {
      removeUploaded(req.file);
      const label = parsed.data === "map" ? "Maps" : parsed.data === "scene" ? "Scenes" : "References";
      return res.status(413).json({ error: `${label} may be at most ${uploadLimitMb} MB.` });
    }
    if (markdown ? !validMarkdownFile(req.file) : !validImageSignature(req.file)) {
      removeUploaded(req.file);
      return res.status(415).json({
        error: markdown
          ? "The file is not valid UTF-8 Markdown."
          : "The file contents do not match a supported image format."
      });
    }
    const used = storedUploadBytes();
    if (used + req.file.size > config.uploadLimitMb * 1024 * 1024) {
      removeUploaded(req.file);
      return res.status(413).json({ error: "The server upload-storage allowance has been reached." });
    }
    const result = db
      .prepare(
        `INSERT INTO media (room_id, uploaded_by, kind, category, filename, stored_name, mime_type, size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        roomId,
        req.account!.id,
        parsed.data === "map" ? "scene" : parsed.data,
        parsed.data,
        path.basename(req.file.originalname).slice(0, 200) ||
          (markdown ? "reference.md" : `image${imageTypes.get(req.file.mimetype)}`),
        req.file.filename,
        markdown ? "text/markdown" : req.file.mimetype,
        req.file.size
      );
    const row = one<MediaRow>(
      `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
       FROM media WHERE id = ?`,
      Number(result.lastInsertRowid)
    )!;
    broadcastRoom(roomId, { type: "media-updated" });
    res.status(201).json({ media: publicMedia(row) });
  }
);

mediaRouter.patch("/rooms/:roomId/map", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const parsed = z.object({ mediaId: z.number().int().positive().nullable() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid Map." });
  if (
    parsed.data.mediaId &&
    !one(
      "SELECT 1 FROM media WHERE id = ? AND room_id = ? AND COALESCE(category, kind) = 'map'",
      parsed.data.mediaId,
      roomId
    )
  )
    return res.status(404).json({ error: "Map not found." });
  setActiveMedia(roomId, "map", parsed.data.mediaId);
  broadcastRoom(roomId, { type: "media-updated" });
  res.status(204).end();
});

mediaRouter.patch("/rooms/:roomId/scene", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const parsed = z.object({ mediaId: z.number().int().positive().nullable() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid Scene." });
  if (
    parsed.data.mediaId &&
    !one(
      "SELECT 1 FROM media WHERE id = ? AND room_id = ? AND COALESCE(category, kind) = 'scene'",
      parsed.data.mediaId,
      roomId
    )
  )
    return res.status(404).json({ error: "Scene not found." });
  setActiveMedia(roomId, "scene", parsed.data.mediaId);
  broadcastRoom(roomId, { type: "media-updated" });
  res.status(204).end();
});

/**
 * Bulk category and visibility, for Room Config's Library. Registered above the
 * `:mediaId` routes so "bulk" is never read as an id.
 *
 * Every id is checked against the room before anything is written, so a request
 * naming one asset from another room changes nothing rather than changing all
 * but that one.
 */
const bulkSelectionSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) });

function selectedRoomMedia(roomId: number, ids: number[]) {
  const rows = all<MediaRow>(
    `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
     FROM media WHERE room_id = ? AND COALESCE(category, kind) IN ('map', 'scene', 'reference')
       AND id IN (${ids.map(() => "?").join(",")})`,
    roomId,
    ...ids
  );
  return rows.length === new Set(ids).size ? rows : undefined;
}

/** An asset that stops being a map or a scene cannot stay the room's active one. */
function clearActiveMedia(roomId: number, mediaIds: number[]) {
  for (const column of ["map_id", "scene_id"] as const)
    db.prepare(
      `UPDATE room_state SET ${column} = NULL, updated_at = CURRENT_TIMESTAMP
       WHERE room_id = ? AND ${column} IN (${mediaIds.map(() => "?").join(",")})`
    ).run(roomId, ...mediaIds);
}

mediaRouter.patch("/rooms/:roomId/media/bulk", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const parsed = bulkSelectionSchema
    .extend({
      category: z.enum(["map", "scene", "reference"]).optional(),
      visible: z.boolean().optional(),
      discardMapNotations: z.boolean().optional()
    })
    .refine((value) => value.category !== undefined || value.visible !== undefined)
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose assets and what to change about them." });
  const rows = selectedRoomMedia(roomId, parsed.data.ids);
  if (!rows) return res.status(404).json({ error: "One of those assets is not in this room." });
  const { category, visible } = parsed.data;
  // A Markdown reference has no image to show as a map or a scene, which is the
  // same rule the upload applies when it refuses to file one anywhere else.
  if (category && category !== "reference" && rows.some((row) => row.mime_type === "text/markdown"))
    return res.status(400).json({ error: "Markdown files can only be References." });
  const refiled = category ? rows.filter((row) => row.kind !== category) : [];
  const mapsLosingNotations = category && category !== "map" ? refiled.filter((row) => row.kind === "map") : [];
  const notationRows = mapsLosingNotations.length
    ? all<{ media_id: number; count: number }>(
        `SELECT media_id, COUNT(*) AS count FROM map_notations
         WHERE room_id = ? AND media_id IN (${mapsLosingNotations.map(() => "?").join(",")})
         GROUP BY media_id`,
        roomId,
        ...mapsLosingNotations.map((row) => row.id)
      )
    : [];
  const notationCount = notationRows.reduce((total, row) => total + row.count, 0);
  if (notationCount && !parsed.data.discardMapNotations)
    return res.status(409).json({
      error: `${notationCount} map notation${notationCount === 1 ? "" : "s"} would be permanently deleted.`,
      code: "MAP_NOTATIONS_EXIST",
      notationCount,
      mediaIds: notationRows.map((row) => row.media_id)
    });

  db.exec("BEGIN IMMEDIATE");
  try {
    const ids = rows.map((row) => row.id);
    const placeholders = ids.map(() => "?").join(",");
    if (category && refiled.length) {
      const refiledIds = refiled.map((row) => row.id);
      const refiledPlaceholders = refiledIds.map(() => "?").join(",");
      if (notationCount)
        db.prepare(
          `DELETE FROM map_notations WHERE room_id = ? AND media_id IN (${notationRows.map(() => "?").join(",")})`
        ).run(roomId, ...notationRows.map((row) => row.media_id));
      // `kind` predates `category` and a map is stored as a scene under it; the
      // upload writes the pair this way and so must anything that changes it.
      db.prepare(`UPDATE media SET kind = ?, category = ? WHERE room_id = ? AND id IN (${refiledPlaceholders})`).run(
        category === "map" ? "scene" : category,
        category,
        roomId,
        ...refiledIds
      );
      clearActiveMedia(roomId, refiledIds);
    }
    if (visible !== undefined)
      db.prepare(`UPDATE media SET visible = ? WHERE room_id = ? AND id IN (${placeholders})`).run(
        visible ? 1 : 0,
        roomId,
        ...ids
      );
    if (visible === false) clearActiveMedia(roomId, ids);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoom(roomId, { type: "media-updated" });
  res.status(204).end();
});

/**
 * A POST rather than a DELETE because the selection travels in the body, and a
 * body on a DELETE is the kind of thing an intermediary is entitled to drop.
 * Losing it would turn "delete these three" into a request naming nothing, so
 * the method is chosen to make that impossible rather than unlikely.
 */
mediaRouter.post("/rooms/:roomId/media/bulk-delete", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const parsed = bulkSelectionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose the assets to delete." });
  const rows = selectedRoomMedia(roomId, parsed.data.ids);
  if (!rows) return res.status(404).json({ error: "One of those assets is not in this room." });
  const ids = rows.map((row) => row.id);
  db.prepare(`DELETE FROM media WHERE room_id = ? AND id IN (${ids.map(() => "?").join(",")})`).run(roomId, ...ids);
  for (const row of rows)
    if (path.basename(row.stored_name) === row.stored_name) {
      fs.rmSync(path.join(uploadsDir, row.stored_name), { force: true });
      removeCachedThumbnails(row.id);
    }
  broadcastRoom(roomId, { type: "media-updated" });
  res.json({ deleted: ids.length });
});

mediaRouter.patch("/rooms/:roomId/media/:mediaId/visibility", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const mediaId = Number(req.params.mediaId);
  const parsed = z.object({ visible: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose whether this asset is visible." });
  const result = db
    .prepare(
      `UPDATE media SET visible = ?
       WHERE id = ? AND room_id = ? AND COALESCE(category, kind) IN ('map', 'scene', 'reference')`
    )
    .run(parsed.data.visible ? 1 : 0, mediaId, roomId);
  if (!result.changes) return res.status(404).json({ error: "Media not found." });
  broadcastRoom(roomId, { type: "media-updated" });
  res.status(204).end();
});
mediaRouter.patch("/rooms/:roomId/media/:mediaId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const mediaId = Number(req.params.mediaId);
  const parsed = z.object({ displayName: z.string().trim().max(120).nullable() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Names may be at most 120 characters." });
  const displayName = parsed.data.displayName || null;
  const result = db
    .prepare(
      `UPDATE media SET display_name = ?
       WHERE id = ? AND room_id = ? AND COALESCE(category, kind) IN ('map', 'scene', 'reference')`
    )
    .run(displayName, mediaId, roomId);
  if (!result.changes) return res.status(404).json({ error: "Media not found." });
  const row = one<MediaRow>(
    `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
     FROM media WHERE id = ? AND room_id = ?`,
    mediaId,
    roomId
  )!;
  broadcastRoom(roomId, { type: "media-updated" });
  res.json({ media: publicMedia(row) });
});

mediaRouter.post("/rooms/:roomId/references/:mediaId/reveal", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const mediaId = Number(req.params.mediaId);
  if (
    !one("SELECT 1 FROM media WHERE id = ? AND room_id = ? AND COALESCE(category, kind) = 'reference'", mediaId, roomId)
  )
    return res.status(404).json({ error: "Reference not found." });
  db.prepare("UPDATE media SET visible = 1 WHERE id = ? AND room_id = ?").run(mediaId, roomId);
  broadcastRoom(roomId, { type: "media-updated" });
  res.status(204).end();
});

mediaRouter.delete("/rooms/:roomId/media/:mediaId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const row = one<MediaRow>(
    `SELECT id, room_id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, visible, mime_type, size, created_at
     FROM media WHERE id = ? AND room_id = ?`,
    Number(req.params.mediaId),
    roomId
  );
  if (!row) return res.status(404).json({ error: "Media not found." });
  db.prepare("DELETE FROM media WHERE id = ?").run(row.id);
  if (path.basename(row.stored_name) === row.stored_name) {
    fs.rmSync(path.join(uploadsDir, row.stored_name), { force: true });
    removeCachedThumbnails(row.id);
  }
  broadcastRoom(roomId, { type: "media-updated" });
  res.status(204).end();
});

mediaRouter.get("/media/:mediaId/thumbnail", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const row = one<MediaRow & { music_enabled: number }>(
      `SELECT media.id, media.room_id, COALESCE(media.category, media.kind) AS kind, media.filename,
              media.display_name, media.stored_name, media.visible, media.mime_type, media.size, media.created_at,
              rooms.music_enabled
       FROM media JOIN rooms ON rooms.id = media.room_id WHERE media.id = ?`,
      Number(req.params.mediaId)
    );
    if (!row || !imageTypes.has(row.mime_type)) return res.status(404).json({ error: "Thumbnail not found." });
    const role = roomAccessRole(req.account!, row.room_id);
    const allowed = role === "gm" || (role === "player" && Boolean(row.visible));
    if (!allowed) return res.status(404).json({ error: "Thumbnail not found." });
    if (req.query.v !== undefined && req.query.v !== imageVersion(row.stored_name))
      return res.setHeader("Cache-Control", "no-store").status(404).json({ error: "Thumbnail not found." });
    if (redirectPreviewImage(req, res)) return;
    const cached = await ensureThumbnail(row);
    res.type("image/webp");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", req.query.v ? "private, max-age=31536000, immutable" : "private, no-cache");
    res.sendFile(path.basename(cached), { root: thumbnailsDir });
  } catch (error) {
    next(error);
  }
});

mediaRouter.get("/media/:mediaId/file", requireAuth, (req: AuthedRequest, res) => {
  const row = one<MediaRow & { music_enabled: number }>(
    `SELECT media.id, media.room_id, COALESCE(media.category, media.kind) AS kind, media.filename,
            media.display_name, media.stored_name, media.visible, media.mime_type, media.size, media.created_at,
            rooms.music_enabled
     FROM media JOIN rooms ON rooms.id = media.room_id WHERE media.id = ?`,
    Number(req.params.mediaId)
  );
  if (!row) return res.status(404).json({ error: "Media not found." });
  const role = roomAccessRole(req.account!, row.room_id);
  if (row.kind === "audio" && !row.music_enabled) return res.status(404).json({ error: "Media not found." });
  const allowed = role === "gm" || (role === "player" && (row.kind === "audio" || Boolean(row.visible)));
  if (!allowed) return res.status(404).json({ error: "Media not found." });
  if (path.basename(row.stored_name) !== row.stored_name)
    return res.status(404).json({ error: "Media file not found." });
  if (imageTypes.has(row.mime_type)) {
    if (req.query.v !== undefined && req.query.v !== imageVersion(row.stored_name))
      return res.setHeader("Cache-Control", "no-store").status(404).json({ error: "Media file not found." });
    if (redirectPreviewImage(req, res)) return;
    // Only a versioned image is immutable. Older links remain usable but revalidate.
    res.setHeader("Cache-Control", req.query.v ? "private, max-age=31536000, immutable" : "private, no-cache");
  }
  res.type(row.mime_type);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(row.filename)}`);
  res.sendFile(row.stored_name, { root: uploadsDir });
});

mediaRouter.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error instanceof multer.MulterError) {
    return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      error:
        error.code === "LIMIT_FILE_SIZE"
          ? `Maps and Scenes may be at most ${config.sceneImageUploadLimitMb} MB; References at most ${config.referenceImageUploadLimitMb} MB.`
          : error.message
    });
  }
  if (error instanceof Error && error.message.includes("PNG, JPEG, WebP, and Markdown"))
    return res.status(415).json({ error: error.message });
  next(error);
});
