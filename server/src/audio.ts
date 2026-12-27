import crypto from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { logger } from "./logger.js";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import { checkUploadedFile } from "./maintenance.js";
import { parseFile } from "music-metadata";
import { z } from "zod";
import type { AudioPlaybackState, MediaAsset, RoomAudioState } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth, roomRole } from "./auth.js";
import { config } from "./config.js";
import { storedUploadBytes } from "./upload-usage.js";
import { all, db, one } from "./db.js";
import { broadcastRoom } from "./realtime.js";
import { readMp3Metadata, type Mp3Metadata } from "./mp3-metadata.js";
import { playlistsFor } from "./playlists.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { playerPreview } from "./preview-context.js";

export const audioRouter = express.Router();
const uploadsDir = path.join(config.dataDir, "uploads");

interface AudioRow {
  id: number;
  room_id: number;
  kind: "audio";
  filename: string;
  stored_name: string;
  mime_type: string;
  artist: string | null;
  title: string | null;
  album: string | null;
  track_no: number | null;
  metadata_loaded: number;
  size: number;
  created_at: string;
}

/** The columns every read of a track needs, kept in one place. */
const audioColumns = `id, room_id, kind, filename, stored_name, mime_type, artist, title, album, track_no,
   metadata_loaded, size, created_at`;

const upload = multer({
  defParamCharset: "utf8",
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename(_req, _file, callback) {
      callback(null, `${crypto.randomUUID()}.mp3`);
    }
  }),
  limits: { fileSize: config.audioUploadLimitMb * 1024 * 1024, files: 1 },
  fileFilter(_req, file, callback) {
    if (file.mimetype === "audio/mpeg" || file.mimetype === "audio/mp3") callback(null, true);
    else callback(new Error("Only MP3 audio is supported."));
  }
});

function publicAudio(row: AudioRow): MediaAsset {
  return {
    id: row.id,
    roomId: row.room_id,
    kind: row.kind,
    filename: row.filename,
    artist: row.artist,
    title: row.title,
    album: row.album,
    trackNo: row.track_no,
    mimeType: row.mime_type,
    size: row.size,
    visible: true,
    createdAt: row.created_at,
    url: `/api/media/${row.id}/file`
  };
}

function withMetadata(row: AudioRow) {
  if (row.metadata_loaded) return row;
  let metadata: Mp3Metadata = { artist: null, title: null, album: null, trackNo: null };
  try {
    if (path.basename(row.stored_name) === row.stored_name)
      metadata = readMp3Metadata(path.join(uploadsDir, row.stored_name));
  } catch {
    // A missing or malformed tag must not make the room's playlist unavailable.
  }
  // The reader fills what the row is missing and never overwrites it, so a row
  // sent back through this pass keeps whatever a GM has already corrected.
  const read = {
    artist: row.artist ?? metadata.artist,
    title: row.title ?? metadata.title,
    album: row.album ?? metadata.album,
    track_no: row.track_no ?? metadata.trackNo
  };
  // Preview may read legacy tags, but must not persist its lazy metadata backfill.
  if (!playerPreview.getStore()) {
    db.prepare("UPDATE media SET artist = ?, title = ?, album = ?, track_no = ?, metadata_loaded = 1 WHERE id = ?").run(
      read.artist,
      read.title,
      read.album,
      read.track_no,
      row.id
    );
  }
  return { ...row, ...read, metadata_loaded: 1 };
}

function requireGm(req: AuthedRequest, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId) || roomAccessRole(req.account!, roomId) !== "gm") {
    res.status(403).json({ error: "Only the room GM can manage shared audio." });
    return;
  }
  if (!roomMusicEnabled(roomId)) {
    res.status(409).json({ error: "Music playback is not enabled for this room." });
    return;
  }
  return roomId;
}

export function roomMusicEnabled(roomId: number) {
  return Boolean(one<{ music_enabled: number }>("SELECT music_enabled FROM rooms WHERE id = ?", roomId)?.music_enabled);
}

function removeUpload(file?: Express.Multer.File) {
  if (file && path.basename(file.filename) === file.filename) fs.rmSync(file.path, { force: true });
}

/**
 * An ID3 tag or a bare frame header. Taken by path so the campaign importer holds
 * imported music to exactly what a hand upload is held to.
 */
export function isMp3File(file: string) {
  const bytes = Buffer.alloc(3);
  let descriptor: number;
  try {
    descriptor = fs.openSync(file, "r");
  } catch {
    return false;
  }
  try {
    fs.readSync(descriptor, bytes, 0, 3, 0);
  } finally {
    fs.closeSync(descriptor);
  }
  return bytes.toString("ascii") === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
}

const isMp3 = (file: Express.Multer.File) => isMp3File(file.path);

function storedPlayback(roomId: number): AudioPlaybackState {
  const raw = one<{ audio_json: string }>("SELECT audio_json FROM room_state WHERE room_id = ?", roomId)?.audio_json;
  let state: Partial<AudioPlaybackState> = {};
  try {
    state = JSON.parse(raw || "{}");
  } catch {
    state = {};
  }
  const updatedAt = typeof state.updatedAt === "string" ? state.updatedAt : new Date().toISOString();
  const elapsed = state.playing ? Math.max(0, (Date.now() - Date.parse(updatedAt)) / 1000) : 0;
  return {
    trackId: typeof state.trackId === "number" ? state.trackId : null,
    playing: Boolean(state.playing),
    serverManaged: state.serverManaged === true,
    position: Math.max(0, Number(state.position ?? 0) + elapsed),
    repeat: state.repeat === "all" || state.repeat === "one" ? state.repeat : "off",
    shuffle: Boolean(state.shuffle),
    // Which playlist the room is playing through, or null for its whole
    // library. A blob with a tolerant reader, so nothing needs migrating.
    playlistId: typeof state.playlistId === "number" ? state.playlistId : null,
    updatedAt: new Date().toISOString()
  };
}

// Each save invalidates both pending metadata reads and outstanding timers.
const advancing = new Map<number, AbortController>();

export function cancelRoomPlayback(roomId: number) {
  advancing.get(roomId)?.abort();
  advancing.delete(roomId);
}

function schedulePlayback(roomId: number, state: AudioPlaybackState) {
  cancelRoomPlayback(roomId);
  if (!state.serverManaged || !state.playing || !state.trackId) return;
  const job = new AbortController();
  advancing.set(roomId, job);
  void advancePlayback(roomId, state, job.signal)
    .catch((error) => {
      if (!job.signal.aborted) logger.error("Could not advance room audio", { roomId, error: String(error) });
    })
    .finally(() => {
      if (advancing.get(roomId) === job) advancing.delete(roomId);
    });
}

async function advancePlayback(roomId: number, state: AudioPlaybackState, signal: AbortSignal) {
  if (!state.trackId) return;
  function activePlayback() {
    if (signal.aborted || !roomMusicEnabled(roomId)) return;
    const current = storedPlayback(roomId);
    if (current.serverManaged && current.playing && current.trackId === state.trackId) return current;
  }
  const row = one<{ stored_name: string }>(
    "SELECT stored_name FROM media WHERE room_id = ? AND id = ? AND kind = 'audio'",
    roomId,
    state.trackId
  );
  let duration: number | undefined;
  if (row && path.basename(row.stored_name) === row.stored_name) {
    try {
      duration = (await parseFile(path.join(uploadsDir, row.stored_name), { duration: true, skipCovers: true })).format
        .duration;
    } catch {
      // An unreadable track cannot drive a timer. Fall back to browser playback.
    }
  }
  const active = activePlayback();
  if (!active) return;
  if (!duration || !Number.isFinite(duration) || duration > 86400) {
    const playback = savePlayback(roomId, { ...active, serverManaged: false });
    broadcastRoom(roomId, { type: "audio-playback", playback });
    return;
  }
  const remaining = (duration - state.position) * 1000 - (Date.now() - Date.parse(state.updatedAt));
  await delay(Math.max(100, remaining), undefined, { signal, ref: false });
  const current = activePlayback();
  if (!current) return;
  const playlist = current.playlistId && playlistsFor(roomId).find((p) => p.id === current.playlistId);
  const ids = playlist
    ? playlist.trackIds
    : all<{ id: number }>("SELECT id FROM media WHERE room_id = ? AND kind = 'audio' ORDER BY id", roomId).map(
        (row) => row.id
      );
  const index = ids.indexOf(current.trackId!);
  let next = ids[index + 1] ?? (current.repeat === "all" ? ids[0] : undefined);
  if (current.repeat === "one") next = current.trackId!;
  else if (current.shuffle && ids.length > 1) {
    const others = ids.filter((id) => id !== current.trackId);
    next = others[Math.floor(Math.random() * others.length)];
  }
  const playback = savePlayback(roomId, {
    ...current,
    trackId: next ?? current.trackId,
    playing: next !== undefined,
    position: 0
  });
  broadcastRoom(roomId, { type: "audio-playback", playback });
}

function savePlayback(roomId: number, state: Omit<AudioPlaybackState, "updatedAt">) {
  const playback: AudioPlaybackState = {
    ...state,
    position: Math.max(0, state.position),
    updatedAt: new Date().toISOString()
  };
  db.prepare(
    `INSERT INTO room_state (room_id, audio_json, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(room_id) DO UPDATE SET audio_json = excluded.audio_json, updated_at = CURRENT_TIMESTAMP`
  ).run(roomId, JSON.stringify(playback));
  schedulePlayback(roomId, playback);
  return playback;
}

export function pauseRoomAudio(roomId: number) {
  const current = storedPlayback(roomId);
  const playback = savePlayback(roomId, { ...current, playing: false });
  broadcastRoom(roomId, { type: "audio-playback", playback });
}

audioRouter.get("/rooms/:roomId/audio", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (!roomAccessRole(req.account!, roomId)) return res.status(404).json({ error: "Room not found." });
  if (!roomMusicEnabled(roomId)) return res.status(409).json({ error: "Music playback is not enabled for this room." });
  const tracks = all<AudioRow>(
    `SELECT ${audioColumns} FROM media WHERE room_id = ? AND kind = 'audio' ORDER BY id`,
    roomId
  )
    .map(withMetadata)
    .map(publicAudio);
  const playback = storedPlayback(roomId);
  if (playback.trackId && !tracks.some((track) => track.id === playback.trackId))
    Object.assign(playback, { trackId: null, playing: false, position: 0 });
  const playlists = playlistsFor(roomId);
  // A playlist deleted while the room was playing through it leaves the room on
  // its whole library rather than on nothing.
  if (playback.playlistId && !playlists.some((entry) => entry.id === playback.playlistId)) playback.playlistId = null;
  // Restore an active timer after a process restart when listeners reconnect.
  if (playback.serverManaged && playback.playing && !advancing.has(roomId)) schedulePlayback(roomId, playback);
  res.json({ tracks, playback, playlists } satisfies RoomAudioState);
});

audioRouter.post(
  "/rooms/:roomId/audio",
  requireAuth,
  upload.single("file"),
  checkUploadedFile,
  (req: AuthedRequest, res: express.Response) => {
    const roomId = requireGm(req, res);
    if (!roomId) {
      removeUpload(req.file);
      return;
    }
    if (!req.file) return res.status(400).json({ error: "Choose an MP3 file." });
    if (!isMp3(req.file)) {
      removeUpload(req.file);
      return res.status(415).json({ error: "The file contents do not match MP3 audio." });
    }
    const used = storedUploadBytes();
    if (used + req.file.size > config.uploadLimitMb * 1024 * 1024) {
      removeUpload(req.file);
      return res.status(413).json({ error: "The server upload-storage allowance has been reached." });
    }
    const metadata = readMp3Metadata(req.file.path);
    const result = db
      .prepare(
        `INSERT INTO media
           (room_id, uploaded_by, kind, filename, stored_name, artist, title, album, track_no,
            metadata_loaded, mime_type, size)
         VALUES (?, ?, 'audio', ?, ?, ?, ?, ?, ?, 1, 'audio/mpeg', ?)`
      )
      .run(
        roomId,
        req.account!.id,
        path.basename(req.file.originalname).slice(0, 200) || "track.mp3",
        req.file.filename,
        metadata.artist,
        metadata.title,
        metadata.album,
        metadata.trackNo,
        req.file.size
      );
    const track = one<AudioRow>(`SELECT ${audioColumns} FROM media WHERE id = ?`, Number(result.lastInsertRowid))!;
    broadcastRoom(roomId, { type: "audio-updated" });
    res.status(201).json({ track: publicAudio(track) });
  }
);

audioRouter.patch("/rooms/:roomId/audio/playback", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const parsed = z
    .object({
      trackId: z.number().int().positive().nullable(),
      playing: z.boolean(),
      position: z.number().finite().min(0).max(86400),
      repeat: z.enum(["off", "all", "one"]).optional(),
      shuffle: z.boolean().optional(),
      playlistId: z.number().int().positive().nullable().optional()
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid track and playback position." });
  if (
    parsed.data.trackId &&
    !one("SELECT 1 FROM media WHERE id = ? AND room_id = ? AND kind = 'audio'", parsed.data.trackId, roomId)
  )
    return res.status(404).json({ error: "Track not found." });
  const current = storedPlayback(roomId);
  const playback = savePlayback(roomId, {
    serverManaged: Boolean(res.locals.cliKeyId),
    trackId: parsed.data.trackId,
    playing: parsed.data.trackId ? parsed.data.playing : false,
    position: parsed.data.trackId ? parsed.data.position : 0,
    repeat: parsed.data.repeat ?? current.repeat,
    shuffle: parsed.data.shuffle ?? current.shuffle,
    playlistId: parsed.data.playlistId === undefined ? current.playlistId : parsed.data.playlistId
  });
  broadcastRoom(roomId, { type: "audio-playback", playback });
  res.json({ playback });
});

audioRouter.delete("/rooms/:roomId/audio/:mediaId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = requireGm(req, res);
  if (!roomId) return;
  const row = one<AudioRow>(
    `SELECT ${audioColumns} FROM media WHERE id = ? AND room_id = ? AND kind = 'audio'`,
    Number(req.params.mediaId),
    roomId
  );
  if (!row) return res.status(404).json({ error: "Track not found." });
  const playback = storedPlayback(roomId);
  if (playback.trackId === row.id)
    savePlayback(roomId, {
      trackId: null,
      playing: false,
      position: 0,
      repeat: playback.repeat,
      shuffle: playback.shuffle,
      playlistId: playback.playlistId
    });
  db.prepare("DELETE FROM media WHERE id = ?").run(row.id);
  if (path.basename(row.stored_name) === row.stored_name)
    fs.rmSync(path.join(uploadsDir, row.stored_name), { force: true });
  broadcastRoom(roomId, { type: "audio-updated" });
  res.status(204).end();
});

audioRouter.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error instanceof multer.MulterError)
    return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      error:
        error.code === "LIMIT_FILE_SIZE" ? `MP3 files may be at most ${config.audioUploadLimitMb} MB.` : error.message
    });
  if (error instanceof Error && error.message.includes("MP3")) return res.status(415).json({ error: error.message });
  next(error);
});
