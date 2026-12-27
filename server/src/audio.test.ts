import { describe, expect, it, vi } from "vitest";
import express from "express";
import { once } from "node:events";
import { parseFile } from "music-metadata";
import { deleteRoom } from "./rooms.js";
import type { AuthedRequest } from "./auth.js";
import { logger } from "./logger.js";

vi.mock("music-metadata", () => ({ parseFile: vi.fn() }));
import { db, one } from "./db.js";
import { audioRouter, pauseRoomAudio, roomMusicEnabled } from "./audio.js";
import { installToybox } from "./test-fixture.js";

installToybox();

function seedRoom(id: number, enabled: boolean) {
  db.prepare("INSERT INTO accounts (id, username, password_hash, account_role) VALUES (?, ?, 'hash', 'gm')").run(
    id,
    `gm-${id}`
  );
  db.prepare(
    "INSERT INTO rooms (id, name, system, theme, music_enabled, created_by) VALUES (?, ?, 'toybox', 'used', ?, ?)"
  ).run(id, `Room ${id}`, enabled ? 1 : 0, id);
  db.prepare("INSERT INTO room_state (room_id) VALUES (?)").run(id);
}

describe("optional room music", () => {
  it("is unavailable until the room setting is enabled", () => {
    seedRoom(1, false);

    expect(roomMusicEnabled(1)).toBe(false);
    db.prepare("UPDATE rooms SET music_enabled = 1 WHERE id = 1").run();
    expect(roomMusicEnabled(1)).toBe(true);
  });

  it("discards a failed metadata read after room deletion", async () => {
    seedRoom(3, true);
    db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (3, 3, 'gm')").run();
    db.prepare(
      `INSERT INTO media (id, room_id, uploaded_by, kind, filename, stored_name, mime_type, size)
      VALUES (31, 3, 3, 'audio', 'missing.mp3', 'missing.mp3', 'audio/mpeg', 1)`
    ).run();
    let rejectMetadata!: (error: Error) => void;
    vi.mocked(parseFile).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectMetadata = reject;
        })
    );
    const errors = vi.spyOn(logger, "error");
    const server = express()
      .use(express.json())
      .use((req: AuthedRequest, res, next) => {
        req.account = { id: 3, username: "gm-3", role: "gm", isAdmin: false };
        res.locals.cliKeyId = 42;
        next();
      })
      .use(audioRouter)
      .listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const port = (server.address() as { port: number }).port;
      const response = await fetch(`http://127.0.0.1:${port}/rooms/3/audio/playback`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackId: 31, position: 0, playing: true })
      });
      expect(response.status).toBe(200);
      expect(parseFile).toHaveBeenCalledOnce();
      expect(deleteRoom(3)).toBe(true);
      rejectMetadata(new Error("Deleted during metadata read"));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(one("SELECT 1 FROM room_state WHERE room_id = 3")).toBeUndefined();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      server.close();
      errors.mockRestore();
    }
  });

  it("stops active playback when the feature is disabled", () => {
    seedRoom(2, true);
    db.prepare("UPDATE room_state SET audio_json = ? WHERE room_id = 2").run(
      JSON.stringify({
        trackId: 42,
        playing: true,
        position: 7,
        repeat: "all",
        shuffle: true,
        updatedAt: new Date().toISOString()
      })
    );

    pauseRoomAudio(2);

    const stored = JSON.parse(
      one<{ audio_json: string }>("SELECT audio_json FROM room_state WHERE room_id = 2")!.audio_json
    );
    expect(stored).toMatchObject({ trackId: 42, playing: false, repeat: "all", shuffle: true });
    expect(stored.position).toBeGreaterThanOrEqual(7);
  });
});
