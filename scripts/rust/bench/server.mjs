// Run from the repo root with DEVILS_TEST_REFERENCE_ROOT pointing at a
// separate, installed and built Node checkout. Test clients include the
// network and JSON parse in every latency, never server-side timing alone.
import { withSeed, withHost, stats, measure, api, quick, report } from "./common.mjs";
import assert from "node:assert/strict";

// Repeat the full comparison with the other service first to expose
// ordering and cache effects. Keep each run as a separate capture.
const modes = process.argv.includes("--rust-first") ? ["rust", "node"] : ["node", "rust"];
const paired = (hosts) => (quick ? hosts : [...hosts, ...hosts.toReversed()]);
const order = paired(modes);
const trials = quick ? 1 : 4;
const repeats = quick ? 1 : 4;
const services = {};
const operations = {};
async function timed(ctx, label, n, fn) {
  const count = quick ? Math.min(4, n) : n;
  for (let i = 0; i < Math.min(count, 10); i++) await fn();
  const stop = measure(ctx.pid);
  const latencies = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    await fn();
    latencies.push(performance.now() - start);
  }
  const totals = stop();
  const group = (operations[label] ??= {});
  const store = (group[ctx.mode] ??= { runs: [], values: [] });
  store.runs.push({ ...totals, ms: stats(latencies) });
  store.values.push(...latencies);
}
async function ordinary(ctx) {
  const { room, extra } = ctx;
  const get = (path) => () => api(ctx, path);
  const run = (label, fn, count = 160) => timed(ctx, label, count, fn);
  await run("status", get("/api/status"));
  await run("me", get("/api/me"));
  await run("roomList", get("/api/rooms"));
  await run("room", get(room));
  await run("characters", get(room + "/characters"));
  await run("tableList", get(room + "/tables"), 40);
  await run("postChat", () => api(ctx, room + "/messages", { body: "A short chat message" }));
  await run("history", get(room + "/messages"));
  const setPhysics = (enabled) => api(ctx, room, { dice3dEnabled: enabled }, ctx.gm, "PATCH");
  await setPhysics(false);
  await run("roll", async () => {
    const result = await api(ctx, room + "/rolls", { expression: "3d6+2" });
    assert.equal(result.diceAnimations.length, 0);
  });
  for (const [i, path] of extra.entries()) {
    await run("extra" + (i + 1) + "Room", get(path), 80);
    await run("extra" + (i + 1) + "Roster", get(path + "/characters"), 80);
    await run("extra" + (i + 1) + "Tables", get(path + "/tables"), 40);
  }
  await run("login", () => api(ctx, "/api/login", { username: "GameMaster", password: "example-bench-password" }), 6);
  await setPhysics(true);
}
async function physical(ctx) {
  for (const expression of ["1d20", "3d6"]) {
    await timed(ctx, expression, ctx.mode === "embedded" ? 30 : 80, async () => {
      const result = await api(ctx, ctx.room + "/rolls", { expression });
      assert.equal(result.diceAnimations.length, 1);
      assert(result.diceAnimations[0].physics.frames.length > 1);
    });
  }
}
async function editor(ctx) {
  await timed(ctx, "editorTags", 60, () => api(ctx, "/api/table-tags"));
  await timed(ctx, "editorSets", 60, () => api(ctx, "/api/table-sets"));
}
function startup(label, ctx) {
  const service = (services[label] ??= {});
  const samples = (service[ctx.mode] ??= { readyMs: [], idleRssMiB: [], readyCpuMs: [] });
  samples.readyMs.push(ctx.readyMs);
  samples.idleRssMiB.push(ctx.idle.rssMiB);
  samples.readyCpuMs.push(ctx.ready.cpuMs);
}

await withSeed(
  "HTTP, physics and editor",
  async (seed) => {
    for (const [label, fn] of [
      ["game", ordinary],
      ["editor", editor]
    ]) {
      for (let i = 0; i < trials; i++)
        for (const mode of order) {
          console.error(label, "pair", i + 1, mode);
          await withHost(
            seed,
            mode,
            async (ctx) => {
              startup(label, ctx);
              if (i < repeats) await fn(ctx);
            },
            { tables: label === "editor" }
          );
        }
      for (const mode of modes) {
        for (const [key, values] of Object.entries(services[label][mode])) services[label][mode][key] = stats(values);
      }
    }
    for (const mode of paired([...modes, "embedded"])) {
      console.error("Physical rolls", mode);
      await withHost(seed, mode, physical);
    }
  },
  { extraSystems: true }
);
for (const implementations of Object.values(operations)) {
  for (const impl of Object.values(implementations)) {
    impl.ms = stats(impl.values);
    impl.cpuMsPerRequest =
      Math.round((1000 * impl.runs.reduce((acc, r) => acc + r.cpuMs, 0)) / impl.values.length) / 1000;
    delete impl.values;
  }
}
await report("Server benchmark", { order, trials, repeats, services, operations });
