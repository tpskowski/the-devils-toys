import { chromium } from "@playwright/test";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
// Validate the offline file at desktop and mobile widths, without a server.
const captures = [
  ["nodeFirst", "server"],
  ["rustFirst", "server-rust-first"]
].map(([id, name]) => [id, JSON.parse(readFileSync("docs/benchmarks/" + name + "-linux-x64.json", "utf8"))]);
const screenshots = process.argv.includes("--screenshots");
const file = process.argv.find((arg) => arg.startsWith("--file="))?.slice(7);
const report = readFileSync(resolve(file ?? "target/package/rust-port-report.html"), "utf8");
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROME_PATH });
try {
  for (const w of [1440, 1024, 768, 390, 320]) {
    const page = await browser.newPage({ viewport: { width: w, height: 930 }, offline: true });
    const errors = [],
      requests = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 160));
    });
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) requests.push(new URL(r.url()).origin);
    });
    // Load the same self-contained HTML even in managed browsers that
    // disallow file URL navigation. No local server or network is needed.
    await page.setContent(report);
    assert.equal(await page.locator("script").count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    const info = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      images: [...document.images].map((i) => i.naturalWidth),
      broken: [...document.links]
        .filter((a) => a.getAttribute("href").startsWith("#") && !document.getElementById(a.hash.slice(1)))
        .map((a) => a.hash),
      ids: document.querySelectorAll("[id]").length,
      unique: new Set([...document.querySelectorAll("[id]")].map((e) => e.id)).size
    }));
    assert.equal(info.width, w);
    assert.deepEqual(info.images, [1060]);
    assert.deepEqual(info.broken, []);
    assert.equal(info.ids, info.unique);
    if (screenshots) await page.screenshot({ path: "target/report-" + w + ".png" });
    const contents = page.locator(".mobile-contents");
    assert.equal(await contents.isVisible(), w <= 940);
    if (w <= 940) {
      const summary = contents.locator("summary");
      await summary.click();
      const item = contents.getByRole("link", { name: "Differences and limits", exact: true });
      assert(await item.isVisible());
      await item.click();
      assert.equal(await page.evaluate(() => document.querySelector(":target")?.textContent), "Differences and limits");
      await summary.click();
      assert(!(await item.isVisible()));
    }
    await page.locator(".jump a").first().click();
    assert.equal(await page.evaluate(() => document.querySelector(":target")?.id), "latency");
    for (const [order, data] of captures) {
      await page.locator("#" + order).check();
      for (const id of ["p95", "p50", "p99"]) {
        await page.locator("#" + id).check();
        const visible = page.locator(".metric:visible");
        assert.equal(await page.locator(".comparison." + order + " .metric." + id + ":visible").count(), 1);
        assert.equal(await visible.count(), 1);
        const rows = await visible
          .locator("tbody tr")
          .evaluateAll((rows) => rows.map((r) => Array.from(r.cells, (c) => c.textContent)));
        assert.equal(rows.length, Object.keys(data.operations).length);
        for (const [ix, op] of Object.values(data.operations).entries()) {
          assert.equal(rows[ix][1], op.node.ms[id].toFixed(3));
          assert.equal(rows[ix][2], op.rust.ms[id].toFixed(3));
          const delta = (op.rust.ms[id] / op.node.ms[id] - 1) * 100;
          assert.equal(rows[ix][4], (delta > 0 ? "+" : "") + delta.toFixed(1) + "%");
        }
        if (screenshots && order === "nodeFirst" && id === "p95")
          await page.screenshot({ path: "target/metrics-" + w + ".png" });
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log(
      "Local HTML",
      w,
      "px,",
      info.ids,
      "unique anchors, both run orders, all percentiles and embedded chart passed."
    );
    await page.close();
  }
} finally {
  await browser.close();
}
