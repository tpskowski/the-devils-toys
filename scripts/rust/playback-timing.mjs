// Optional real-duration check. Requires ffmpeg with libmp3lame and ffprobe.
// Run with DEVILS_TEST_GAME_BIN or DEVILS_TEST_REFERENCE_ROOT as in the other
// HTTP checks. Compare the server's timestamps, without any browser open.
import { audioRoom } from "./playback-fixture.mjs";
import { runSmoke } from "../harness.mjs";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

await runSmoke("Timed silent MP3 files", async (h) => {
  const { room, audio, base, send, upload, two } = await audioRoom(h);
  const { playlist } = await send("POST", base + "/playlists", { name: "Timing" }, 201);
  const db = new DatabaseSync(path.join(h.dataDir, "devils-toys.sqlite"), { readOnly: true });
  db.exec("PRAGMA busy_timeout=3000");
  const read = db.prepare("SELECT audio_json FROM room_state WHERE room_id=?");
  const results = [];
  console.log("profile expected_ms observed_ms offset_ms advanced");
  // Generated silence exercises metadata, frame duration and scheduling.
  // All six inputs are 1.75 s before encoding. ffprobe includes encoder padding.
  try {
    for (const [label, rate, channels, codec, bit, tag, xing] of [
      ["cbr", 44100, 2, "-b:a", "128k", 3, 1],
      ["vbr", 44100, 2, "-q:a", "3", 4, 1],
      ["no-xing", 44100, 2, "-b:a", "192k", 4, 0],
      ["mpeg2", 22050, 1, "-b:a", "64k", 3, 1],
      ["mpeg2.5", 11025, 1, "-b:a", "32k", 4, 1],
      ["48k", 48000, 2, "-q:a", "4", 4, 1]
    ]) {
      const mp3 = path.join(h.dataDir, "trial-" + label + ".mp3");
      execFileSync("ffmpeg", [
        "-loglevel",
        "error",
        "-threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=sample_rate=" + rate + ":channel_layout=" + (channels === 2 ? "stereo" : "mono"),
        "-t",
        "1.75",
        "-c:a",
        "libmp3lame",
        codec,
        bit,
        "-metadata",
        "title=Silent timing — ĥĵ",
        "-id3v2_version",
        String(tag),
        "-write_xing",
        String(xing),
        mp3
      ]);
      const length = Number(
        execFileSync("ffprobe", [
          "-v",
          "error",
          "-show_entries",
          "format=duration",
          "-of",
          "default=noprint_wrappers=1:nokey=1",
          mp3
        ])
          .toString()
          .trim()
      );
      assert(Number.isFinite(length) && length > 1.7 && length < 2.1);
      const id = await upload(label, await readFile(mp3));
      await send("PATCH", base + "/playlists/" + playlist.id, { trackIds: [id, two] });
      const target = length - 0.2;
      const p = { trackId: id, playing: true, position: 0.2, shuffle: false, repeat: "off", playlistId: playlist.id };
      const { playback } = await send("PATCH", audio + "/playback", p);
      assert(playback.serverManaged);
      let state,
        deadline = Date.now() + 4800;
      do {
        await delay(15);
        state = JSON.parse(read.get(room.id).audio_json);
      } while (Date.now() < deadline && state.trackId === id && state.serverManaged);
      const elapsed = (Date.parse(state.updatedAt) - Date.parse(playback.updatedAt)) / 1000;
      const advanced = state.serverManaged && state.trackId === two && state.playing;
      console.log(
        label,
        Math.round(target * 1000),
        Math.round(elapsed * 1000),
        Math.round((elapsed - target) * 1000),
        advanced
      );
      assert(advanced, label + " did not advance to the second track");
      assert(Math.abs(elapsed - target) < 0.4, label + " missed the expected transition time by 400 ms or more");
      results.push(label);
      await send("PATCH", audio + "/playback", { ...p, playing: false });
    }
    assert.equal(results.length, 6);
  } finally {
    db.close();
  }
});
