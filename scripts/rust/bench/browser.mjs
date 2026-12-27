// Cold browser contexts pointed at each production build. Capture the
// scripts requested before the first interaction, including dynamic imports.
// gzip sizes are estimates for a compressing proxy. Record actual bytes too.
import { chromium } from "@playwright/test";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import { report, round, stats, quick, withSeed, withHost } from "./common.mjs";

const profiles = {
  desktop: { viewport: { width: 1360, height: 860 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" }
};
const slow = { latency: 80, downloadThroughput: 1_000_000, uploadThroughput: 250_000, cpuRate: 3 };
const order = quick ? ["node", "rust"] : Array(3).fill(["node", "rust", "rust", "node"]).flat();
const results = {};
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH });
const browserVersion = browser.version();
async function load(ctx, profile) {
  const mobile = profile === "phone";
  const context = await browser.newContext(profiles[profile]);
  try {
    const [key, value] = ctx.gm.cookie.split("=");
    await context.addCookies([{ name: key, value, url: ctx.base }]);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    if (mobile) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.enable");
      const { cpuRate, ...net } = slow;
      await cdp.send("Network.emulateNetworkConditions", { offline: false, ...net });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
      await page.addInitScript(() => {
        const original = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          if (kind.includes("webgl")) return null;
          return original.call(this, kind, ...args);
        };
      });
    }
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const scripts = [];
    let capture = true;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (capture && url.origin === ctx.base && /\.(js|wasm)$/.test(url.pathname)) scripts.push(request);
    });
    await page.goto(ctx.base + "/?room=" + ctx.room.split("/").at(-1), { waitUntil: "commit" });
    const open = mobile
      ? page.locator(".mobile-tabs").getByRole("button", { name: "Dice", exact: true })
      : page.getByRole("button", { name: "Roll dice", exact: true });
    await open.waitFor();
    const visible = await page.evaluate(() => performance.now());
    capture = false;
    if (mobile) await open.tap();
    else await open.press("Enter");
    const roll = page.getByRole("button", { name: "Roll 1d20", exact: true });
    await roll.waitFor();
    const interactive = await page.evaluate(() => performance.now());
    const reply = page.waitForResponse((r) => r.url().endsWith("/rolls") && r.request().method() === "POST");
    if (mobile) await roll.tap();
    else await roll.press("Enter");
    const res = await reply;
    assert.equal(res.status(), 201);
    const data = await res.json();
    assert(data.roll);
    const now = await page.evaluate(() => ({
      time: performance.now(),
      fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime
    }));
    assert(now.fcp > 0);
    assert(scripts.length > 0);
    const bytes = { js: 0, wasm: 0, gzip: 0, transferredPayload: 0 };
    for (const request of scripts) {
      const response = await request.response();
      assert.equal(response.status(), 200);
      const body = await response.body();
      bytes[new URL(request.url()).pathname.endsWith(".js") ? "js" : "wasm"] += body.length;
      bytes.gzip += gzipSync(body, { level: 9 }).length;
      bytes.transferredPayload += (await request.sizes()).responseBodySize;
    }
    assert.deepEqual(errors, []);
    return {
      paintMs: round(now.fcp),
      buttonMs: round(visible),
      dialogMs: round(interactive),
      replyMs: round(now.time),
      bytes
    };
  } finally {
    await context.close();
  }
}
try {
  await withSeed(
    "Cold browser",
    async (seed) => {
      for (const [i, mode] of order.entries()) {
        await withHost(seed, mode, async (ctx) => {
          for (const profile of i % 2 ? ["phone", "desktop"] : ["desktop", "phone"]) {
            console.error("cold load", i + 1, mode, profile);
            const result = await load(ctx, profile);
            const group = (results[profile] ??= {});
            (group[mode] ??= { runs: [] }).runs.push(result);
          }
        });
      }
    },
    {
      prepare: async ({ h, gm, room }) => {
        await h.request(
          room,
          { method: "PATCH", headers: gm.headers, body: JSON.stringify({ dice3dEnabled: true }) },
          204
        );
      }
    }
  );
} finally {
  await browser.close();
}
for (const pair of Object.values(results)) {
  for (const series of Object.values(pair)) {
    for (const name of ["paintMs", "buttonMs", "dialogMs", "replyMs"])
      series[name] = stats(series.runs.map((r) => r[name]));
    for (const key of ["js", "wasm", "gzip", "transferredPayload"])
      series[key] = stats(series.runs.map((r) => r.bytes[key]));
  }
}
await report("Browser startup", { browserVersion, profiles, slow, order, results });
