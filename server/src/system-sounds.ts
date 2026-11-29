import path from "node:path";
import express from "express";
import type { SystemId } from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { one } from "./db.js";
import { systemOrThrow } from "./systems.js";
import { installedSystemRoot } from "./system-content.js";

export const systemSoundRouter = express.Router();

// Only declared, installed audio is served. Neither URL parameters nor imported
// remote credit links are ever used as filesystem paths or fetched by the server.
systemSoundRouter.get("/rooms/:roomId/system-sounds/:soundId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (!roomAccessRole(req.account!, roomId)) return res.status(403).json({ error: "Room access required." });
  const room = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId);
  const sound = room && systemOrThrow(room.system).sounds?.find((sound) => sound.id === req.params.soundId);
  if (!room || !sound) return res.status(404).json({ error: "Sound not found." });
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-cache");
  res.type(sound.file.endsWith(".mp3") ? "audio/mpeg" : sound.file.endsWith(".wav") ? "audio/wav" : "audio/ogg");
  return res.sendFile(sound.file, { root: path.resolve(installedSystemRoot(room.system), "sounds") }, (error) => {
    if (error && !res.headersSent) res.status(404).json({ error: "Sound file not found." });
  });
});
