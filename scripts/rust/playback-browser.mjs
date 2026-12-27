// Deliver an early media-ended signal in two GM browsers. Only the server
// should advance a CLI session. A browser command must return control to the GM.
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import path from "node:path";
import { runSmoke } from "../harness.mjs";
import { audioRoom } from "./playback-fixture.mjs";

assert(process.argv[2], "Supply the native host");
const exe = path.resolve(process.argv[2]);
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH });
try {
  for (const mode of ["node", "rust"]) {
    if (mode === "rust") process.env.DEVILS_TEST_GAME_BIN = exe;
    else delete process.env.DEVILS_TEST_GAME_BIN;
    await runSmoke(mode + " playlist with two GM browsers", async (h) => {
      const { room, audio, gm, send, one, two, three } = await audioRoom(h, 800);
      const library = (await send("GET", audio)).tracks;
      const url = (id) => library.find((track) => track.id === id).url;
      const writes = [];
      const errors = [];
      const open = async () => {
        const context = await browser.newContext();
        const [name, value] = gm.cookie.split("=");
        await context.addCookies([{ name, value, url: h.base }]);
        const page = await context.newPage();
        const received = [];
        page.on("websocket", (socket) =>
          socket.on("framereceived", ({ payload }) => {
            const event = JSON.parse(String(payload));
            if (event.type === "audio-playback") received.push(event.playback);
          })
        );
        page.on("request", (request) => {
          if (request.url() === h.base + audio + "/playback" && request.method() === "PATCH")
            writes.push(request.postDataJSON().trackId);
        });
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(h.base + "/?room=" + room.id);
        const element = page.locator(".audio-dock-gm audio");
        await expect(element).toBeAttached({ timeout: 20000 });
        return { element, received };
      };
      const tabs = await Promise.all([open(), open()]);
      const showing = (id) =>
        Promise.all(tabs.map(({ element }) => expect(element).toHaveAttribute("src", url(id), { timeout: 10000 })));
      const start = (trackId, position, headers) =>
        send(
          "PATCH",
          audio + "/playback",
          { playing: true, trackId, position, repeat: "off", shuffle: false, playlistId: null },
          200,
          headers
        );
      assert.equal((await start(one, 0)).playback.serverManaged, true);
      await showing(one);
      await Promise.all(tabs.map(({ element }) => element.dispatchEvent("ended")));
      await start(one, 86400);
      await showing(two);
      assert.deepEqual(writes, []);
      for (const { received } of tabs) {
        assert.deepEqual(
          received.map((s) => s.trackId),
          [one, one, two]
        );
        assert(received.every((s) => s.serverManaged === true));
      }
      assert.equal((await start(one, 0, gm.headers)).playback.serverManaged, false);
      await showing(one);
      await tabs[0].element.dispatchEvent("ended");
      await showing(two);
      assert.deepEqual(writes, [two]);
      const latest = (await send("GET", audio)).playback;
      assert.equal(latest.serverManaged, false);
      assert.equal(latest.trackId, two);
      assert(!tabs.some((t) => t.received.some((s) => s.trackId === three)));
      assert.deepEqual(errors, []);
    });
  }
} finally {
  await browser.close();
}
