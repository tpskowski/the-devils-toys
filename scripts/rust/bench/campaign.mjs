// Linux live-campaign stress. Generate valid image fixtures with near-
// incompressible contents. Reuse a fixed number of equal-sized files and
// check every resulting upload against its source. Never sample live data.
import { withSeed, withHost, measure, api, quick, report, MiB, round } from "./common.mjs";
import { activeTable } from "./live.mjs";
import { DatabaseSync } from "node:sqlite";
import { openAsBlob, createWriteStream, createReadStream } from "node:fs";
import { mkdir, stat, writeFile, link, unlink, statfs } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";

const sizes = quick ? [16] : [128, 512];
const onlyRust = process.argv.includes("--rust-only");
if (process.argv.includes("--large")) {
  assert(onlyRust, "Use --rust-only for 2 GiB. The Node export holds several full copies.");
  sizes.splice(0, sizes.length, 2016);
}
const live = !process.argv.includes("--idle");
const count = quick ? 4 : 64;
const database = (dir) => new DatabaseSync(path.join(dir, "devils-toys.sqlite"));
const roomId = (room) => Number(room.split("/").at(-1));
const file = (dir, i) => path.join(dir, "uploads", "bench-" + i + ".png");
async function fixture(seed, mb) {
  const db = database(seed.dataDir);
  try {
    db.exec("DELETE FROM media WHERE filename LIKE 'bench-%.png'");
    await mkdir(path.join(seed.dataDir, "uploads"), { recursive: true });
    const width = 2048;
    const height = Math.floor(((mb * MiB) / count - 8192) / (width * 3));
    const raw = Buffer.alloc(width * height * 3);
    let state = 1234567;
    for (let i = 0; i < raw.length; i += 4) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      raw.writeUInt32LE(state >>> 0, i);
    }
    const bytes = await sharp(raw, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 0 })
      .toBuffer();
    const add = db.prepare(
      "INSERT INTO media(room_id,uploaded_by,kind,category,filename,display_name,stored_name,mime_type,size) VALUES(?,?,'scene','map',?,?,?,'image/png',?)"
    );
    for (let i = 0; i < count; i++) {
      const target = file(seed.dataDir, i);
      await unlink(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (i === 0) await writeFile(target, bytes, { flag: "wx" });
      else await link(file(seed.dataDir, 0), target);
      add.run(
        roomId(seed.room),
        seed.gm.account.id,
        path.basename(target),
        "Map " + i,
        path.basename(target),
        bytes.length
      );
    }
    return {
      files: count,
      width,
      height,
      bytes: count * bytes.length,
      digest: createHash("sha256").update(bytes).digest("hex")
    };
  } finally {
    db.close();
  }
}
async function check(ctx, target, digest) {
  const db = database(ctx.dataDir);
  try {
    const rows = db.prepare("SELECT stored_name AS name FROM media WHERE room_id=?").all(roomId(target));
    assert.equal(rows.length, count);
    for (const { name } of rows) {
      assert.equal(name, path.basename(name));
      const hash = createHash("sha256");
      for await (const block of createReadStream(path.join(ctx.dataDir, "uploads", name))) hash.update(block);
      assert.equal(hash.digest("hex"), digest);
    }
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    db.close();
  }
}
async function load(ctx, target, fixture) {
  const run = { mode: ctx.mode };
  const output = path.join(ctx.dataDir, "download.zip");
  const stopLive = live ? await activeTable(ctx) : undefined;
  try {
    if (live) await delay(1000);
    const stopExport = measure(ctx.pid);
    const t = performance.now();
    const response = await fetch(ctx.base + ctx.room + "/campaign/export", {
      headers: ctx.gm.headers,
      signal: AbortSignal.timeout(240000)
    });
    const headersMs = round(performance.now() - t);
    assert.equal(response.status, 200, "export failed");
    await pipeline(response.body, createWriteStream(output, { flags: "wx" }));
    run.export = { ...stopExport(), headersMs, bytes: (await stat(output)).size };
    const form = new FormData();
    form.set("campaign", await openAsBlob(output, { type: "application/zip" }), "local.devilcampaign.zip");
    const root = target + "/campaign/";
    const stopStage = measure(ctx.pid);
    const staged = await fetch(ctx.base + root + "stage", {
      method: "POST",
      headers: { cookie: ctx.gm.cookie },
      body: form,
      signal: AbortSignal.timeout(240000)
    });
    assert.equal(staged.status, 201, "stage failed");
    const { token } = await staged.json();
    run.stage = stopStage();
    assert(typeof token === "string");
    const stopApply = measure(ctx.pid);
    const applied = await fetch(ctx.base + root + token + "/apply", {
      method: "POST",
      headers: ctx.gm.headers,
      body: "{}",
      signal: AbortSignal.timeout(240000)
    });
    assert.equal(applied.status, 200, "apply failed");
    await applied.json();
    run.apply = stopApply();
    if (live) await delay(1000);
  } finally {
    if (stopLive) run.live = await stopLive();
  }
  execFileSync("unzip", ["-tq", output], { stdio: "ignore" });
  await check(ctx, target, fixture.digest);
  run.verified = true;
  return run;
}
const results = [];
let target;
await withSeed(
  "campaign load",
  async (seed) => {
    for (const size of sizes) {
      const space = await statfs(seed.dataDir);
      assert(space.bavail * space.bsize > (size * 5 + 1024) * MiB, "Not enough space for this comparison");
      const media = await fixture(seed, size);
      const sample = { requestedMiB: size, files: media.files, bytes: media.bytes, runs: [] };
      for (const mode of onlyRust ? ["rust"] : quick ? ["node", "rust"] : ["node", "rust", "rust", "node"]) {
        console.error(size, "MiB", mode, live ? "active" : "idle");
        const result = await withHost(seed, mode, (ctx) => load(ctx, target, media), {
          env: { DEVILS_TOYS_UPLOAD_LIMIT_MB: "6144" }
        });
        sample.runs.push(result);
        console.error(JSON.stringify(result));
      }
      results.push(sample);
    }
  },
  {
    players: live ? 10 : 0,
    prepare: async ({ room, createRoom, h, gm }) => {
      target = await createRoom("toybox", "Restore room");
      await h.request(
        room,
        { method: "PATCH", headers: gm.headers, body: JSON.stringify({ dice3dEnabled: false }) },
        204
      );
    }
  }
);
await report("Campaign benchmark", { live, results });
