// Exercise play without file transfers, using the same connections and
// request schedule as the campaign test. Each physical roll must reach
// every connected tab once, with the same ID, total and frame count.
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { measure, quick, report, withHost, withSeed } from "./common.mjs";
import { activeTable } from "./live.mjs";

const order = quick ? ["node", "rust"] : ["node", "rust", "rust", "node"];
const durationMs = quick ? 3000 : 20000;
const results = [];
await withSeed(
  "Active room",
  async (seed) => {
    for (const mode of order) {
      await withHost(seed, mode, async (ctx) => {
        const end = await activeTable(ctx, { physical: true });
        const stop = measure(ctx.pid);
        await delay(durationMs);
        const live = await end();
        const run = { mode, ...stop(), live };
        if (mode === "rust") run.maxWaitingTasks = ctx.server.maxWaitingTasks();
        results.push(run);
        console.error(mode, live.rollMs.count, "rolls,", live.replays.deliveries, "replays,", live.failed, "failed");
      });
    }
  },
  {
    players: 10,
    prepare: async ({ h, gm, room }) => {
      await h.request(
        room,
        {
          method: "PATCH",
          headers: gm.headers,
          body: JSON.stringify({ dice3dEnabled: true })
        },
        204
      );
    }
  }
);
await report("Active room", { order, durationMs, results });
for (const { live } of results) {
  assert(live.rollMs.count > 0 && live.historyMs.count > 0);
  assert.equal(live.tabs, 22);
  assert.equal(live.failed + live.connectionsLost + live.pendingRequests + live.pongsMissing + live.echoesMissing, 0);
  assert.deepEqual(live.replays, {
    deliveries: live.rollMs.count * live.tabs,
    missing: 0,
    duplicates: 0,
    unexpected: 0,
    mismatched: 0
  });
}
