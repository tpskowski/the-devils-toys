// Keep real browser documents open while the two executables take turns
// serving a single disposable installation. Never run both games at once.
import { chromium, expect } from "@playwright/test";
import { runSmoke } from "../harness.mjs";
import assert from "node:assert/strict";
import path from "node:path";

assert(process.argv[2], "Supply the native host");
const binary = path.resolve(process.argv[2]);
delete process.env.DEVILS_TEST_GAME_BIN;
delete process.env.DEVILS_TEST_TABLES_BIN;
await runSmoke(
  "Live browser changeover",
  async ({ base, setup, request, restartServers }) => {
    const user = await setup("Keeper", "disposable-browser-password");
    const { room } = await request(
      "/api/rooms",
      { method: "POST", headers: user.headers, body: JSON.stringify({ name: "Two hosts", system: "toybox" }) },
      201
    );
    const root = "/api/rooms/" + room.id;
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH });
    try {
      const tabs = [];
      const errors = [];
      async function open() {
        const context = await browser.newContext();
        const [name, value] = user.cookie.split("=");
        await context.addCookies([{ name, value, url: base }]);
        const page = await context.newPage();
        const events = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("websocket", (socket) =>
          socket.on("framereceived", ({ payload }) => events.push(JSON.parse(String(payload))))
        );
        const present = () => events.filter((e) => e.type === "presence").length;
        await page.goto(base + "/?room=" + room.id);
        await expect.poll(present, { timeout: 20000 }).toBeGreaterThan(0);
        const draft = page.getByRole("textbox", { name: "Chat message" });
        await expect(draft).toBeVisible();
        const origin = await page.evaluate(() => performance.timeOrigin);
        const tab = { page, draft, origin, present, events };
        tabs.push(tab);
        return tab;
      }
      async function restart(native) {
        if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
        else delete process.env.DEVILS_TEST_GAME_BIN;
        const previous = tabs.map((t) => t.present());
        await restartServers();
        for (const [i, tab] of tabs.entries()) {
          await expect.poll(tab.present, { timeout: 20000 }).toBeGreaterThan(previous[i]);
          assert.equal(await tab.page.evaluate(() => performance.timeOrigin), tab.origin, "Opened a new document");
        }
      }
      async function action(tab, suffix, handler) {
        const path = root + suffix;
        const response = tab.page.waitForResponse((r) => r.url() === base + path && r.request().method() === "POST");
        await handler();
        const res = await response;
        assert.equal(res.status(), 201);
        const { message } = await res.json();
        for (const t of tabs) {
          const delivered = () => t.events.filter((e) => e.type === "message" && e.message.id === message.id).length;
          await expect.poll(delivered, { timeout: 15000 }).toBe(1);
        }
        return message;
      }
      const send = async (tab, text) => {
        await expect(tab.draft).toHaveValue(text);
        const message = await action(tab, "/messages", () =>
          tab.page.getByRole("button", { name: "Send message", exact: true }).click()
        );
        assert.equal(message.body, text);
        await expect(tab.draft).toHaveValue("");
      };
      const roll = async (tab) => {
        await tab.page.getByRole("button", { name: "Roll dice", exact: true }).click();
        const message = await action(tab, "/rolls", () =>
          tab.page.getByRole("button", { name: "Roll 1d20", exact: true }).click()
        );
        assert.equal(message.kind, "roll");
      };
      const previous = await open();
      const a = "For the next turn.";
      const b = "Hold the door.";
      await previous.draft.fill(a);
      await restart(true);
      const native = await open();
      await send(previous, a);
      await roll(previous);
      await native.draft.fill(b);
      await restart(false);
      await send(native, b);
      await roll(native);
      const { messages } = await request(root + "/messages", { headers: user.headers });
      const texts = messages.filter((m) => m.body === a || m.body === b);
      assert.deepEqual(texts.map((m) => m.body).sort(), [a, b].sort());
      assert.equal(messages.filter((m) => m.kind === "roll").length, 2);
      for (const tab of tabs) {
        const ids = tab.events.filter((e) => e.type === "message").map((e) => e.message.id);
        assert.deepEqual(new Set(ids).size, ids.length);
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
  { env: { HOST: "127.0.0.1", DEVILS_TOYS_THEME_CATALOG_URL: "" } }
);
