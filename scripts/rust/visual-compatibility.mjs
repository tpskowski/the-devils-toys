// Compare the shipping clients on fresh copies of one synthetic installation.
// Run with DEVILS_TEST_REFERENCE_ROOT set to a pristine built Node checkout.
// Print only hashes and counts. No screenshots of user data or live browsers.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { call, digest, trial } from "./host-cases.mjs";
import { withHosts } from "./restart.mjs";

assert(process.env.DEVILS_TEST_REFERENCE_ROOT, "Select the original Node build");
const initialTheme = process.argv[3] === "--initial-theme";
assert(process.argv.length === (initialTheme ? 4 : 3), "Provide the Rust executable and optionally --initial-theme");
const binary = path.resolve(process.argv[2]);
const reference = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: process.env.DEVILS_TEST_REFERENCE_ROOT,
  encoding: "utf8"
}).trim();
const profiles = {
  desktop: { viewport: { width: 1360, height: 860 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
};
const order = ["node", "rust", "rust", "node"];
const report = {
  reference,
  binarySha256: digest(await readFile(binary)),
  node: process.version,
  profiles,
  order,
  comparisons: {}
};
const source = await mkdtemp(path.join(tmpdir(), "devils-views-"));
const previous = new Map();
const setName = "Mountain weather";
let account, now;

// Require adjacent, identical frames on each host independently. Never pick
// a frame based on how close it looks to a screenshot of the other host.
async function settled(page, id) {
  const capture = () =>
    page.screenshot({
      animations: "disabled",
      caret: "hide",
      style: "*,*::before,*::after { animation:none!important; transition:none!important; }"
    });
  let frame = await capture();
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const next = await capture();
    if (next.equals(frame)) return next;
    frame = next;
  }
  throw new Error(id + " never reached a stable frame");
}

async function setup(game, editor) {
  account = await trial(game, editor);
  const headers = { cookie: account.cookie, "content-type": "application/json" };
  const save = async (base, url, body) =>
    (await call(base, url, { method: "POST", headers, body: JSON.stringify(body) }, 201)).json();
  await save(game, account.prefix + "/characters", { name: "Orchid", sheet: {} });
  const markdown = Array.from(
    { length: 80 },
    (_, i) => "### Weather " + (i + 1) + "\n\nNotes\n\n| d6 | Result |\n| --- | --- |\n| 1-6 | Rain " + i + " |\n"
  ).join("\n");
  await save(editor, "/api/table-sets", { name: setName, markdown, tags: [] });
  now = Date.now();
}

async function inspect(browser, game, editor, mode, profile) {
  const config = profiles[profile];
  const mobile = profile === "phone";
  const ctx = await browser.newContext({ ...config, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce" });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    await page.clock.setFixedTime(now);
    await page.addInitScript(() => {
      // The sign-in screen and lobby choose a random quote at render time.
      // Give every fresh page the same sequence, leaving both hosts alone.
      let draw = 12345;
      Math.random = () => {
        draw = (Math.imul(draw, 1664525) + 1013904223) >>> 0;
        return draw / 4294967296;
      };
      const instantiate = WebAssembly.instantiateStreaming.bind(WebAssembly);
      WebAssembly.instantiateStreaming = async (...args) => {
        const result = await instantiate(...args);
        if (result.instance.exports.applyTableEdit) window.compiledEditor = true;
        return result;
      };
    });
    const errors = [],
      wasm = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (new URL(r.url()).pathname.endsWith(".wasm")) wasm.push(r.status());
    });
    const check = async (view, ready) => {
      const id = profile + "/" + view;
      await ready.waitFor();
      await page.mouse.move(0, 0);
      await page.waitForLoadState("networkidle");
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => {})));
      });
      const png = await settled(page, id);
      const tree = (await page.locator("body").ariaSnapshot())
        .replaceAll(game, "http://game.test")
        .replaceAll(editor, "http://editor.test");
      assert(tree.length > 0);
      const ariaSha256 = digest(tree);
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const { width, height, channels } = info;
      assert.deepEqual({ width, height }, config.viewport);
      assert.equal(channels, 3);
      if (!previous.has(id)) {
        previous.set(id, data);
        console.error(id, "captured");
        report.comparisons[id] = {
          pixels: width * height,
          rgbSha256: digest(data),
          ariaSha256,
          changed: [],
          maxChannelDelta: [],
          accessible: []
        };
      } else {
        const baseline = previous.get(id);
        let different = 0,
          largest = 0;
        for (let i = 0; i < data.length; i += 3) {
          if (baseline[i] !== data[i] || baseline[i + 1] !== data[i + 1] || baseline[i + 2] !== data[i + 2]) {
            different++;
            for (let j = i; j < i + 3; j++) largest = Math.max(largest, Math.abs(baseline[j] - data[j]));
          }
        }
        report.comparisons[id].changed.push(different);
        report.comparisons[id].maxChannelDelta.push(largest);
        report.comparisons[id].accessible.push(ariaSha256 === report.comparisons[id].ariaSha256);
        console.error(id, mode, different, "pixels differ");
      }
    };
    const btn = (name) => page.getByRole("button", { name, exact: true });
    const tab = (name) => page.locator(".mobile-tabs").getByRole("button", { name, exact: true });
    await page.goto(game);
    await check("login", btn("Enter the table"));
    const [name, value] = account.cookie.split("=");
    await ctx.addCookies([{ name, value, url: game }]);
    await page.goto(game);
    const enter = page.getByRole("link", { name: "Open Trial Café, Game master" });
    await check("rooms", enter);
    await enter.click();
    // The navigation rail closes after five seconds. Wait for the actual UI
    // state so the area behind the sheet has the same contents on each host.
    await page.locator(".workspace.rail-collapsed").waitFor();
    if (mobile) await tab("Chat").click();
    await check("chat", page.getByRole("textbox", { name: "Chat message" }));
    await (mobile ? tab("Dice") : btn("Roll dice")).click();
    await check("dice", btn("Roll 1d20"));
    await page.keyboard.press("Escape");
    await (mobile ? tab("Sheet") : page.getByTitle("Manage characters")).click();
    const field = page.getByRole("textbox", { name: "Character name", exact: true });
    await check("sheet", field);
    assert.equal(await field.inputValue(), "Orchid");
    await page.goto(editor);
    const select = page.locator(".sets-open").filter({ hasText: setName });
    if (!initialTheme) {
      // Native select text can vary between two Chromium loads of the
      // same app. Compare after a user switches themes and switches back.
      await select.waitFor();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const theme = page.locator(".tables-theme select");
      const initial = await theme.inputValue();
      assert.equal(initial, "grim");
      for (const choice of ["paper", initial]) {
        await theme.selectOption(choice);
        await page.locator(".tables-app.theme-" + choice).waitFor();
        assert.equal(await theme.inputValue(), choice);
      }
      await theme.blur();
    }
    await check("sets", select);
    await select.click();
    const item = page.locator(".set-editor-list li button").first();
    await check("table-list", item);
    await item.press("Enter");
    const result = page.getByLabel("Row 1, Result", { exact: true });
    if (mode === "rust") await page.waitForFunction(() => window.compiledEditor === true);
    await result.fill("Rain | wind — café");
    await result.press("Tab");
    assert.equal(await result.inputValue(), "Rain | wind — café");

    await check("grid", result);
    assert.deepEqual(wasm, mode === "rust" ? [200] : []);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}
try {
  await withHosts(source, null, setup);
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROME_PATH,
    args: ["--disable-gpu-compositing", "--disable-gpu-rasterization", "--disable-partial-raster"]
  });
  try {
    report.chromium = browser.version();
    for (const role of order) {
      const dir = await mkdtemp(path.join(tmpdir(), "devils-check-views-"));
      try {
        await cp(source, dir, { recursive: true });
        await withHosts(dir, role === "node" ? null : binary, async (game, editor) => {
          for (const profile of Object.keys(profiles)) await inspect(browser, game, editor, role, profile);
        });
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  } finally {
    await browser.close();
  }
  assert.equal(previous.size, 16);
  console.log(JSON.stringify(report));
  for (const [id, row] of Object.entries(report.comparisons)) {
    assert.deepEqual(row.changed, [0, 0, 0], id + " pixels changed");
    assert.deepEqual(row.accessible, [true, true, true], id + " accessibility tree changed");
  }
} finally {
  await rm(source, { recursive: true, force: true, maxRetries: 3 });
}
