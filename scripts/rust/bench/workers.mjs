// Compare the unmodified Node worker with and without reuse. The Rust
// comparison uses persistent CLI processes. Timing covers each message and
// JSON conversion, separately from HTTP, game actions and SQLite.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { Quaternion } from "cannon-es";
import { settledDieFace } from "../../../shared/src/dice-physics.ts";
import { binary, quick, reference, report, round, stats } from "./common.mjs";

const worker = path.join(reference, "server/dist/dice-physics-worker.js");
const makeWorker = () => new Worker(worker, { execArgv: [] });
function nodeLane(reuse) {
  const idle = reuse ? makeWorker() : null;
  return {
    async ask(dice) {
      const w = idle ?? makeWorker();
      try {
        const reply = once(w, "message", { signal: AbortSignal.timeout(15000) });
        w.postMessage({ dice });
        const [msg] = await reply;
        // Account for sending the poses over the wire too. JSON also turns
        // negative zero into the value clients actually observe.
        return JSON.parse(JSON.stringify(msg));
      } finally {
        // As in the shipped host, a fresh worker is terminated asynchronously.
        if (!reuse) void w.terminate();
      }
    },
    close: () => idle?.terminate()
  };
}
function rustLane() {
  const child = spawn(binary, ["physics", "native"], { stdio: ["pipe", "pipe", "inherit"] });
  const done = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return {
    async ask(dice) {
      // Leave the fixture seed unset. Both servers must pay the cost of
      // their normal OS-backed random draws in the timing comparison.
      child.stdin.write(JSON.stringify({ dice }) + "\n");
      const line = await lines.next();
      assert(!line.done, "Native service stopped");
      const { value, error } = JSON.parse(line.value);
      return { result: value, error };
    },
    async close() {
      child.stdin.end();
      assert.equal((await done)[0], 0);
    }
  };
}
function check(dice, msg) {
  if (msg.error) {
    assert.match(msg.error, /settle|timed out/);
    return false;
  }
  const { faces, replay } = msg.result;
  assert.equal(faces.length, dice.length);
  assert(replay.frames.length >= 2 && replay.frames.length <= 602);
  const last = replay.frames.at(-1);
  assert.equal(last.length, 7 * dice.length);
  for (const [i, die] of dice.entries()) {
    const q = new Quaternion(...last.slice(7 * i + 3, 7 * i + 7));
    assert.equal(settledDieFace(die, q), faces[i], "Replay disagrees with result");
  }
  return true;
}

const results = [];
const order = ["fresh", "pooled", "native"];
for (const [count, shape] of [
  [1, 20],
  [3, 6],
  [20, 20]
]) {
  const dice = Array.from({ length: count }, () => ({
    shape,
    definition: "d" + shape,
    face: 0,
    value: 1,
    kept: true,
    group: 0
  }));
  for (const concurrent of [1, 2]) {
    const expression = count + "d" + shape;
    const rounds = quick ? 2 : count === 20 ? 12 : 40;
    const warm = quick ? 1 : count === 20 ? 4 : 10;
    const trials = [];
    const all = Object.fromEntries(order.map((mode) => [mode, []]));
    for (const block of quick ? [0] : [0, 1]) {
      for (const mode of block ? [...order].reverse() : order) {
        const lanes = Array.from({ length: concurrent }, () =>
          mode === "native" ? rustLane() : nodeLane(mode === "pooled")
        );
        const ms = [];
        let failures = 0;
        let elapsed = 0;
        try {
          // Each round starts one request per lane. Wait for both before
          // the next round. Check poses outside the timed part.
          for (let i = -warm; i < rounds; i++) {
            const start = performance.now();
            const replies = await Promise.all(
              lanes.map(async (lane) => {
                const sent = performance.now();
                const data = await lane.ask(dice);
                return { data, duration: performance.now() - sent };
              })
            );
            if (i >= 0) elapsed += performance.now() - start;
            for (const { data, duration } of replies) {
              const ok = check(dice, data);
              if (i < 0) continue;
              if (!ok) failures++;
              ms.push(duration);
            }
          }
        } finally {
          await Promise.all(lanes.map((lane) => lane.close()));
        }
        trials.push({ block, mode, failures, wallMs: round(elapsed), ms: stats(ms) });
        all[mode].push(...ms);
        console.error(expression, concurrent, mode, ms.length, "throws,", failures, "unsettled");
      }
    }
    const summary = Object.fromEntries(
      order.map((mode) => {
        const runs = trials.filter((r) => r.mode === mode);
        const failures = runs.reduce((n, r) => n + r.failures, 0);
        const seconds = runs.reduce((n, r) => n + r.wallMs, 0) / 1000;
        const verified = all[mode].length - failures;
        assert(verified > 0, "No verified throws for " + mode);
        return [
          mode,
          { ms: stats(all[mode]), failures, verifiedFaces: verified * count, perSecond: round(verified / seconds) }
        ];
      })
    );
    results.push({ expression, concurrent, warmupsPerLane: warm, trials, summary });
  }
}
await report("Physics worker comparison", { draws: "live", results });
