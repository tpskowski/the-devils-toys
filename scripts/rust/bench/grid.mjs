// Exercise the real Apply action in the shipped editor, including React's
// second parse and list update. Measure inside the browser so Playwright's
// transport and polling interval are outside the timing window.
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { api, quick, report, round, stats, withHost, withSeed } from "./common.mjs";

const order = quick ? ["node", "rust"] : ["node", "rust", "rust", "node"];
const warmups = quick ? 1 : 5;
const samples = quick ? 3 : 40;
const results = {};
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH });

function documentText(count) {
  return Array.from({ length: count }, (_, i) => {
    const rows = Array.from({ length: 6 }, (_, j) => {
      const link = i > 0 && j === 3 ? " <!-- next-table: event-" + (i - 1) + " -->" : "";
      return "| " + (j + 1) + " | Result " + j + " — " + i + link + " |";
    });
    return "### Event " + i + "\n\nNotes should survive.\n\n| d6 | Result |\n| --- | --- |\n" + rows.join("\n") + "\n";
  }).join("\n");
}

async function edit(ctx, count) {
  const name = "Grid " + count;
  const markdown = documentText(count);
  const { set } = await api(ctx, "/api/table-sets", { name, markdown, tags: [] });
  const route = "/api/table-sets/" + set.id.split(":")[1];
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: "reduce" });
  const expectedModule = ctx.mode === "rust" && count >= 64;
  try {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const [key, value] = ctx.gm.cookie.split("=");
    await page.context().addCookies([{ name: key, value, url: ctx.base }]);
    let modules = 0;
    page.on("request", (r) => {
      if (r.url().endsWith(".wasm")) modules++;
    });
    await page.addInitScript(() => {
      const original = WebAssembly.instantiateStreaming.bind(WebAssembly);
      WebAssembly.instantiateStreaming = async (...args) => {
        const result = await original(...args);
        if (result.instance.exports.applyTableEdit) window.compiledEditor = true;
        return result;
      };
    });
    await page.goto(ctx.base);
    await page
      .locator(".sets-open")
      .filter({ has: page.getByText(name, { exact: true }) })
      .click();
    const open = page.locator(".set-editor-list li button").first();
    await open.waitFor();
    assert.equal(await page.locator(".set-editor-list li").count(), count);
    assert.equal(modules, 0);
    const times = [];
    for (let i = 1; i <= warmups + samples; i++) {
      await open.press("Enter");
      if (expectedModule && i === 1) await page.waitForFunction(() => window.compiledEditor);
      const title = "Revised " + i;
      await page.locator(".table-grid-meta input").first().fill(title);
      await page.getByLabel("Row 1, Result", { exact: true }).fill("Storm | " + i);
      const apply = page.getByRole("button", { name: "Apply to the set" });
      await apply.evaluate((button, nextTitle) => {
        window.applied = new Promise((resolve, reject) => {
          button.addEventListener(
            "click",
            () => {
              const start = performance.now();
              const list = document.querySelector(".set-editor-list");
              const changes = new MutationObserver(() => {
                if (list.querySelector("li strong")?.textContent !== nextTitle) return;
                const dom = performance.now() - start;
                changes.disconnect();
                // Allow a rendering opportunity between animation callbacks.
                // This is a proxy for display time, not a hardware paint event.
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => {
                    clearTimeout(timeout);
                    resolve({ dom, frames: performance.now() - start });
                  })
                );
              });
              const timeout = setTimeout(() => {
                changes.disconnect();
                reject(new Error("Apply did not update the visible table name"));
              }, 15000);
              changes.observe(list, { subtree: true, characterData: true, childList: true });
            },
            { capture: true, once: true }
          );
        });
      }, title);
      await apply.press("Enter");
      const timing = await page.evaluate(() => window.applied);
      if (i > warmups) times.push({ dom: round(timing.dom), frames: round(timing.frames) });
    }
    const saved = page.waitForResponse((r) => r.url().endsWith(route) && r.request().method() === "PATCH");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    assert((await saved).ok());
    const last = warmups + samples;
    const expected = markdown
      .replace("### Event 0", "### Revised " + last)
      .replace("Result 0 — 0", "Storm \\| " + last)
      .replace("next-table: event-0", "next-table: revised-" + last);
    assert.equal((await api(ctx, route)).set.markdown, expected);
    assert.deepEqual(errors, []);
    assert.equal(modules, expectedModule ? 1 : 0);
    const group = (results[count] ??= { tables: count, rows: count * 6, bytes: Buffer.byteLength(markdown) });
    const series = (group[ctx.mode] ??= { modules, runs: [] });
    series.runs.push(times);
    series.domMs = stats(series.runs.flat().map((t) => t.dom));
    series.framesMs = stats(series.runs.flat().map((t) => t.frames));
    console.error(ctx.mode, count, "tables, median DOM update", series.domMs.p50, "ms");
  } finally {
    await page.close();
  }
}

try {
  await withSeed("Editor grid", async (seed) => {
    for (const [i, mode] of order.entries()) {
      await withHost(
        seed,
        mode,
        async (ctx) => {
          for (const count of i % 2 ? [280, 80, 8] : [8, 80, 280]) await edit(ctx, count);
        },
        { tables: true }
      );
    }
  });
  await report("Editor grid", { browser: browser.version(), samples, warmups, order, results });
} finally {
  await browser.close();
}
