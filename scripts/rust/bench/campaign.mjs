// Linux live-campaign stress. Generate valid image fixtures with near-
// incompressible contents. Keep the file count fixed and generate distinct
// images so a mix-up between equally sized uploads fails the restore check.
import {
  withSeed,
  withHost,
  measure,
  measureNodeExport,
  binary,
  reference,
  quick,
  report,
  MiB,
  round
} from "./common.mjs";
import { activeTable } from "./live.mjs";
import { DatabaseSync } from "node:sqlite";
import { createWriteStream, createReadStream } from "node:fs";
import { request as post } from "node:http";
import { once } from "node:events";
import { mkdir, stat, writeFile, unlink, statfs } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";

const sizes = quick ? [16] : [128, 512];
const onlyRust = process.argv.includes("--rust-only");
const large = process.argv.includes("--large");
const compareLarge = process.argv.includes("--compare-large");
const rustFirst = process.argv.includes("--rust-first");
if (rustFirst) assert(compareLarge, "Use --rust-first for the large paired run only");
const writer = process.argv.includes("--node-writer");
if (writer) {
  assert(!onlyRust && !large, "Use --node-writer separately for the standard archive sizes");
  assert.equal(reference, process.cwd(), "Use the integrated Node build as both hosts for --node-writer");
}
if (compareLarge) {
  assert(large && !quick && !onlyRust, "Use --large --compare-large together");
  // The reference server holds multiple whole archives in memory. Avoid
  // running this in the default suite or on memory-constrained machines.
  assert(process.availableMemory() >= 11 * 1024 * MiB, "Need at least 11 GiB of available memory");
}
if (large) {
  assert(!quick && (onlyRust || compareLarge), "Use --large with --rust-only or --compare-large");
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
    const expected = new Map();
    let total = 0;
    const add = db.prepare(
      "INSERT INTO media(room_id,uploaded_by,kind,category,filename,display_name,stored_name,mime_type,size) VALUES(?,?,'scene','map',?,?,?,'image/png',?)"
    );
    for (let i = 0; i < count; i++) {
      const target = file(seed.dataDir, i);
      await unlink(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      // Advance one deterministic stream across the whole set. All fixture
      // work, including compression and hashing, is outside the timers.
      for (let pos = 0; pos < raw.length; pos += 4) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        raw.writeUInt32LE(state >>> 0, pos);
      }
      const bytes = await sharp(raw, { raw: { width, height, channels: 3 } })
        .png({ compressionLevel: 0 })
        .toBuffer();
      await writeFile(target, bytes, { flag: "wx" });
      total += bytes.length;
      expected.set("Map " + i, {
        filename: "map-" + i + ".png",
        digest: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.length
      });
      add.run(
        roomId(seed.room),
        seed.gm.account.id,
        path.basename(target),
        "Map " + i,
        path.basename(target),
        bytes.length
      );
    }
    assert.equal(new Set([...expected.values()].map((file) => file.digest)).size, count);
    return { files: count, bytes: total, expected };
  } finally {
    db.close();
  }
}
async function check(ctx, target, expected) {
  const db = database(ctx.dataDir);
  try {
    const rows = db
      .prepare("SELECT stored_name AS name,display_name AS label,filename,size,category FROM media WHERE room_id=?")
      .all(roomId(target));
    assert.equal(rows.length, count);
    assert.equal(new Set(rows.map((r) => r.name)).size, count);
    const remaining = new Map(expected);
    for (const { name, label, filename, size, category } of rows) {
      const source = remaining.get(label);
      assert(source, "Missing or repeated map label");
      remaining.delete(label);
      assert.equal(category, "map");
      assert.equal(filename, source.filename);
      assert.equal(size, source.size);
      assert.equal(name, path.basename(name));
      const hash = createHash("sha256");
      for await (const block of createReadStream(path.join(ctx.dataDir, "uploads", name))) hash.update(block);
      assert.equal(hash.digest("hex"), source.digest);
    }
    assert.equal(remaining.size, 0);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    db.close();
  }
}
// Sending a file-backed Blob through FormData can retain the whole upload
// in the benchmark process. Respect socket backpressure for both hosts.
async function stage(ctx, route, output) {
  const boundary = "DevilsBenchmarkUpload57";
  const start = Buffer.from(
    "--" +
      boundary +
      "\r\n" +
      'Content-Disposition: form-data; name="campaign"; filename="local.devilcampaign.zip"\r\n' +
      "Content-Type: application/zip\r\n\r\n"
  );
  const end = Buffer.from("\r\n--" + boundary + "--\r\n");
  const { size } = await stat(output);
  const request = post(ctx.base + route, {
    method: "POST",
    headers: {
      cookie: ctx.gm.cookie,
      "content-type": "multipart/form-data; boundary=" + boundary,
      "content-length": start.length + size + end.length
    },
    signal: AbortSignal.timeout(240000)
  });
  const response = once(request, "response").then(async ([res]) => {
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    assert.equal(res.statusCode, 201, "stage failed");
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  });
  async function* payload() {
    yield start;
    yield* createReadStream(output);
    yield end;
  }
  const [body] = await Promise.all([response, pipeline(payload(), request)]);
  return body;
}

async function load(ctx, target, fixture) {
  const run = { mode: ctx.mode };
  const output = path.join(ctx.dataDir, "download.zip");
  const stopLive = live ? await activeTable(ctx) : undefined;
  try {
    if (live) await delay(1000);
    const stopClient = measure(process.pid);
    const stopExport = writer ? measureNodeExport(ctx.pid) : measure(ctx.pid);
    const t = performance.now();
    const response = await fetch(ctx.base + ctx.room + "/campaign/export", {
      headers: ctx.gm.headers,
      signal: AbortSignal.timeout(240000)
    });
    const headersMs = round(performance.now() - t);
    assert.equal(response.status, 200, "export failed");
    await pipeline(response.body, createWriteStream(output, { flags: "wx" }));
    run.export = { ...stopExport(), headersMs, bytes: (await stat(output)).size };
    if (writer)
      assert.equal(run.export.writers, ctx.mode === "writer" ? 1 : 0, "Unexpected native export worker count");
    const root = target + "/campaign/";
    const stopStage = measure(ctx.pid);
    const { token } = await stage(ctx, root + "stage", output);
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
    run.client = stopClient();
    if (ctx.mode === "rust") run.maxWaitingTasks = ctx.server.maxWaitingTasks();
    if (live) await delay(1000);
  } finally {
    if (stopLive) run.live = await stopLive();
  }
  execFileSync("unzip", ["-tq", output], { stdio: "ignore" });
  await check(ctx, target, fixture.expected);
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
      assert(space.bavail * space.bsize > (size * 6 + 1024) * MiB, "Not enough space for this comparison");
      const media = await fixture(seed, size);
      const sample = { requestedMiB: size, files: media.files, bytes: media.bytes, runs: [] };
      const candidate = writer ? "writer" : "rust";
      const order = onlyRust ? ["rust"] : quick || large ? ["node", candidate] : ["node", candidate, candidate, "node"];
      if (rustFirst) order.reverse();
      for (const mode of order) {
        console.error(size, "MiB", mode, live ? "active" : "idle");
        const env = { DEVILS_TOYS_UPLOAD_LIMIT_MB: "6144" };
        if (mode === "writer") env.DEVILS_TOYS_ARCHIVE_BIN = binary;
        const result = await withHost(
          seed,
          mode === "writer" ? "node" : mode,
          (ctx) => load({ ...ctx, mode }, target, media),
          { env }
        );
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
