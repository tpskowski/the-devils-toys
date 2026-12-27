// Cross-install the same package on both hosts. Re-encoded raster bytes may
// differ across encoders. Compare dimensions, MIME, CSS and fingerprints and
// verify that each asset's own content hash names its exact transmitted bytes.
import { runSmoke } from "../harness.mjs";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { zipSync, unzipSync, strToU8 } from "fflate";
import sharp from "sharp";
import assert from "node:assert/strict";

const executable = path.resolve(process.argv[2]);
const folder = await mkdtemp(path.join(os.tmpdir(), "theme-compat-"));
const fixture = path.resolve("fixtures/visual-theme");
const pack = path.join(folder, "sample.devilstheme.zip"),
  nodePack = path.join(folder, "reference.devilstheme.zip");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const cli = (...args) => execFileSync(executable, ["themes", ...args], { stdio: "pipe" });
const reference = (...args) =>
  execFileSync(process.execPath, ["--import", "tsx", "server/src/theme-cli.ts", ...args], { stdio: "pipe" });
const rewrite = (theme) =>
  JSON.parse(JSON.stringify(theme).replace(/\/api\/theme-assets\/[a-f0-9]{64}/g, "/api/theme-assets/[hash]"));
async function exercise(native, archive, other, invalid) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = process.env.DEVILS_TEST_TABLES_BIN = executable;
  else {
    delete process.env.DEVILS_TEST_GAME_BIN;
    delete process.env.DEVILS_TEST_TABLES_BIN;
  }
  let answer;
  await runSmoke(
    (native ? "Rust" : "Node") + " theme workflow",
    async ({ json, bytes, tablesJson, tablesBytes, setup, login, dataDir }) => {
      const password = "example-test-password";
      const owner = await setup("Owner", password);
      const change = async (path, body, status = 200, user = owner, method = "POST") =>
        (await json(path, { method, headers: user.headers, body: JSON.stringify(body) }, status)).body;
      const base = "/api/management/themes";
      for (const [username, role] of [
        ["Second", "admin"],
        ["Other", "player"]
      ])
        await change("/api/accounts", { username, password, role }, 201);
      const alt = await login("Second", password),
        player = await login("Other", password);
      const preview = async (data, code = 200, user = owner) => {
        const body = new FormData();
        body.append("bundle", new Blob([data]), "demo.devilstheme.zip");
        return (await json(base + "/preview", { method: "POST", headers: { cookie: user.cookie }, body }, code)).body;
      };
      await preview(archive, 403, player);
      for (const [key, data] of Object.entries(invalid)) {
        try {
          await preview(data, 400);
        } catch (error) {
          throw new Error("Package rejection failed for " + key, { cause: error });
        }
      }
      const second = (await preview(other)).themes[0];
      assert.equal(second.design.hash, hash(other));
      const item = (await preview(archive)).themes[0];
      answer = rewrite(item);
      const bundle = hash(archive),
        url = item.dice.texture;
      assert.equal(item.design.hash, bundle);
      assert.match(url, /^\/api\/theme-assets\/[a-f0-9]{64}$/);
      assert.match(item.design.notices.join(""), /Open Font License/);
      const asset = await bytes(url, { headers: owner.headers });
      assert.equal(asset.response.headers.get("cache-control"), "no-store");
      assert.equal(url, "/api/theme-assets/" + hash(asset.bytes));
      await bytes(url, { headers: alt.headers }, 404);
      await bytes(url, { headers: player.headers }, 404);
      await tablesBytes(url, { headers: owner.headers }, 404);
      await change(base, { bundle }, 400, alt);
      assert.deepEqual((await change(base, { bundle })).theme, item);
      await change(base, { bundle }, 400);
      const palette = {
        id: item.id,
        name: "Just dice",
        dice: { body: "#ab7cec", ink: "#345678", accent: "#cdef00", finish: "gloss" }
      };
      await change(base, palette, 409);
      const skin = base + "/" + item.id;
      await change(skin, { expected: "0".repeat(64), theme: palette }, 409, owner, "PUT");
      const design = "/api/themes/" + item.id + "/design/" + bundle + "/1";
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        const assets = db.prepare("SELECT hash,mime FROM theme_assets WHERE theme_id=?").all(item.id);
        assert.equal(assets.length, 3);
        for (const { hash: key, mime } of assets) {
          const name = "/api/theme-assets/" + key;
          const { bytes: body, response } = await tablesBytes(name, { headers: player.headers });
          assert.equal(hash(body), key);
          assert.equal(response.headers.get("content-type"), mime);
          assert.equal(response.headers.get("x-content-type-options"), "nosniff");
          assert.equal(response.headers.get("cache-control"), "private, max-age=31536000, immutable");
          if (mime === "font/woff2") assert.deepEqual(body, Buffer.from(unzipSync(archive)["readout.woff2"]));
          else {
            const meta = await sharp(body).metadata();
            assert.ok(meta.width > 0 && meta.height > 0 && meta.width <= 4096 && meta.height <= 4096);
          }
        }
        for (const read of [tablesJson, json]) {
          db.prepare("UPDATE theme_designs SET compiler=0 WHERE theme_id=?").run(item.id);
          assert.deepEqual((await read(design, { headers: player.headers })).body, item.design);
          assert.equal(db.prepare("SELECT compiler FROM theme_designs WHERE theme_id=?").get(item.id).compiler, 1);
        }
        const { room } = await change("/api/rooms", { name: "Themed room", system: "toybox", theme: item.id }, 201);
        await change(skin, { expected: bundle }, 409, owner, "DELETE");
        assert.equal((await bytes(url, { headers: player.headers })).response.status, 200);
        await change("/api/rooms/" + room.id, { theme: "used" }, 204, owner, "PATCH");
        await change(skin, { expected: bundle, theme: palette }, 200, owner, "PUT");
        await bytes(url, { headers: player.headers }, 404);
        await change(skin, { expected: palette }, 204, owner, "DELETE");
        await bytes(design, { headers: player.headers }, 404);
        assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      } finally {
        db.close();
      }
    },
    { withTablesServer: true }
  );
  return answer;
}
try {
  cli("schema", "--check");
  cli("bundle", fixture, "--out", pack);
  const archive = await readFile(pack);
  cli("bundle", fixture, "--out", pack);
  assert.deepEqual(await readFile(pack), archive);
  reference("validate", pack);
  reference("bundle", fixture, nodePack);
  cli("validate", nodePack);
  const html = path.join(folder, "sample.html");
  cli("preview", nodePack, "--out", html, "--variant", "orchid");
  const sample = await readFile(html, "utf8");
  assert.match(sample, /default-src 'none'/);
  assert.match(sample, /data:image\/png;base64,/);
  assert.match(sample, /data:font\/woff2;base64,/);
  assert.doesNotMatch(sample, /\/api\/theme-assets\//);
  const f = unzipSync(archive);
  const modify = (entries) => Buffer.from(zipSync({ ...f, ...entries }));
  const link = modify({});
  link.writeUInt32LE(0xa1ff0000, link.readUInt32LE(link.length - 6) + 38);
  const manifest = JSON.parse(f["theme.json"] ? Buffer.from(f["theme.json"]).toString() : "{}");
  const frames = Buffer.alloc(96);
  frames.fill(225, 48);
  const webp = await sharp(frames, { raw: { width: 4, height: 8, channels: 3, pageHeight: 4 } })
    .webp()
    .toBuffer();
  assert.equal((await sharp(webp).metadata()).pages, 2);
  const animated = { ...f, "tile.webp": webp };
  delete animated["tile.png"];
  for (const path of ["theme.json", "theme.css"])
    animated[path] = strToU8(Buffer.from(f[path]).toString().replaceAll("tile.png", "tile.webp"));
  // Check that the same package is valid when its texture has only one frame.
  const stillFile = path.join(folder, "still.devilstheme.zip");
  await writeFile(stillFile, zipSync({ ...animated, "tile.webp": await sharp(webp).webp().toBuffer() }));
  cli("validate", stillFile);
  reference("validate", stillFile);
  const bad = {
    animated: Buffer.from(zipSync(animated)),
    link,
    traversal: modify({ "../bad": strToU8("bad") }),
    extra: modify({ "unexpected.js": Buffer.alloc(10) }),
    svg: modify({ "tile.png": strToU8("<svg/>") }),
    badFont: modify({ "readout.woff2": Buffer.alloc(64) }),
    oversized: modify({ "tile.png": Buffer.alloc((4 << 20) + 1) }),
    unsupported: modify({ "theme.json": strToU8(JSON.stringify({ ...manifest, minApi: 20 })) }),
    css: modify({ "theme.css": strToU8("body{color:red}") }),
    script: modify({ "theme.json": strToU8(JSON.stringify({ ...manifest, script: "bad" })) })
  };
  for (const [name, value] of Object.entries(bad)) {
    const filename = path.join(folder, "test-" + name + ".devilstheme.zip");
    await writeFile(filename, value);
    assert.throws(() => cli("validate", filename), name);
  }
  const other = await readFile(nodePack);
  const expected = await exercise(false, archive, other, bad);
  const actual = await exercise(true, archive, other, bad);
  assert.deepEqual(actual, expected);
  console.log(
    "Theme round trip, preview isolation, compiler repair and",
    Object.keys(bad).length,
    "negative cases passed."
  );
} finally {
  await rm(folder, { force: true, recursive: true });
}
