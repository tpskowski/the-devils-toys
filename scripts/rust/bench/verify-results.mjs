// Check the published full benchmark captures as a set. This can also run
// against the Linux captures produced by docs/benchmarks/README.md.
// Usage: node scripts/rust/bench/verify-results.mjs [directory] [host-binary] [peer-result.json ...]
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import assert from "node:assert/strict";

const published = fileURLToPath(new URL("../../../docs/benchmarks/", import.meta.url));
const dir = process.argv[2] ?? published;
const suffix = process.argv[2] ? ".json" : "-linux-x64.json";
async function load(name) {
  const json = await readFile(join(dir, name + suffix), "utf8");
  const data = JSON.parse(json);
  const check = (v) => {
    if (!v || typeof v !== "object") return;
    if ("count" in v && "p99" in v && "max" in v) {
      assert(v.count > 0 && v.p50 <= v.p95 && v.p95 <= v.p99 && v.p99 <= v.max, name + " percentiles");
    }
    if ("extraMiB" in v) {
      assert(
        v.peakMiB >= Math.max(v.startMiB, v.endMiB) && Math.abs(v.peakMiB - v.startMiB - v.extraMiB) < 0.002,
        name + " RSS"
      );
    }
    for (const child of Object.values(v)) check(child);
  };
  check(data);
  return data;
}

const server = await load("server");
const repeat = await load("server-rust-first");
const env = server.environment;
assert.deepEqual(repeat.environment, env);
assert.deepEqual(repeat.order, ["rust", "node", "node", "rust"]);
assert.equal(repeat.trials, server.trials);
assert.equal(repeat.repeats, server.repeats);
assert.equal(env.quick, false);
assert.match(env.binarySha256, /^[a-f0-9]{64}$/);
assert.match(env.reference, /^[a-f0-9]{12,40}$/);
if (process.argv[3]) {
  const binary = await readFile(process.argv[3]);
  assert.equal(env.binaryBytes, binary.length);
  assert.equal(env.binarySha256, createHash("sha256").update(binary).digest("hex"));
}
const captures = {};
for (const name of [
  "tails",
  "reads",
  "live",
  "idle",
  "large",
  "large-rust-first",
  "room",
  "workers",
  "browser",
  "phone-menu",
  "grid",
  "photo"
]) {
  const data = await load(name);
  assert.deepEqual(
    data.environment,
    { ...env, additionalSystems: name === "tails" || name === "reads" ? env.additionalSystems : 0 },
    name + " build or test machine differs"
  );
  captures[name] = data;
}
// The optional writer test compares the integrated Node build with itself.
// Both arms must use the same release binary and host as the other tests.
const writer = await load("writer");
assert.match(writer.environment.reference, /^[a-f0-9]{12,40}$/);
assert.deepEqual(writer.environment, {
  ...env,
  reference: writer.environment.reference,
  additionalSystems: 0
});
captures.writer = writer;
// Both development measurements used the current Rust binary. The second
// one ran with the revised Node source before the change was committed.
if (!process.argv[2]) {
  for (const key of ["writer-before", "writer-trial"]) {
    const prior = await load(key);
    assert.deepEqual(prior.environment, { ...writer.environment, reference: "2c76ec378457" });
    captures[key] = prior;
  }
}
const { tails, reads, room, browser, workers, grid } = captures;
// Exact counts catch missing workloads as well as truncated trials. Each
// extra system contributes three ordinary operations and a longer table run.
assert(Number.isInteger(env.additionalSystems) && env.additionalSystems >= 0);
assert.deepEqual(server.order, ["node", "rust", "rust", "node"]);
assert.deepEqual(tails.order, [...server.order, ...server.order]);
assert.deepEqual(reads.order, tails.order);
assert.equal(server.trials, 4);
assert.equal(server.repeats, 4);
const expected = {
  status: 160,
  me: 160,
  roomList: 160,
  room: 160,
  characters: 160,
  tableList: 40,
  postChat: 160,
  history: 160,
  roll: 160,
  login: 6,
  editorTags: 60,
  editorSets: 60,
  "1d20": 80,
  "3d6": 80
};
const long = ["postChat", "tableList"];
const readOnly = ["room", "characters", "editorTags", "editorSets"];
for (let i = 1; i <= env.additionalSystems; i++) {
  expected["extra" + i + "Room"] = 80;
  expected["extra" + i + "Roster"] = 80;
  expected["extra" + i + "Tables"] = 40;
  long.push("extra" + i + "Tables");
  readOnly.push("extra" + i + "Roster");
}
for (const run of [server, repeat]) {
  assert.deepEqual(Object.keys(run.operations).sort(), Object.keys(expected).sort());
  for (const mode of ["node", "rust"]) {
    for (const service of ["game", "editor"]) {
      for (const metric of ["readyMs", "idleRssMiB", "readyCpuMs"]) {
        assert.equal(run.services[service][mode][metric].count, 8);
      }
    }
  }
}
assert.deepEqual(Object.keys(tails.operations).sort(), long.sort());
assert.deepEqual(Object.keys(reads.operations).sort(), readOnly.sort());
for (const source of [server, repeat, tails, reads]) {
  const extended = source === tails || source === reads;
  for (const [op, group] of Object.entries(source.operations)) {
    const physical = op === "1d20" || op === "3d6";
    const runs = extended ? 4 : physical ? 2 : 8;
    const modes = physical && !process.argv[2] ? ["node", "rust", "embedded"] : ["node", "rust"];
    assert.deepEqual(Object.keys(group).sort(), modes.toSorted(), op + " implementations");
    for (const mode of modes) {
      const series = group[mode];
      assert.equal(series.runs.length, runs, op + " run count");
      for (const sample of series.runs) {
        const count = extended ? 1000 : mode === "embedded" ? 30 : expected[op];
        assert.equal(sample.ms.count, count, op + " samples per run");
      }
      assert.equal(
        series.ms.count,
        series.runs.reduce((sum, r) => sum + r.ms.count, 0),
        op + " sample count"
      );
    }
  }
}
for (const mode of ["node", "rust"]) {
  for (const group of [tails, reads]) {
    for (const op of Object.values(group.operations)) assert.equal(op[mode].ms.count, 4000);
  }
  for (const profile of Object.values(browser.results)) assert.equal(profile[mode].runs.length, 6);
}
for (const { size, blocks } of [tails, reads]) {
  assert.equal(size, 50);
  assert.equal(blocks, 20);
}
const { photo } = captures;
assert.deepEqual(
  Object.keys(photo.results).sort(),
  ["map", "terrain", "square", "small", "left", "bottom", "rotated", "tall"].sort()
);
for (const mode of ["node", "rust"]) {
  const timing = photo.timings[mode];
  let bytes = 0;
  for (const [name, image] of Object.entries(photo.results)) {
    const detail = image[mode];
    const delta = image.meanAbsChannelDifference;
    assert(Number.isFinite(delta) && delta >= 0 && delta <= 255);
    assert.deepEqual([detail.width, detail.height], name === "small" ? [73, 46] : [240, 150]);
    assert.equal(image[mode + "ColdMs"].count, 10);
    if (name === "left" || name === "bottom") assert(detail.targetPixels > 1000);
    assert(Number.isInteger(detail.bytes) && detail.bytes > 0);
    bytes += detail.bytes;
  }
  assert.equal(timing.bytesPerSet, bytes);
  assert.equal(timing.coldMs.count, 80);
  assert.equal(timing.warmMs.count, 80);
}
assert.deepEqual(browser.order, [...tails.order, ...server.order]);
assert.deepEqual(Object.keys(browser.results).sort(), ["desktop", "phone"]);
assert.deepEqual(browser.slow, { latency: 80, downloadThroughput: 1000000, uploadThroughput: 250000, cpuRate: 3 });
const phone = captures["phone-menu"];
assert.equal(phone.browserVersion, browser.browserVersion);
assert.deepEqual(phone.profiles, browser.profiles);
assert.deepEqual(phone.slow, browser.slow);
assert.deepEqual(phone.order, Array(4).fill(repeat.order).flat());
assert.deepEqual(Object.keys(phone.results).sort(), ["automatic", "dismiss"]);
for (const path of Object.values(phone.results)) {
  assert.deepEqual(Object.keys(path).sort(), ["node", "rust"]);
  for (const sample of Object.values(path)) {
    assert.equal(sample.runs.length, 8);
    assert.equal(sample.covered, sample.runs.filter((r) => r.coveredByMenu).length);
    for (const t of sample.runs) {
      const marks = [t.buttonMs, t.menuClosedMs, t.diceClickMs, t.dialogMs, t.replyMs];
      assert(marks.every((v, i) => v > 0 && (i === 0 || v >= marks[i - 1])));
      assert(t.waitForMenuMs >= 0 && t.waitForMenuMs <= t.menuClosedMs - t.buttonMs + 0.002);
      for (const [i, key] of ["afterMenuMs", "dialogAfterClickMs", "replyAfterDialogMs"].entries()) {
        assert(Math.abs(marks[i + 2] - marks[i + 1] - t[key]) < 0.002);
      }
    }
    for (const k of [
      "buttonMs",
      "replyMs",
      "waitForMenuMs",
      "afterMenuMs",
      "dialogAfterClickMs",
      "replyAfterDialogMs"
    ]) {
      const values = sample.runs.map((r) => r[k]).sort((a, b) => a - b);
      assert.equal(sample[k].count, values.length);
      assert.equal(sample[k].p50, values[3]);
      assert.equal(sample[k].p95, values[7]);
    }
  }
}
assert.deepEqual(grid.order, server.order);
assert.equal(grid.warmups, 5);
assert.equal(workers.draws, "live");
assert.equal(workers.results.length, 6);
const seen = new Set();
for (const { expression, concurrent, warmupsPerLane, trials, summary } of workers.results) {
  assert(["1d20", "3d6", "20d20"].includes(expression));
  assert([1, 2].includes(concurrent));
  seen.add(expression + "/" + concurrent);
  const large = expression === "20d20";
  assert.equal(warmupsPerLane, large ? 4 : 10);
  assert.equal(trials.length, 6);
  for (const mode of ["fresh", "pooled", "native"]) {
    const group = trials.filter((r) => r.mode === mode);
    assert.deepEqual(
      group.map((r) => r.block),
      [0, 1]
    );
    const count = concurrent * (large ? 12 : 40);
    assert(group.every((r) => r.ms.count === count && r.wallMs > 0));
    const total = summary[mode];
    assert.equal(total.ms.count, 2 * count);
    assert.equal(total.failures, group[0].failures + group[1].failures);
    assert.equal(total.verifiedFaces, (2 * count - total.failures) * Number(expression.split("d")[0]));
  }
}
assert.equal(seen.size, 6);
assert.equal(grid.samples, 40);
assert.equal(grid.browser, browser.browserVersion);
if (!process.argv[2])
  for (const name of ["visual", "visual-initial", "visual-repeat"]) {
    const painted = await load(name);
    assert.equal(painted.node, env.node);
    assert.equal(painted.binarySha256, env.binarySha256);
    assert.equal(painted.chromium, browser.browserVersion);
    assert.match(painted.reference, /^[a-f0-9]{40}$/);
    assert(painted.reference.startsWith(env.reference));
    assert.deepEqual(painted.order, ["node", "rust", "rust", "node"]);
    assert.equal(Object.keys(painted.comparisons).length, 16);
    for (const profile of ["phone", "desktop"]) {
      const { width, height } = browser.profiles[profile].viewport;
      assert.deepEqual(painted.profiles[profile].viewport, { width, height });
      for (const view of ["login", "rooms", "chat", "dice", "sheet", "sets", "table-list", "grid"]) {
        const sample = painted.comparisons[profile + "/" + view];
        assert.equal(sample.pixels, width * height);
        assert.match(sample.rgbSha256, /^[a-f0-9]{64}$/);
        assert.match(sample.ariaSha256, /^[a-f0-9]{64}$/);
        assert.deepEqual(sample.accessible, [true, true, true]);
        // Preserve the initial native select variation. The second Rust
        // observation and Node control both varied from the first Node render.
        const initial =
          name === "visual-initial" && profile === "desktop" && ["sets", "table-list", "grid"].includes(view);
        assert.deepEqual(sample.maxChannelDelta, initial ? [0, 196, 196] : [0, 0, 0]);
        assert.deepEqual(sample.changed, initial ? [0, 152, 152] : [0, 0, 0]);
      }
    }
  }
for (const n of [8, 80, 280]) {
  for (const mode of ["node", "rust"]) {
    const g = grid.results[n][mode];
    assert.equal(g.modules, mode === "rust" && n >= 64 ? 1 : 0);
    assert.equal(g.domMs.count, 2 * grid.samples);
    assert.equal(g.framesMs.count, 2 * grid.samples);
  }
}
const editor = await load("editor");
assert.equal(editor.samples, 120);
assert.equal(editor.cold.length, 6);
assert.deepEqual(
  editor.sets.map((row) => row.count),
  [8, 280]
);
// PNG encoding makes the measured input size slightly different from
// the target. Compare actual bytes across all trials of a given size.
const mediaBytes = new Map();
const transfers = ["live", "idle", "large", "large-rust-first", "writer"];
if (captures["writer-before"]) transfers.push("writer-before", "writer-trial");
for (const dataset of transfers) {
  const native = dataset.startsWith("writer") ? "writer" : "rust";
  const { live, results } = captures[dataset];
  assert.equal(live, dataset !== "idle");
  assert.deepEqual(
    results.map((row) => row.requestedMiB),
    dataset.startsWith("large") ? [2016] : [128, 512]
  );
  for (const { files, runs, requestedMiB, bytes } of results) {
    assert.equal(files, 64);
    assert(Number.isSafeInteger(bytes) && Math.abs(bytes / 2 ** 20 - requestedMiB) < requestedMiB * 0.01);
    if (!mediaBytes.has(requestedMiB)) mediaBytes.set(requestedMiB, bytes);
    assert.equal(bytes, mediaBytes.get(requestedMiB), dataset + " campaign input size");
    assert.deepEqual(
      runs.map((r) => r.mode),
      dataset === "large-rust-first"
        ? ["rust", "node"]
        : dataset === "large"
          ? ["node", native]
          : ["node", native, native, "node"]
    );
    for (const run of runs) {
      assert(run.verified && run.export.bytes > 0 && run.stage.wallMs > 0 && run.apply.wallMs > 0);
      if (live) {
        const t = run.live;
        assert.equal(t.users, 11);
        assert.equal(t.tabs, 22);
        // A reset is a measured HTTP failure. Account for it separately
        // from client backpressure, WebSocket loss and file verification.
        assert.equal(t.connectionsLost + t.pongsMissing + t.echoesMissing + t.pendingRequests, 0);
        assert.equal(
          t.failed,
          Object.values(t.failureCounts).reduce((sum, value) => sum + value, 0)
        );
        assert.equal(t.rollMs.count + t.historyMs.count + t.skippedRequests + t.failed, t.users * t.rounds);
        if (t.failed) console.warn(dataset, run.mode, "HTTP failures", t.failureCounts);
      }
      if (native === "writer") {
        const e = run.export;
        assert.equal(e.writers, run.mode === "writer" ? 1 : 0);
        assert(e.peakMiB >= e.parentPeakMiB && e.cpuMs >= e.workerCpuMs);
        assert.equal(e.workerPeakMiB > 0, run.mode === "writer");
        if (run.mode === "node") assert.equal(e.workerCpuMs, 0);
      }
    }
  }
}
if (!process.argv[2]) {
  const chart = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("./export-chart.mjs", import.meta.url)),
      join(dir, "live" + suffix),
      join(dir, "large" + suffix)
    ],
    { encoding: "utf8" }
  );
  const expected = await readFile(join(dir, "exports.svg"), "utf8");
  assert.equal(chart.trim(), expected.replaceAll("\r\n", "\n").trim(), "Campaign chart differs from the live results");
}
assert.deepEqual(room.order, server.order);
assert.deepEqual(
  room.results.map((r) => r.mode),
  room.order
);
assert.equal(room.durationMs, 20000);
for (const { live: r } of room.results) {
  assert.equal(r.users, 11);
  assert.equal(r.tabs, 22);
  assert.equal(r.rollMs.count + r.historyMs.count + r.skippedRequests, r.users * r.rounds);
  assert.equal(r.pongMs.count, r.tabs * r.rounds);
  assert(r.rollMs.count > 0 && r.historyMs.count > 0);
  assert.equal(r.failed + r.connectionsLost + r.pendingRequests + r.pongsMissing + r.echoesMissing, 0);
  assert.deepEqual(r.replays, {
    deliveries: r.tabs * r.rollMs.count,
    missing: 0,
    duplicates: 0,
    unexpected: 0,
    mismatched: 0
  });
}
const physics = await load("physics");
assert.equal(physics.binarySha256, env.binarySha256);
assert.equal(physics.pass, true);
assert.equal(physics.samples, 4096);
assert.equal(physics.node, env.node);
assert.equal(physics.architecture, env.platform);
assert.match(physics.posesSha256, /^[a-f0-9]{64}$/);
assert.equal(Object.keys(physics.shapes).length, 14);
for (const shape of Object.values(physics.shapes)) {
  assert.equal(shape.pass, true);
  for (const mode of ["node", "native"]) {
    const counts = shape[mode];
    assert.equal(counts.hist.reduce((a, b) => a + b, 0) + counts.failures, 4096);
  }
}
assert.match(physics.corpusSha256, /^[a-f0-9]{64}$/);
// Recount the exploratory large samples and the legacy-engine check.
// A flagged frequency gap is a finding and must remain in the report.
const followup = await load("solver-compatibility");
assert.equal(followup.binarySha256, env.binarySha256);
assert.equal(followup.corpusSha256, physics.corpusSha256);
assert.equal(followup.node, env.node);
assert.equal(followup.architecture, env.platform);
function checkDistributions(followup, engine) {
  assert.equal(followup.engine, engine);
  assert.equal(followup.quick, false);
  assert.equal(followup.samples, 32768);
  assert.deepEqual(Object.keys(followup.distributions).sort(), ["d16", "d20", "d6", "d7"]);
  assert.deepEqual(followup.referenceRounding, [
    { die: "d20", seed: 1735467527, index: 0, face: 3, raw: null, normalized: 3 }
  ]);
  const seeds = new Set();
  for (const [id, sample] of Object.entries(followup.distributions)) {
    const sides = Number(id.slice(1));
    assert.match(sample.seedsSha256, /^[a-f0-9]{64}$/);
    seeds.add(sample.seedsSha256);
    for (const values of [sample.node, sample[engine]]) {
      assert.equal(values.length, sides);
      assert(values.every((v) => Number.isInteger(v) && v >= 0));
      assert.equal(
        values.reduce((a, b) => a + b, 0),
        followup.samples
      );
    }
    const delta = sample.node.map((v, i) => Math.abs(v - sample[engine][i]) / followup.samples);
    const tvd = delta.reduce((a, b) => a + b, 0) / 2;
    const z = Math.max(
      ...delta.map((v, i) => {
        const pooled = (sample.node[i] + sample[engine][i]) / (2 * followup.samples);
        return v / (Math.sqrt((2 * pooled * (1 - pooled)) / followup.samples) || 1);
      })
    );
    assert(Math.abs(sample.tvd - tvd) < 1e-9 && Math.abs(sample.maxCellZ - z) < 1e-9);
    assert.equal(sample.withinFrequencyLimits, z <= 4.5 && tvd <= 0.04 + 0.6 * Math.sqrt(sides / followup.samples));
    assert(
      Number.isInteger(sample.sameFace) && sample.sameFace >= 0 && sample.sameFace <= (1 - tvd) * followup.samples
    );
    if (engine === "native") {
      assert.equal(sample.withinFrequencyLimits, true);
      assert.equal(sample.sameFace, followup.samples);
      assert.equal(sample.sameReplay, followup.samples - followup.referenceRounding.filter((e) => e.die === id).length);
      assert.deepEqual(sample.node, sample.native);
    } else if (!sample.withinFrequencyLimits) {
      console.log("Historical Rapier prototype exceeded the original frequency limits on", id);
    }
  }
  assert.equal(seeds.size, 4);
}
checkDistributions(followup, "native");
if (!process.argv[2]) {
  const { commit, screen, probe, replays } = await load("rapier");
  assert.equal(commit, "2c76ec3784572d804eb8cffb58e3822bcfe6e364");
  assert.equal(screen.binarySha256, "4f6b08c6a0070e242c0981ce39d68cc720f360f17c5fb7efae6133d66f075133");
  assert.notEqual(screen.binarySha256, env.binarySha256);
  assert.equal(screen.pass, true);
  assert.equal(screen.samples, 4096);
  assert.equal(screen.shapes.d7.node.hist[6], 600);
  assert.equal(screen.shapes.d7.native.hist[6], 487);
  assert.equal(screen.shapes.d16.tvd, 0.039063);
  assert.equal(screen.binarySha256, probe.binarySha256);
  assert.equal(screen.corpusSha256, probe.corpusSha256);
  checkDistributions(probe, "rapier");
  assert.equal(probe.distributions.d7.withinFrequencyLimits, false);
  assert.equal(Object.keys(replays).length, 3);
  for (const peer of Object.values(replays)) {
    assert.equal(peer.referenceSha256, screen.binarySha256);
    assert.equal(peer.posesSha256, screen.posesSha256);
    assert.equal(peer.corpusSha256, screen.corpusSha256);
    assert.equal(peer.matched, 57464);
    assert.equal(peer.verifiedFaces, 58856);
  }
  for (const [id, values] of Object.entries(probe.distributions)) {
    assert.deepEqual(values.node, followup.distributions[id].node);
    assert.equal(values.seedsSha256, followup.distributions[id].seedsSha256);
  }
}
// The published captures predate removal of the QuickJS solver.
if (!process.argv[2]) {
  const trays = { single: 1, matching: 6, mixed: 14, crowded: 40, held: 2 };
  const shapes = Object.keys(physics.shapes).map((id) => (id === "prism" ? "test:prism" : id));
  assert.deepEqual(Object.keys(followup.embedded).sort(), [...shapes, ...Object.keys(trays)].sort());
  for (const [id, sample] of Object.entries(followup.embedded)) {
    const size = trays[id] ?? 1;
    assert.equal(sample.count, id in trays ? 4 : 128);
    assert.equal(sample.facesChecked, sample.count * size);
    for (const key of ["faceDifferences", "replayDifferences", "metadataDifferences"]) {
      assert(Number.isInteger(sample[key]) && sample[key] >= 0 && sample[key] <= sample.count);
    }
    assert(sample.faceDifferences <= sample.replayDifferences);
    assert(sample.metadataDifferences <= sample.replayDifferences);
    for (const value of [sample.maxDistance, sample.maxDegrees, sample.maxFrameCountGap, sample.differingFrames])
      assert(Number.isFinite(value) && value >= 0 && (sample.replayDifferences > 0 || value === 0));
    if (sample.faceDifferences) console.warn(id, "embedded Cannon face differences", sample.faceDifferences);
  }
} else {
  assert(!Object.hasOwn(followup, "embedded"));
}
const all = [...Object.values(physics.shapes), ...Object.values(physics.scenarios)];
const verified = all.reduce((sum, r) => sum + r.native.verified, 0);
const unsettled = all.reduce((sum, r) => sum + r.native.failures, 0);
for (const result of all) {
  const { outside, escapes, wrong } = result.native;
  assert.equal(outside + escapes + wrong, 0);
}
const trials =
  Object.keys(physics.shapes).length * physics.samples +
  Object.values(physics.scenarios).reduce((sum, r) => sum + r.native.n, 0);
assert.equal(trials, 57464);
assert.equal(verified, 58856);
assert.equal(unsettled, 0);
function checkNative(data, full) {
  assert.deepEqual(data.reference, { engine: "native", matched: full ? 57464 : 234, posesSha256: data.posesSha256 });
  const { rows, unsettled } = data.variations;
  const expected = full
    ? [
        ["unnumbered", 1763940270],
        ["unnumbered", 1764272587],
        ["unnumbered", 3157841895],
        ["continuation", 4059411633],
        ["unnumbered", 2953915323]
      ]
    : [];
  assert.deepEqual(unsettled, expected);
  for (const [id, weight] of Object.entries({
    percentile: 2,
    repeated: 3,
    unnumbered: 1,
    initial: 6,
    continuation: 3
  })) {
    const trials = full ? 128 : 4;
    const failures = expected.filter(([name]) => name === id).length;
    assert.deepEqual(rows[id], {
      trials,
      failures,
      verified: (trials - failures) * weight,
      wrong: 0,
      escapes: 0,
      outside: 0
    });
  }
  for (const r of Object.values(data.shapes)) {
    assert.deepEqual(r.node.hist, r.native.hist);
    assert.equal(r.z + r.tvd, 0);
  }
}
checkNative(physics, true);
const peers = process.argv[2]
  ? process.argv.slice(4)
  : ["windows-x64", "linux-arm64", "container-linux-x64"].map((target) => join(dir, "replay-" + target + ".json"));
if (!process.argv[2])
  for (const [name, count] of [
    ["physics-quick", 2],
    ["container-quick", 1],
    ["physics-loaded", 0]
  ]) {
    const quick = await load(name);
    assert.equal(quick.binarySha256, env.binarySha256);
    assert.equal(quick.posesSha256, "0f68d785f3850d2794a71a154d12821796ac6ab3c8370c6a03bf640b5ea16728");
    assert.equal(quick.samples, 16);
    checkNative(quick, false);
    if (name === "physics-loaded") {
      // Retain the observed failure of the optional compatibility engine
      // on a busy host. This is a historical observation, not a speed gate.
      const { embedded, native } = quick.scenarios.mixed;
      assert.equal(embedded.n, 1);
      assert.equal(embedded.failures, 1);
      assert(embedded.ms.p50 >= 15000);
      assert.equal(native.failures + native.wrong, 0);
      assert.equal(native.verified, 28);
      assert.equal(quick.peers, undefined);
      continue;
    }
    assert.equal(quick.peers.length, count);
    for (const peer of quick.peers) {
      assert.equal(peer.trials, 234);
      assert.equal(peer.verified, 350);
      assert.equal(peer.escapes + peer.outside + peer.wrong + peer.failures, 0);
      assert.equal(peer.faceDifferences + peer.replayDifferences, 0);
      assert.deepEqual(peer.examples, []);
    }
  }
const builds = new Set([env.binarySha256]);
for (const file of peers) {
  const peer = JSON.parse(await readFile(file, "utf8"));
  assert.match(peer.binarySha256, /^[a-f0-9]{64}$/);
  assert(!builds.has(peer.binarySha256), "Repeated build in peer results");
  builds.add(peer.binarySha256);
  assert.equal(peer.referenceSha256, env.binarySha256);
  assert.equal(peer.corpusSha256, physics.corpusSha256);
  assert.equal(peer.posesSha256, physics.posesSha256);
  assert.equal(peer.verifiedFaces, verified);
  assert.equal(peer.unsettled, unsettled);
  assert.equal(peer.trials, trials);
  assert.equal(peer.matched, trials);
  assert(Number.isInteger(peer.resumed) && peer.resumed >= 0 && peer.resumed <= peer.matched);
}
// The earlier comparison is a separate qualification. Never pool it with
// the final version, even when a scenario happens to have the same name.
if (!process.argv[2]) {
  const { nodeCommit, experimentalCommit, captures: earlier } = await load("earlier");
  for (const commit of [nodeCommit, experimentalCommit]) assert.match(commit, /^[a-f0-9]{40}$/);
  assert.notEqual(nodeCommit, experimentalCommit);
  const previous = earlier.server.environment;
  assert.equal(previous.reference, nodeCommit.slice(0, 12));
  assert.notEqual(previous.reference, env.reference);
  assert.match(previous.binarySha256, /^[a-f0-9]{64}$/);
  assert(!builds.has(previous.binarySha256));
  assert.equal(previous.quick, false);
  const scenarios = ["server", "tails", "reads", "live", "idle", "large", "room", "browser", "grid", "photo"];
  assert.deepEqual(Object.keys(earlier).sort(), scenarios.sort());
  for (const [name, data] of Object.entries(earlier)) {
    assert.deepEqual(
      data.environment,
      {
        ...previous,
        additionalSystems: ["server", "tails", "reads"].includes(name) ? previous.additionalSystems : 0
      },
      name + " uses the wrong earlier build"
    );
  }
  console.log("Earlier comparison checked separately at", previous.reference);
}
console.log("The server captures agree on the release binary and test environment.");
console.log(
  "Integrated Node writer reference",
  writer.environment.reference,
  "| Additional replay builds",
  peers.length
);
console.log("Node reference", env.reference, "| Rust host SHA-256", env.binarySha256);
console.log("3D replay SHA-256", physics.posesSha256);
