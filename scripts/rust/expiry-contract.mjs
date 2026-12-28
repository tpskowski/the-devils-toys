// Deliberately run against the real three-minute lifetime on each server.
// Check private and public WebSocket audiences without assuming an order
// between the three independent timers when maintenance ends.
import { compare } from "./core-cases.mjs";
import { order, table } from "./matching-cases.mjs";
import assert from "node:assert/strict";
await compare("matching expiry", async (ctx) => {
  const { room, step, save, gm, player, ally, get, post, pc, patch, connect, waitFor, sleep, group, prefix, state } =
    ctx;
  const { send, pending, keep, panel } = table(ctx);
  const id = await pc(player, "Lead");
  patch(id, { gritLost: 0, adrenaline: 1, nerves: 3, shoot: 3 });
  step("timed chase");
  await post(group + "/core-chase", {
    type: "start",
    name: "Street",
    need: 12,
    revealNeed: false,
    heroes: [id],
    speedModifier: 1,
    hotBoxes: [3, 6, 9],
    eraseAtZero: true
  });
  const { chase } = await panel();
  const logs = await Promise.all([gm, player, ally].map(async (u) => (await connect(u.cookie, room)).events));
  const publicRoll = await send(order(id, {}, { chaseId: chase.id, chaseActionTurn: chase.actionTurn }));
  state({ "$director.core.active-chase": [] });
  const basic = { count: 5, matchingPool: { turn: "reaction", difficulty: "critical" } };
  const secret = await send({ ...basic, private: true }, 201, ally);
  const invisible = await send({ ...basic, invisible: true }, 201, gm);
  const changed = (log) => log.filter((e) => e.type === "matching-rolls-changed");
  const audience = [[publicRoll, secret, invisible], [publicRoll], [publicRoll, secret]];
  await Promise.all(
    audience.map((rolls, i) => waitFor(logs[i], () => changed(logs[i]).length >= rolls.length, "pending rolls"))
  );
  const lengths = () => logs.map((log) => changed(log).length);
  save("pending socket audience", lengths());
  assert.deepEqual(lengths(), [3, 1, 2]);
  assert.deepEqual(
    (await Promise.all([gm, player, ally].map(pending))).map((v) => v.length),
    [3, 1, 2]
  );
  const expires = publicRoll.matchingProgress.expiresAt;
  assert(Math.abs(expires - Date.now() - 180000) < 10000);
  step("expiry during maintenance");
  const last = Math.max(...[publicRoll, secret, invisible].map((r) => r.matchingProgress.expiresAt));
  const pause = (enabled) => ctx.action("PUT", "/api/management/maintenance", { enabled });
  await sleep(Math.max(0, expires - Date.now() - 8000));
  await pause(true);
  await sleep(Math.max(0, last - Date.now() + 1800));
  assert.deepEqual(lengths(), [3, 1, 2]);
  assert.equal((await get(prefix + "/messages")).messages.filter((m) => m.keptMatchingResult?.automatic).length, 0);
  await pause(false);
  step("automatic expiry after service resumes");
  // Node rechecks each expired roll once a second while paused. The last
  // issued roll may close first. Require every expected notification on
  // every socket before checking counts and persisted history.
  await Promise.all(
    audience.flatMap((rolls, i) =>
      rolls.map((roll) =>
        waitFor(
          logs[i],
          (event) => event.type === "matching-rolls-changed" && event.closedToken === roll.matchingProgress.nextToken,
          "roll expiry for audience " + i,
          { timeoutMs: 15000 }
        )
      )
    )
  );
  await sleep(200);
  assert(Date.now() >= expires);
  assert.deepEqual(lengths(), [6, 2, 4]);
  for (const [i, expected] of audience.entries()) {
    const automatic = logs[i].map((e) => e.message).filter((m) => m?.keptMatchingResult?.automatic);
    assert.equal(automatic.length, expected.length);
    for (const v of expected) {
      const found = automatic.find((m) => m.accountId === v.message.accountId);
      assert(found?.detail.startsWith("Automatically kept after 180 seconds"));
      assert.deepEqual(found.keptMatchingResult.pool, v.matchingProgress.pool);
      if (v === publicRoll) assert.equal(found.keptMatchingResult.notes, "The chase turn changed.");
      else assert.equal(found.keptMatchingResult.notes, "");
    }
    save("expired " + i, automatic.map((m) => m.accountId).sort());
  }
  save("pending empty", await pending(gm));
  save("stale", await keep(publicRoll, {}, 409));
  const history = await get(prefix + "/messages", player);
  assert.equal(history.messages.filter((m) => m.keptMatchingResult?.automatic).length, 1);
  assert.equal(
    (await get(prefix + "/private-rolls")).rolls.filter((m) => m.result.keptMatchingResult?.automatic).length,
    2
  );
});
