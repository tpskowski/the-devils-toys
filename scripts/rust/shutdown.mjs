// Stop both services while short requests finish and a second browser
// has gone away during a transfer. The backup boundary must be finite.
import assert from "node:assert/strict";
import { request } from "node:http";
import { once } from "node:events";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runSmoke } from "../harness.mjs";

const binary = path.resolve(process.argv[2]);
process.env.DEVILS_TEST_GAME_BIN = binary;
process.env.DEVILS_TEST_TABLES_BIN = binary;
const username = "ClosingTime";
const password = "example-shutdown-password";
const body = JSON.stringify({ username, password });
await runSmoke(
  "Native shutdown and restart",
  async ({ base, tablesBase, setup, sleep, restartServers, dataDir }) => {
    await setup(username, password);
    const pending = [];
    async function pause(url) {
      const req = request(url + "/api/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          expect: "100-continue"
        }
      });
      pending.push(req);
      const result = new Promise((resolve) => {
        req.once("error", () => resolve(null));
        req.once("response", (res) => {
          res.resume();
          res.once("end", () => resolve(res.statusCode));
          res.once("error", () => resolve(null));
        });
      });
      const ready = once(req, "continue", { signal: AbortSignal.timeout(5000) });
      req.flushHeaders();
      await ready;
      req.write(body.slice(0, 5));
      return { finish: () => req.end(body.slice(5)), result };
    }
    let timer;
    let restart;
    try {
      const [normal, ...abandoned] = await Promise.all([pause(base), pause(base), pause(tablesBase)]);
      restart = restartServers();
      await sleep(150);
      normal.finish();
      const completed = await Promise.race([
        restart.then(() => true),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(false), 10000);
        })
      ]);
      assert(completed, "A paused HTTP body blocked shutdown");
      assert.equal(await normal.result, 200, "Server interrupted a short request");
      for (const transfer of abandoned) assert.notEqual(await transfer.result, 200);
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"), { readOnly: true });
      try {
        assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
        assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
        assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 2);
      } finally {
        db.close();
      }
    } finally {
      clearTimeout(timer);
      for (const req of pending) req.destroy();
      await restart;
    }
  },
  { withTablesServer: true }
);
