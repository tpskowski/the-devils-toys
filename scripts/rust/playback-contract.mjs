// Observe storage directly. Reading /audio would start a new timer on a freshly
// opened host and could hide a failure to advance with every browser closed.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { audioRoom } from "./playback-fixture.mjs";
import { runSmoke } from "../harness.mjs";

await runSmoke("Headless playlist progression and cancellation", async (h) => {
  const { gm, cli, room, audio, send, base, enabled, one, two, three, upload } = await audioRoom(h);
  const broken = await upload(
    "NoFrames",
    Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]), Buffer.alloc(64)])
  );
  const { playlist } = await send("POST", base + "/playlists", { name: "Reverse" }, 201);
  const playlistId = playlist.id;
  const list = base + "/playlists/" + playlist.id;
  await send("PATCH", list, { trackIds: [three, one] });
  const db = new DatabaseSync(path.join(h.dataDir, "devils-toys.sqlite"), { readOnly: true });
  db.exec("PRAGMA busy_timeout = 3000");
  try {
    const query = db.prepare("SELECT audio_json FROM room_state WHERE room_id=?");
    const read = () => JSON.parse(query.get(room.id).audio_json);
    const until = async (test, why) => {
      const deadline = Date.now() + 9000;
      while (Date.now() < deadline) {
        const state = read();
        if (test(state)) return state;
        await delay(35);
      }
      assert.fail(why + " " + JSON.stringify(read()));
    };
    const update = async (trackId, overrides = {}, headers = cli) =>
      (
        await send(
          "PATCH",
          audio + "/playback",
          {
            trackId,
            position: 86400,
            playing: true,
            repeat: "off",
            shuffle: false,
            playlistId,
            ...overrides
          },
          200,
          headers
        )
      ).playback;
    const started = await update(three, { position: 0 });
    assert.equal(started.serverManaged, true);
    await delay(250);
    assert.equal(read().trackId, three);
    await until((s) => s.trackId === one && s.playing, "Playlist did not follow its configured order");
    await update(one);
    await until((s) => !s.playing && s.trackId === one && s.position === 0, "Last track did not stop");
    await update(one, { repeat: "all" });
    await until((s) => s.trackId === three && s.playing, "Repeat all did not wrap");
    const same = await update(three, { repeat: "one" });
    await until(
      (s) => s.updatedAt !== same.updatedAt && s.trackId === three && s.position === 0 && s.playing,
      "Repeat one did not restart"
    );
    await update(one, { shuffle: true });
    await until((s) => s.trackId === three && s.playing, "Shuffle failed to exclude the current track");
    await update(three, { position: 1.2 });
    await send("PATCH", list, { trackIds: [three, two] });
    await until((s) => s.trackId === two && s.playing, "Advance ignored the live playlist");
    await update(one, { playlistId: null });
    await until((s) => s.trackId === two && s.playing, "Unfiltered library order changed");
    // A reboot drops the timer. The next library read must resume the
    // saved playhead and schedule exactly one job for the current track.
    await update(three, { position: 0, repeat: "all" });
    await h.restartServers();
    const resumed = (await send("GET", audio)).playback;
    assert.equal(resumed.serverManaged, true);
    assert.equal(resumed.trackId, three);
    assert.ok(resumed.position > 0);
    await until((s) => s.trackId === two && s.playing, "Playback did not resume after a host restart");
    await update(broken);
    await until(
      (s) => s.serverManaged === false && s.playing && s.trackId === broken,
      "Unreadable track failed to hand back to a browser"
    );
    // Replacing a timer for the same track must invalidate the original job.
    await update(three);
    const browser = await update(three, {}, gm.headers);
    assert.equal(browser.serverManaged, false);
    await delay(350);
    assert.deepEqual(read(), browser);
    await update(three);
    const paused = await update(three, { playing: false, position: 1 });
    await delay(350);
    assert.deepEqual(read(), paused);
    await update(three);
    await enabled(false);
    await delay(350);
    assert.equal(read().playing, false);
    await enabled(true);
    await update(three);
    await send("DELETE", audio + "/" + three, undefined, 204);
    await delay(350);
    assert.equal(read().trackId, null);
    assert.equal(read().playing, false);
  } finally {
    db.close();
  }
});
