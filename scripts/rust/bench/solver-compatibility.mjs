// Follow up the largest face and whole-die gaps in the original measurements.
// This compares outcomes. It deliberately records no timings. Select the same
// d7, d16 and two common controls for every run, including a negative result.
// node --import tsx scripts/rust/bench/solver-compatibility.mjs BIN CORPUS [--quick] [--prototype]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { Quaternion } from "cannon-es";
import { sampleDiceMotion } from "../../../client/src/dice-motion.ts";
import { simulateDice, settledDieFace } from "../../../shared/src/dice-physics.ts";

const { positionals, values } = parseArgs({
  options: { quick: { type: "boolean", default: false }, prototype: { type: "boolean", default: false } },
  allowPositionals: true
});
assert.equal(positionals.length, 2);
const [bin, source] = positionals;
const { quick, prototype } = values;
// --prototype requires the historical Rapier binary at 2c76ec3. It is
// intentionally unavailable in the new host.
const engine = prototype ? "rapier" : "native";
const hash = (data) => createHash("sha256").update(data).digest();
const bytes = readFileSync(source);
const corpus = JSON.parse(bytes);
assert.equal(corpus.length, 14 * 4096 + 5 * 24, "Use a full --corpus recording");
const used = new Set(corpus.map(({ args }) => args.seed));
const samples = quick ? 8 : 32768;
const result = {
  node: process.version,
  architecture: process.arch,
  quick,
  binarySha256: hash(readFileSync(bin)).toString("hex"),
  corpusSha256: hash(bytes).toString("hex"),
  samples,
  engine,
  referenceRounding: [],
  distributions: {},
  embedded: {}
};

async function withSolver(engine, f) {
  const host = spawn(bin, ["physics", engine], { stdio: ["pipe", "pipe", "inherit"] });
  const done = once(host, "close");
  const stream = createInterface({ input: host.stdout })[Symbol.asyncIterator]();
  try {
    await f(async (args) => {
      host.stdin.write(JSON.stringify(args) + "\n");
      const row = await stream.next();
      assert(!row.done);
      const { value, error } = JSON.parse(row.value);
      if (error) throw Error(engine + " seed " + args.seed + ": " + error);
      checkPose(args, value, engine);
      return value;
    });
  } finally {
    host.stdin.end();
    assert.equal((await done)[0], 0);
  }
}

function checkPose({ dice, seed }, { faces, replay }, mode) {
  assert.equal(faces.length, dice.length);
  const final = replay.frames.at(-1);
  assert.equal(final.length, dice.length * 7);
  for (const [i, die] of dice.entries()) {
    const start = 7 * i + 3;
    const q = new Quaternion(...final.slice(start, start + 4));
    const raw = settledDieFace(die, q);
    // The client normalizes quaternions before interpolation. Check both
    // the serialized orientation and the rotation the player sees.
    const r = sampleDiceMotion(replay, i, replay.frames.length * replay.stepMs).rotation;
    const normalized = settledDieFace(die, new Quaternion(r.x, r.y, r.z, r.w));
    if (raw === faces[i] && normalized === faces[i]) continue;
    const anomaly = {
      die: die.definition,
      seed,
      index: i,
      face: faces[i],
      raw: raw ?? null,
      normalized: normalized ?? null
    };
    if (mode !== "node") assert.fail(mode + " pose mismatch " + JSON.stringify(anomaly));
    // Keep the original implementation's rounding edge cases in the
    // evidence. A wrong numbered face is always a hard failure.
    assert(raw === undefined || raw === faces[i]);
    assert(normalized === undefined || normalized === faces[i]);
    result.referenceRounding.push(anomaly);
    console.error("Reference precision", anomaly);
  }
}

function reference(args) {
  let { seed } = args;
  const draw = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const answer = simulateDice(args.dice, draw, args.fixed);
  checkPose(args, answer, "node");
  return answer;
}

// Derive distinct starts in a different order from the original recording.
// Both engines receive the same seed for each trial. These seeds are only
// used with the local fixture command, never for a live roll.
let serial = 0;
function nextSeed() {
  for (;;) {
    const seed = hash("devils-toys/solver-check/1/" + serial++).readUInt32BE();
    if (used.has(seed)) continue;
    used.add(seed);
    return seed;
  }
}

await withSolver(engine, async (solve) => {
  for (const sides of [7, 16, 6, 20]) {
    const id = "d" + sides;
    const { dice } = corpus.find(({ args }) => args.dice[0].definition === id).args;
    assert.equal(dice.length, 1);
    const node = Array(sides).fill(0),
      target = Array(sides).fill(0);
    const seedList = createHash("sha256");
    let sameFace = 0,
      sameReplay = 0;
    for (let i = 0; i < samples; i++) {
      const args = { dice, seed: nextSeed() };
      seedList.update(args.seed + "\n");
      const ref = reference(args);
      const reply = await solve(args);
      const a = ref.faces[0],
        b = reply.faces[0];
      if (!prototype) {
        assert.equal(a, b, "Native outcome differs at seed " + args.seed);
        // Compare JSON numbers, including wire conversion of signed zero.
        const original = JSON.parse(JSON.stringify(ref));
        if (isDeepStrictEqual(original, reply)) sameReplay++;
        else {
          // Only a reference pose that becomes unreadable at five decimals
          // may carry extra precision, only on the final rotation.
          assert.equal(result.referenceRounding.at(-1)?.seed, args.seed);
          const frame = reply.replay.frames.at(-1);
          for (let j = 3; j < 7; j++) frame[j] = Math.round(frame[j] * 1e5) / 1e5 || 0;
          assert.deepEqual(reply, original);
        }
      }
      assert(a >= 0 && a < sides && b >= 0 && b < sides);
      node[a]++;
      target[b]++;
      if (a === b) sameFace++;
    }
    let maxCellZ = 0,
      tvd = 0;
    for (let k = 0; k < sides; k++) {
      const p = (node[k] + target[k]) / (2 * samples);
      const difference = Math.abs(node[k] - target[k]) / samples;
      tvd += difference / 2;
      maxCellZ = Math.max(maxCellZ, difference / (Math.sqrt((p * (1 - p) * 2) / samples) || 1));
    }
    // Use the same two frequency criteria as physics-verify.mjs. This
    // follow-up is exploratory. Keep all counts even if either is exceeded.
    const withinFrequencyLimits = quick ? null : maxCellZ <= 4.5 && tvd <= 0.04 + 0.6 * Math.sqrt(sides / samples);
    result.distributions[id] = {
      node,
      [engine]: target,
      sameFace,
      ...(!prototype ? { sameReplay } : {}),
      tvd,
      maxCellZ,
      withinFrequencyLimits,
      seedsSha256: seedList.digest("hex")
    };
    console.error(id, samples, "paired throws", tvd, maxCellZ, withinFrequencyLimits, sameReplay);
  }
});

function compareReplays(row, original, candidate) {
  if (isDeepStrictEqual(original, candidate)) return;
  row.replayDifferences++;
  const { frames: a, ...left } = original,
    { frames: b, ...right } = candidate;
  if (!isDeepStrictEqual(left, right)) row.metadataDifferences++;
  row.maxFrameCountGap = Math.max(row.maxFrameCountGap, Math.abs(a.length - b.length));
  // Compare the same time step in each replay. A quaternion and its
  // negation represent the same orientation. Normalize after rounding.
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i],
      y = b[i];
    assert.equal(x.length, y.length);
    if (isDeepStrictEqual(x, y)) continue;
    row.differingFrames++;
    for (let j = 0; j < x.length; j += 7) {
      const displacement = Math.hypot(...x.slice(j, j + 3).map((v, k) => v - y[j + k]));
      const u = x.slice(j + 3, j + 7),
        v = y.slice(j + 3, j + 7);
      const dot = Math.abs(u.reduce((n, t, k) => n + t * v[k], 0)) / (Math.hypot(...u) * Math.hypot(...v));
      const degrees = (Math.acos(Math.min(1, dot)) * 360) / Math.PI;
      assert(Number.isFinite(displacement) && Number.isFinite(degrees));
      row.maxDistance = Math.max(row.maxDistance, displacement);
      row.maxDegrees = Math.max(row.maxDegrees, degrees);
    }
  }
}

// Check the legacy engine on the same inputs in V8 and QuickJS. Compare
// decoded values after normal JSON wire conversion, including signed zero.
if (!prototype)
  await withSolver("cannon", async (solve) => {
    const scenarios = ["single", "matching", "mixed", "crowded", "held"];
    for (let i = 0; i < 19; i++) {
      const group = i < 14 ? i * 4096 : 14 * 4096 + (i - 14) * 24;
      const id = i < 14 ? corpus[group].args.dice[0].definition : scenarios[i - 14];
      const count = quick ? 1 : i < 14 ? 128 : 4;
      const row = {
        count,
        facesChecked: 0,
        faceDifferences: 0,
        replayDifferences: 0,
        metadataDifferences: 0,
        maxFrameCountGap: 0,
        differingFrames: 0,
        maxDistance: 0,
        maxDegrees: 0
      };
      for (let j = 0; j < count; j++) {
        const { args } = corpus[group + j];
        const a = JSON.parse(JSON.stringify(reference(args)));
        const b = await solve(args);
        row.facesChecked += args.dice.length;
        if (!isDeepStrictEqual(a.faces, b.faces)) row.faceDifferences++;
        compareReplays(row, a.replay, b.replay);
      }
      result.embedded[id] = row;
      console.error(id, count, "Cannon comparisons", row.faceDifferences, row.replayDifferences);
    }
  });
console.log(JSON.stringify(result, null, 2));
