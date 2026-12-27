// Exercise the production assets and both servers with the game stopped.
// Build via npm run rust:editor first, or pass --plain for the ordinary Vite build.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import path from "node:path";
import { runSmoke } from "../harness.mjs";
import { previousClient } from "./previous-client.mjs";

const args = process.argv.slice(2);
const plain = args.includes("--plain");
const binary = args.find((arg) => arg !== "--plain");
if (binary) process.env.DEVILS_TEST_GAME_BIN = process.env.DEVILS_TEST_TABLES_BIN = path.resolve(binary);
const previous = Boolean(process.env.DEVILS_TEST_PREVIOUS_CLIENT);
if (previous) assert(plain, "Use --plain to exercise the older editor");
const modes = plain ? ["plain", "small"] : ["load", "blocked", "pending", "small"];
await runSmoke(
  "Editor browser",
  async ({ setup, tablesBase, tablesJson, stopGameServer }) => {
    const { cookie, headers } = await setup("EditorTester", "disposable-browser-test");
    await stopGameServer();
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH });
    let reference;
    try {
      if (previous) reference = await previousClient(tablesBase, true);
      const url = reference?.url ?? tablesBase;
      for (const mode of modes) {
        const count = mode === "small" ? 4 : 80;
        const markdown = Array.from(
          { length: count },
          (_, i) =>
            "### Event " +
            i +
            "\n\nNotes " +
            i +
            " 🌦️\n\n| d6 | Result |\n| --- | --- |\n| 1-6 | Result " +
            i +
            (i ? " <!-- next-table: event-" + (i - 1) + " -->" : "") +
            " |\n"
        ).join("\n");
        const name = "Editor " + mode;
        const id = (
          await tablesJson(
            "/api/table-sets",
            { method: "POST", headers, body: JSON.stringify({ name, markdown, tags: [] }) },
            201
          )
        ).body.set.id.split(":")[1];
        const mobile = mode === "blocked" || mode === "small";
        const page = await browser.newPage({
          hasTouch: mobile,
          isMobile: mobile,
          viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 840 },
          reducedMotion: "reduce"
        });
        page.setDefaultTimeout(15000);
        const [key, value] = cookie.split("=");
        await page.context().addCookies([{ name: key, value, url }]);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        let attempts = 0;
        const held = Promise.withResolvers(),
          requested = Promise.withResolvers();
        await page.route("**/*.wasm", async (route) => {
          attempts++;
          requested.resolve();
          if (mode === "blocked" || mode === "pending") {
            await held.promise;
            await route.abort("failed");
          } else await route.continue();
        });
        // Observe completion without modifying the app bundle or its exports.
        await page.addInitScript(() => {
          const original = WebAssembly.instantiateStreaming.bind(WebAssembly);
          WebAssembly.instantiateStreaming = async (...args) => {
            const result = await original(...args);
            if (result.instance.exports.applyTableEdit) window.compiledEditor = true;
            return result;
          };
        });
        const start = performance.now();
        await page.goto(url);
        const select = page.locator(".sets-open").filter({ hasText: name });
        await select.waitFor();
        const ready = performance.now() - start;
        assert.equal(attempts, 0);
        if (mobile) await select.tap();
        else await select.click();
        const open = page.locator(".set-editor-list li button").first();
        await open.waitFor();
        assert.equal(attempts, 0);
        if (mobile) await open.tap();
        else await open.press("Enter");
        const field = page.getByLabel("Row 1, Result", { exact: true });
        const draft = "Rain | wind — " + mode + " ⛈️";
        await field.fill(draft);
        if (mode === "load") {
          await page.waitForFunction(() => window.compiledEditor === true);
        } else if (mode === "blocked" || mode === "pending") {
          const timeout = AbortSignal.timeout(15000);
          await Promise.race([
            requested.promise,
            new Promise((_, reject) =>
              timeout.addEventListener("abort", () => reject(new Error("Missing WASM request")))
            )
          ]);
          if (mode === "blocked") {
            const failure = page.waitForEvent("requestfailed", (req) => req.url().endsWith(".wasm"));
            held.resolve();
            await failure;
          }
        }
        assert.equal(await field.inputValue(), draft);
        await page.locator(".table-grid-meta input").first().fill("New event");
        const label = page.getByLabel("Die value for row 1", { exact: true });
        await label.fill("broken");
        const apply = page.getByRole("button", { name: "Apply to the set" });
        await apply.click();
        await page.getByText(/no longer parses as the same set/).waitFor();
        assert.equal(await field.inputValue(), draft);
        await label.fill("1-6");
        if (mobile) await apply.tap();
        else await apply.press("Enter");
        await page.getByText("New event", { exact: true }).first().waitFor();
        if (mode === "pending") held.resolve();
        const saved = page.waitForResponse(
          (r) => r.url().includes("/api/table-sets/") && r.request().method() === "PATCH"
        );
        await page.getByRole("button", { name: "Save", exact: true }).click();
        assert.ok((await saved).ok());
        const actual = (await tablesJson("/api/table-sets/" + id, { headers })).body.set.markdown;
        const expected = markdown
          .replace("### Event 0", "### New event")
          .replace("Result 0", draft.replace("|", "\\|"))
          .replace("next-table: event-0", "next-table: new-event");
        assert.equal(actual, expected);
        assert.equal(attempts, plain || mode === "small" ? 0 : 1);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ mode, count, mobile, attempts, readyMs: Math.round(ready) }));
        await page.close();
      }
    } finally {
      await browser.close();
      await reference?.close();
    }
  },
  { withTablesServer: true }
);
