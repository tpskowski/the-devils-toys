// Real, private HTTP upload + cold and cached WebP reads. Only deterministic
// synthetic test cards ever leave the fixture generator.
import { withSeed, withHost, measure, stats, quick, report, round } from "./common.mjs";
import sharp from "sharp";
import assert from "node:assert/strict";

function chart(width, height, kind) {
  const pixels = Buffer.alloc(width * height * 3);
  let n = 471;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
      const noise = (n >>> 24) / 256;
      const isEdge = kind === "left" || kind === "bottom";
      const focus =
        (kind === "left" && Math.hypot(x - 136, y - height * 0.47) < 92) ||
        (kind === "bottom" && Math.hypot(x - width * 0.55, y - height + 138) < 86);
      const spot = focus ? (((x >> 4) ^ (y >> 4)) & 1 ? 0xea2018 : 0xff6418) : 0x30465a;
      const level = 116 + 42 * Math.sin(x / 39 + y / 21) + 28 * Math.sin(x / 18) - 19 * Math.cos(y / 7) + noise * 48;
      const offset = (y * width + x) * 3;
      if (isEdge) {
        pixels[offset] = spot >> 16;
        pixels[offset + 1] = spot >> 8;
        pixels[offset + 2] = spot;
      } else {
        pixels[offset] = Math.min(255, level + (x / width) * 30);
        pixels[offset + 1] = Math.min(255, level + (y / height) * 10);
        pixels[offset + 2] = Math.min(255, level * (0.5 + noise * 0.8));
        if (kind === "map" && (x % 57 < 3 || y % 57 < 3)) pixels.fill(15, offset, offset + 3);
      }
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } });
}

const corpus = [
  ["map", "png", 1280, 800],
  ["terrain", "jpeg", 1600, 1000],
  ["square", "webp", 840, 840],
  ["small", "png", 73, 46],
  ["left", "jpeg", 1750, 560],
  ["bottom", "png", 580, 1430],
  ["rotated", "jpeg", 900, 1440, 6],
  ["tall", "webp", 320, 2000]
];
const paths = [];
const results = {};
const reps = quick ? 1 : 5;
const order = quick ? ["node", "rust"] : ["node", "rust", "rust", "node"];
const timings = {};
async function read(ctx, url) {
  const response = await fetch(ctx.base + url, { headers: ctx.gm.headers, signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/webp");
  return Buffer.from(await response.arrayBuffer());
}
const firstFrame = new Map();
async function trial(ctx) {
  const t = (timings[ctx.mode] ??= { coldMs: [], warmMs: [], coldCpuMs: 0 });
  for (const { name, url } of paths) {
    const stop = measure(ctx.pid);
    const buffer = await read(ctx, url);
    const { wallMs, cpuMs } = stop();
    t.coldMs.push(wallMs);
    t.coldCpuMs += cpuMs;
    const cacheStart = performance.now();
    const cached = await read(ctx, url);
    t.warmMs.push(performance.now() - cacheStart);
    assert(buffer.equals(cached));
    const meta = await sharp(buffer).metadata();
    assert.equal(meta.format, "webp");
    assert.equal(meta.orientation, undefined);
    const entry = (results[name] ??= {});
    const k = ctx.mode;
    (entry[k + "ColdMs"] ??= []).push(wallMs);
    const data = await sharp(buffer).removeAlpha().raw().toBuffer();
    const detail = { width: meta.width, height: meta.height, bytes: buffer.length };
    if (name === "left" || name === "bottom") {
      let red = 0;
      for (let i = 0; i < data.length; i += 3) if (data[i] > 160 && data[i + 1] < 140 && data[i + 2] < 85) red++;
      assert(red > 1000, "The crop lost a visible edge detail");
      detail.targetPixels = red;
    }
    if (entry[k]) assert.deepEqual(entry[k], detail);
    entry[k] = detail;
    if (k === "node") firstFrame.set(name, data);
    else {
      assert.deepEqual([meta.width, meta.height], [entry.node.width, entry.node.height]);
      const other = firstFrame.get(name);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - other[i]);
      entry.meanAbsChannelDifference = round(sum / data.length);
    }
  }
}
await withSeed(
  "Thumbnail compatibility",
  async (seed) => {
    for (const mode of order) await withHost(seed, mode, trial);
  },
  {
    prepare: async ({ h, gm, room }) => {
      for (const [name, format, width, height, orientation] of corpus) {
        let generator = chart(width, height, name);
        if (orientation) generator = generator.withMetadata({ orientation });
        const data = await generator.toFormat(format).toBuffer();
        for (let i = 0; i < reps; i++) {
          const file = new File([data], name + "-" + i + "." + format, { type: "image/" + format });
          const {
            body: { media }
          } = await h.upload(room + "/media", gm.cookie, { kind: "map", file });
          paths.push({ name, url: media.thumbnailUrl });
        }
      }
    }
  }
);
for (const [mode, t] of Object.entries(timings)) {
  t.coldCpuMsPerImage = round(t.coldCpuMs / t.coldMs.length);
  t.coldMs = stats(t.coldMs);
  t.warmMs = stats(t.warmMs);
  t.bytesPerSet = Object.values(results).reduce((sum, image) => sum + image[mode].bytes, 0);
}
for (const entry of Object.values(results)) {
  for (const k of ["nodeColdMs", "rustColdMs"]) entry[k] = stats(entry[k]);
}
await report("Thumbnail benchmark", { timings, results });
