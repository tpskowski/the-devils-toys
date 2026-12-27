// node --import tsx scripts/rust/physics-verify.mjs <binary> [--full]
// An equivalence screen, not a proof of fairness. Decide the thresholds BEFORE
// inspecting outcomes. Both solvers receive the same launch stream. Compare
// against Cannon, including its non-uniform odd and asymmetric dice.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { Quaternion, Vec3 } from "cannon-es";
import { physicalGeometry, settledDieFace, simulateDice } from "../../shared/src/dice-physics.ts";
import { diceGeometry, DICE_SHAPES } from "../../shared/src/dice-3d.ts";
import assert from "node:assert/strict";
const full = process.argv.includes("--full");
const samples = full ? 4096 : 16;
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
const round = (x) => Number(x.toFixed(6));
function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
const starts = rng(2900175);
function endpoint(engine) {
  const child = spawn(binary, ["physics", engine], { stdio: ["pipe", "pipe", "inherit"] });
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
    return { value, ms: performance.now() - start };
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
    if (settledDieFace(die, q) !== faces[i]) counter.wrong++;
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
const report = { samples, gates, shapes: {}, scenarios: {} };
const rapier = endpoint("rapier"),
  embedded = endpoint("cannon");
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
      const test = await rapier.ask(args);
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
    const engines = { node: reference, native: rapier.ask, embedded: embedded.ask };
    const scenario = {};
    const seeds = Array.from({ length: n }, randomSeed);
    for (const [engine, run] of Object.entries(engines)) {
      const counter = counts(),
        latency = [],
        total = [];
      // The reference-in-QuickJS 40-die case can be very slow. Exercise
      // that bound once, in addition to the normal physical workloads.
      const repetitions = engine === "embedded" ? Math.min(n, dice.length > 10 ? 1 : 4) : n;
      for (let i = 0; i < repetitions; i++) {
        const args = { dice, seed: seeds[i], ...options };
        const start = performance.now();
        const output = await run(args);
        latency.push(output.ms);
        if (engine === "node") JSON.parse(JSON.stringify(output));
        total.push(performance.now() - start);
        read(args, output, counter);
      }
      scenario[engine] = { n: repetitions, ...counter, ms: summary(latency), includingTransport: summary(total) };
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
  const first = await rapier.ask({ dice: [base(6)], seed: 1 });
  const { width, height, radius, frames } = first.value.replay;
  await comparison("held", [base(6), base(6)], repeat, {
    fixed: { width, height, radius, dice: [{ die: base(6), pose: frames.at(-1) }] }
  });
  for (const engine of [reference, rapier.ask, embedded.ask]) {
    for (const n of [0, 41]) assert.match((await engine({ dice: Array(n).fill(base(6)), seed: 3 })).error, /1–40/);
  }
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
  console.log(JSON.stringify(report, null, 2));
} finally {
  await Promise.all([rapier.end(), embedded.end()]);
}
