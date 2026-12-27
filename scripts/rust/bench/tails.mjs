// Follow up the pooled outliers in ordinary game requests. Interleave short
// blocks across scenarios, rotate the first block and reverse process order
// every round. Preserve every sample in the totals, including cold spikes.
import { api, withSeed, withHost, measure, quick, report, stats, round } from "./common.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";

const size = quick ? 5 : 50;
const blocks = quick ? 1 : 20;
const order = quick ? ["node", "rust"] : ["node", "rust", "rust", "node", "node", "rust", "rust", "node"];
const results = {};
function describe(ms) {
  return {
    ...stats(ms),
    exceedances: Object.fromEntries([5, 10, 25, 50, 100].map((n) => [n, ms.filter((x) => x > n).length]))
  };
}
let index = 0;
async function measureRequests(ctx) {
  const jobs = [
    [
      "postChat",
      async () => {
        const { message } = await api(ctx, ctx.room + "/messages", { body: "A short chat message" });
        assert.equal(message.kind, "chat");
      }
    ],
    ...[ctx.room, ...ctx.extra].map((room, i) => [
      i ? "extra" + i + "Tables" : "tableList",
      async () => {
        const { sets } = await api(ctx, room + "/tables");
        assert(sets.length > 0);
      }
    ])
  ];
  const warm = quick ? 1 : 10;
  for (const [, run] of jobs) for (let n = 0; n < warm; n++) await run();
  const trial = {};
  for (let k = 0; k < blocks; k++) {
    for (let j = 0; j < jobs.length; j++) {
      const [label, request] = jobs[(index + k + j) % jobs.length];
      const current = (trial[label] ??= { values: [], cpu: 0 });
      const stop = measure(ctx.pid);
      for (let n = 0; n < size; n++) {
        const before = performance.now();
        await request();
        current.values.push(performance.now() - before);
      }
      current.cpu += stop().cpuMs;
    }
  }
  for (const [label, { values, cpu }] of Object.entries(trial)) {
    const both = (results[label] ??= {});
    const aggregate = (both[ctx.mode] ??= { runs: [], values: [] });
    aggregate.runs.push({ ms: describe(values), cpuMs: cpu });
    aggregate.values.push(...values);
  }
  await ctx.server.stop();
  const db = new DatabaseSync(path.join(ctx.dataDir, "devils-toys.sqlite"), { readOnly: true });
  try {
    const { count } = db
      .prepare("SELECT count(*) AS count FROM messages WHERE body=? AND room_id=?")
      .get("A short chat message", Number(ctx.room.split("/").at(-1)));
    assert.equal(count, warm + size * blocks, "An acknowledged write did not persist");
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally {
    db.close();
  }
}
await withSeed(
  "interleaved reads and writes",
  async (seed) => {
    for (const mode of order) {
      console.error("mixed round", index + 1, mode);
      await withHost(seed, mode, measureRequests);
      index++;
    }
  },
  { extraSystems: true }
);
for (const group of Object.values(results))
  for (const impl of Object.values(group)) {
    impl.ms = describe(impl.values);
    impl.cpuMsPerRequest = round(impl.runs.reduce((s, r) => s + r.cpuMs, 0) / impl.values.length);
    delete impl.values;
  }
await report("Interleaved latency comparison", { size, blocks, order, operations: results });
