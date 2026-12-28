// node --import tsx scripts/rust/physics-verify.mjs <binary> [--full] [--peer=/absolute/path/to/other/build]
// An equivalence screen, not a proof of fairness. Decide the thresholds BEFORE
// inspecting outcomes. Both solvers receive the same launch stream. Compare
// against Cannon, including its non-uniform odd and asymmetric dice.
import { spawn, spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { Quaternion, Vec3 } from "cannon-es";
import { sampleDiceMotion } from "../../client/src/dice-motion.ts";
import { physicalGeometry, settledDieFace, simulateDice } from "../../shared/src/dice-physics.ts";
import { diceGeometry, DICE_SHAPES, invalidDiceGeometry, faceNormal, vDot } from "../../shared/src/dice-3d.ts";
import assert from "node:assert/strict";
const full = process.argv.includes("--full");
const samples = full ? 4096 : 16;
// The quick corpus includes a 40-die throw that caught host-dependent
// launch math. This digest was generated independently with Node's
// simulateDice, including Node's resting d6 for the continuation case.
// Review trajectories on each target before changing this pin.
const quickPoses = "0f68d785f3850d2794a71a154d12821796ac6ab3c8370c6a03bf640b5ea16728";
const gates = {
  maxCellZ: 4.5,
  maxRepeatGap: 0.04,
  maxLagGap: 0.1,
  maxExcessFailures: 0.005,
  maxTVD: "0.04 + 0.6 * sqrt(faces / n)",
  maxWrongFaces: 0,
  maxFinalPenetration: 0.025
};
const binary = process.argv[2];
// The fixture command must reject the retired engine even without input.
// This also catches builds that inadvertently restore the old dispatcher.
const retired = spawnSync(binary, ["physics", "cannon"], { input: "", encoding: "utf8" });
if (retired.error) throw retired.error;
assert.equal(retired.status, 1);
assert.match(retired.stderr, /Only native dice are supported/);
const round = (x) => Number(x.toFixed(6));
function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const starts = rng(2900175);
function endpoint(engine, executable = binary) {
  const child = spawn(executable, ["physics", engine], { stdio: ["pipe", "pipe", "inherit"] });
  const done = once(child, "close");
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    async ask(args) {
      child.stdin.write(JSON.stringify(args) + "\n");
      const { done, value } = await output.next();
      assert(!done, "Unexpected end of " + engine + " service");
      return JSON.parse(value);
    },
    async end() {
      child.stdin.end();
      assert.equal((await done)[0], 0);
    }
  };
}

const base = (shape) => ({ shape, definition: "d" + shape, face: 0, value: 1, kept: true, group: 0 });
const cube = diceGeometry(6);
const custom = {
  id: "prism",
  name: "Prism",
  shape: 6,
  values: [-2, -1, 0, 0, 1, 2],
  resultFaces: [4, 5, 2, 3, 0, 1],
  geometry: { faces: cube.faces, vertices: cube.vertices.map(([x, y, z]) => [x, y, z * 1.18]) }
};
const shapes = [...DICE_SHAPES.map(base), { ...base(6), definition: "test:prism", custom, labels: custom.values }];
function reference({ dice, fixed, seed }) {
  const start = performance.now();
  try {
    const value = simulateDice(dice, rng(seed), fixed);
    const ms = performance.now() - start;
    // Cannon's Math.round can produce -0 for a near-zero coordinate.
    // An HTTP/WS client observes JSON.stringify, just like it does for
    // the executables over their JSON-lines pipes. Check those actual
    // numbers and keep serialization outside the solver time.
    return { value: JSON.parse(JSON.stringify(value)), ms };
  } catch (error) {
    return { error: error.message, ms: performance.now() - start };
  }
}
function read({ dice, fixed }, answer, counter) {
  if (answer.error) {
    if (!/settle|timed out|1–40/.test(answer.error)) throw Error(answer.error);
    counter.failures++;
    return;
  }
  const { faces, replay } = answer.value;
  const { width, height, radius, stepMs, frames } = replay;
  assert.equal(stepMs, 1000 / 30);
  assert.equal(faces.length, dice.length);
  if (fixed) assert.deepEqual([width, height, radius], [fixed.width, fixed.height, fixed.radius]);
  assert(frames.length >= 2 && frames.length <= 602);
  for (const frame of frames) {
    assert.equal(frame.length, 7 * dice.length);
    assert(frame.every(Number.isFinite));
    assert(
      frame.every((v) => !Object.is(v, -0)),
      "Replays must survive JSON.stringify"
    );
    for (let i = 0; i < frame.length; i += 7) {
      if (
        Math.abs(frame[i]) > width / 2 + 0.01 ||
        Math.abs(frame[i + 1]) > height / 2 + 0.01 ||
        frame[i + 2] < 0 ||
        frame[i + 2] > 10
      )
        counter.escapes++;
    }
  }
  const last = frames.at(-1);
  for (const [i, die] of dice.entries()) {
    const [x, y, z, qx, qy, qz, qw] = last.slice(7 * i, 7 * i + 7);
    const q = new Quaternion(qx, qy, qz, qw);
    assert(Math.abs(Math.hypot(qx, qy, qz, qw) - 1) < 0.00005);
    const rotation = sampleDiceMotion(replay, i, frames.length * stepMs).rotation;
    const displayed = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    if (settledDieFace(die, q) !== faces[i] || settledDieFace(die, displayed) !== faces[i]) counter.wrong++;
    counter.verified++;
    const geometry = physicalGeometry(die);
    let penetration = 0;
    for (const v of geometry.vertices) {
      const p = q.vmult(new Vec3(...v).scale(radius));
      penetration = Math.max(penetration, -(z + p.z), Math.abs(x + p.x) - width / 2, Math.abs(y + p.y) - height / 2);
    }
    if (penetration > gates.maxFinalPenetration) counter.outside++;
  }
  return faces;
}
const counts = () => ({ verified: 0, failures: 0, wrong: 0, escapes: 0, outside: 0 });
function stats(observations, faces) {
  const hist = Array(faces).fill(0);
  let repeats = 0,
    a = 0,
    b = 0,
    ab = 0,
    aa = 0,
    bb = 0;
  for (const [i, x] of observations.entries()) {
    hist[x]++;
    if (!i) continue;
    const y = observations[i - 1];
    a += x;
    b += y;
    ab += x * y;
    aa += x * x;
    bb += y * y;
    if (x === y) repeats++;
  }
  const n = Math.max(1, observations.length - 1);
  const lag = (n * ab - a * b) / (Math.sqrt((n * aa - a * a) * (n * bb - b * b)) || 1);
  return { hist, repeats: round(repeats / n), lag: round(lag) };
}
function compare(node, rust, n) {
  const a = samples - node.failures,
    b = samples - rust.failures;
  let tvd = 0,
    z = 0;
  for (let i = 0; i < n; i++) {
    const u = node.hist[i],
      v = rust.hist[i];
    const p = (u + v) / (a + b);
    const diff = Math.abs(u / a - v / b);
    tvd += diff / 2;
    z = Math.max(z, diff / (Math.sqrt(p * (1 - p) * (1 / a + 1 / b)) || 1));
  }
  const pass =
    a > 0 &&
    b > 0 &&
    tvd <= 0.04 + 0.6 * Math.sqrt(n / samples) &&
    z <= gates.maxCellZ &&
    Math.abs(node.repeats - rust.repeats) <= gates.maxRepeatGap &&
    Math.abs(node.lag - rust.lag) <= gates.maxLagGap &&
    (rust.failures - node.failures) / samples <= gates.maxExcessFailures &&
    !rust.wrong &&
    !rust.escapes &&
    !rust.outside;
  return { tvd: round(tvd), z: round(z), pass: full ? pass : null };
}
function summary(values) {
  const ordered = values.sort((a, b) => a - b);
  const p = (q) => round(ordered[Math.max(0, Math.ceil(q * ordered.length) - 1)]);
  return { p50: p(0.5), p95: p(0.95), p99: p(0.99) };
}
// Focused comparisons outside the original frequency sample. These include
// legitimate failures to settle. An unnumbered landing must be kicked or
// rejected identically, never replaced by a random result.
async function checkVariations(solve) {
  const next = rng(43272889);
  const samples = full ? 128 : 4;
  const geometry = {
    faces: cube.faces,
    vertices: cube.vertices.map(([x, y, z]) => [x + y * 0.125 + 2, y - z * 0.375 - 1, z * 1.2])
  };
  assert.equal(invalidDiceGeometry(geometry), undefined);
  const axis = faceNormal(geometry, geometry.faces[0]);
  const opposite = geometry.faces.findIndex((face) => vDot(axis, faceNormal(geometry, face)) < -0.99999);
  assert(opposite > 0);
  const customDie = (id, values, mesh) => ({
    ...base(6),
    definition: "test:" + id,
    labels: values,
    custom: { id, name: id, values, ...(mesh ?? { shape: 6 }) }
  });
  const blank = customDie("partial", [-3, 3], { geometry, resultFaces: [0, opposite] });
  const skewed = customDie("skewed", [6, 4, 1, 1, -2, -2], { geometry, resultFaces: [4, 2, 0, 1, 3, 5] });
  const duplicate = customDie("repeated", [-1, -1, 0, 0, 1, 1]);
  const percent = [
    { ...base(10), definition: "d00", role: "tens" },
    { ...base(10), role: "units" }
  ];
  const rows = {};
  const unsettled = [];
  async function check(id, dice, fixed) {
    const args = { dice, seed: Math.floor(next() * 4294967296), fixed };
    const a = reference(args);
    const b = await solve(args);
    const row = (rows[id] ??= { trials: 0, ...counts() });
    assert.deepEqual(b.error, a.error, id + " unsettled difference at " + args.seed);
    if (a.error) {
      assert.match(a.error, /did not settle on numbered faces/);
      unsettled.push([id, args.seed]);
    }
    assert(isDeepStrictEqual(b.value, a.value), id + " replay differs at " + args.seed);
    read(args, b, row);
    row.trials++;
    return a.value?.replay;
  }
  for (let i = 0; i < samples; i++) {
    await check("percentile", percent);
    await check("repeated", [duplicate, skewed, duplicate]);
    await check("unnumbered", [blank]);
    const initial = [base(7), base(4), skewed, base(6), base(16), base(20)];
    const prior = await check("initial", initial);
    assert(prior, "Initial throw did not settle");
    const { width, height, radius, frames } = prior;
    const frozen = [0, 2, 4].map((index) => ({
      die: initial[index],
      pose: frames.at(-1).slice(7 * index, 7 * index + 7)
    }));
    await check("continuation", [base(4), base(6), base(20)], { width, height, radius, dice: frozen });
  }
  for (const [id, row] of Object.entries(rows)) {
    assert.equal(row.trials, samples);
    assert.equal(row.wrong + row.escapes + row.outside, 0, id);
  }
  // Original Node tray asked for another throw in these five cases.
  // Pin the cases rather than accepting any five failed throws.
  assert.deepEqual(
    unsettled,
    full
      ? [
          ["unnumbered", 1763940270],
          ["unnumbered", 1764272587],
          ["unnumbered", 3157841895],
          ["continuation", 4059411633],
          ["unnumbered", 2953915323]
        ]
      : []
  );
  return { rows, unsettled };
}
// Fingerprint the emitted replay values, excluding timing, for comparison
// with isolated builds where a live peer process is unavailable.
const poses = createHash("sha256");
const nodePoses = createHash("sha256");
let matched = 0;
function original(args, result) {
  const line = JSON.stringify([args.seed, result.value ?? result.error]) + "\n";
  nodePoses.update(line);
  return line;
}
// Optional evidence for slow, independent cross-platform checks. Record
// only synthetic inputs and one digest per complete HTTP-visible result.
const output = process.argv
  .slice(3)
  .find((arg) => arg.startsWith("--corpus="))
  ?.slice("--corpus=".length);
const corpus = output ? [] : undefined;
const observe = (args, result, expected) => {
  const line = JSON.stringify([args.seed, result.value ?? result.error]) + "\n";
  assert(line === expected, "Node/native replay mismatch for seed " + args.seed);
  matched++;
  poses.update(line);
  if (corpus) corpus.push({ args, digest: createHash("sha256").update(line).digest("hex") });
};
const report = {
  binarySha256: createHash("sha256").update(readFileSync(binary)).digest("hex"),
  node: process.version,
  architecture: process.arch,
  samples,
  gates,
  shapes: {},
  scenarios: {}
};
const peers = process.argv
  .slice(3)
  .filter((arg) => arg.startsWith("--peer="))
  .map((arg) => ({
    endpoint: endpoint("native", arg.slice("--peer=".length)),
    result: { ...counts(), trials: 0, faceDifferences: 0, replayDifferences: 0, examples: [] }
  }));
// A peer can be a wrapper for a cross-compiled executable. Inspect its poses
// independently and distinguish a change in a pose from a change in a face.
async function comparePeers(args, answer) {
  for (const { endpoint, result } of peers) {
    const other = await endpoint.ask(args);
    result.trials++;
    read(args, other, result);
    const faces = answer.value?.faces ?? answer.error;
    const peerFaces = other.value?.faces ?? other.error;
    if (!isDeepStrictEqual(faces, peerFaces)) result.faceDifferences++;
    if (!isDeepStrictEqual(answer.value?.replay, other.value?.replay)) {
      result.replayDifferences++;
      if (result.examples.length < 5) {
        const a = answer.value?.replay?.frames ?? [];
        const b = other.value?.replay?.frames ?? [];
        let frame = 0;
        while (frame < a.length && isDeepStrictEqual(a[frame], b[frame])) frame++;
        result.examples.push({
          seed: args.seed,
          dice: args.dice.map((d) => d.definition),
          held: args.fixed?.dice.length ?? 0,
          firstDifferentFrame: frame,
          faces,
          peerFaces
        });
      }
    }
  }
}
const tray = endpoint("native");
try {
  const randomSeed = () => Math.floor(starts() * 4294967296);
  for (const die of shapes) {
    const key = die.custom?.id ?? die.definition;
    const node = counts(),
      native = counts(),
      js = [],
      rs = [],
      times1 = [],
      times2 = [];
    for (let i = 0; i < samples; i++) {
      const args = { dice: [die], seed: randomSeed() };
      const ref = reference(args);
      const expected = read(args, ref, node);
      const test = await tray.ask(args);
      observe(args, test, original(args, ref));
      if (peers.length) await comparePeers(args, test);
      const result = read(args, test, native);
      if (result) rs.push(result[0]);
      if (expected) js.push(expected[0]);
      times1.push(ref.ms);
      times2.push(test.ms);
    }
    Object.assign(node, stats(js, die.shape), { ms: summary(times1) });
    Object.assign(native, stats(rs, die.shape), { ms: summary(times2) });
    const result = compare(node, native, die.shape);
    report.shapes[key] = { node, native, ...result };
    console.error(
      key,
      JSON.stringify(result),
      native.failures,
      "unsettled",
      native.wrong,
      "mismatched",
      native.outside,
      "out of bounds"
    );
  }
  const repeat = full ? 24 : 2;
  const comparison = async (name, dice, n, options = {}) => {
    const engines = { node: reference, native: tray.ask };
    const scenario = {};
    const originals = [];
    const seeds = Array.from({ length: n }, randomSeed);
    for (const [engine, run] of Object.entries(engines)) {
      const counter = counts(),
        latency = [],
        total = [];
      for (let i = 0; i < n; i++) {
        const args = { dice, seed: seeds[i], ...options };
        const start = performance.now();
        const output = await run(args);
        latency.push(output.ms);
        total.push(performance.now() - start);
        read(args, output, counter);
        if (engine === "node") originals.push(original(args, output));
        if (engine === "native") {
          observe(args, output, originals[i]);
          if (peers.length) await comparePeers(args, output);
        }
      }
      scenario[engine] = { n, ...counter, ms: summary(latency), includingTransport: summary(total) };
    }
    report.scenarios[name] = scenario;
    console.error(
      name,
      JSON.stringify(
        Object.fromEntries(Object.entries(scenario).map(([k, v]) => [k, [v.verified, v.failures, v.wrong]]))
      )
    );
  };
  await comparison("singles", [base(20)], repeat);
  await comparison(
    "matching",
    Array.from({ length: 6 }, () => base(6)),
    repeat
  );
  await comparison("mixed", shapes, repeat);
  await comparison(
    "crowded",
    Array.from({ length: 40 }, () => base(6)),
    repeat
  );
  const first = reference({ dice: [base(6)], seed: 1 });
  const { width, height, radius, frames } = first.value.replay;
  await comparison("held", [base(6), base(6)], repeat, {
    fixed: { width, height, radius, dice: [{ die: base(6), pose: frames.at(-1) }] }
  });
  for (const engine of [reference, tray.ask]) {
    for (const n of [0, 41]) assert.match((await engine({ dice: Array(n).fill(base(6)), seed: 3 })).error, /1–40/);
  }
  report.variations = await checkVariations(tray.ask);
  report.pass = full
    ? Object.values(report.shapes).every((v) => v.pass) &&
      Object.values(report.scenarios).every(
        (v) =>
          !v.native.wrong &&
          !v.native.outside &&
          !v.native.escapes &&
          (v.native.failures - v.node.failures) / v.native.n <= gates.maxExcessFailures
      )
    : null;
  report.posesSha256 = poses.digest("hex");
  report.reference = { engine: "native", matched, posesSha256: nodePoses.digest("hex") };
  assert.equal(matched, samples * shapes.length + repeat * 5);
  assert.equal(report.posesSha256, report.reference.posesSha256);
  if (corpus) {
    const bytes = JSON.stringify(corpus) + "\n";
    report.corpusSha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(output, bytes, { flag: "wx" });
  }
  if (peers.length) report.peers = peers.map((p) => p.result);
  console.log(JSON.stringify(report, null, 2));
  // Always gate face decoding and geometry, even when the small sample is
  // insufficient to evaluate the frequency and correlation thresholds.
  for (const { native } of [...Object.values(report.shapes), ...Object.values(report.scenarios)]) {
    assert(native.verified > 0 && !native.wrong && !native.escapes && !native.outside, "Invalid native replay");
  }
  for (const { result: r } of peers) {
    assert(r.verified > 0 && !r.wrong && !r.escapes && !r.outside, "Invalid peer replay");
    assert.equal(r.faceDifferences, 0, "Seeded native outcomes differ across builds");
    assert.equal(r.replayDifferences, 0, "Seeded native poses differ across builds");
  }
  if (full) assert(report.pass, "Physics acceptance thresholds failed");
  else assert.equal(report.posesSha256, quickPoses, "Seeded replay corpus changed");
} finally {
  await Promise.all([tray.end(), ...peers.map((p) => p.endpoint.end())]);
}
