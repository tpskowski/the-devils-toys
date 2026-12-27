import { compare } from "./core-cases.mjs";
import { fight } from "./combat-cases.mjs";
import { order, table, verify } from "./matching-cases.mjs";
import assert from "node:assert/strict";
// Simultaneous decisions, a disconnected player returning to the room, and
// a mutation during a throw. Use Cannon for the longer in-flight window.
await compare("decision races", async (ctx) => {
  const {
    step,
    save,
    player,
    ally,
    gm,
    token,
    db,
    patch,
    sheet,
    native,
    enable,
    connect,
    waitFor,
    room,
    sleep,
    base,
    prefix,
    get
  } = ctx;
  const { a, target, turn } = await fight(ctx);
  const { send, keep, panel, pending, roll } = table(ctx);
  const request = (body) => fetch(base + roll, { method: "POST", headers: player.headers, body: JSON.stringify(body) });
  const count = () => db.prepare("SELECT count(*) AS n FROM core_roll_spends").get().n;
  step("first request");
  const before = await connect(player.cookie, room);
  const requestId = token();
  const spend = { adrenaline: { expected: 5, dice: 1, requestId, clearDistracted: false } };
  const b = order(a, spend, { targetId: target });
  enable(true);
  const calls = await Promise.all([request(b), request(b)]);
  save("spend statuses", calls.map((v) => v.status).sort());
  assert.deepEqual(calls.map((v) => v.status).sort(), [200, 201]);
  const [receipt, full] = await Promise.all([
    calls.find((v) => v.status === 200).json(),
    calls.find((v) => v.status === 201).json()
  ]);
  assert.equal(count(), 1);
  assert.equal(sheet(a).adrenaline, 4);
  assert.equal(receipt.matchingProgress.nextToken, full.matchingProgress.nextToken);
  save(
    "request",
    db.prepare("SELECT request_json FROM core_roll_spends WHERE request_id=?").get(requestId).request_json
  );
  await waitFor(before.events, "matching-rolls-changed");
  before.socket.close();
  step("rejoin");
  const restored = await connect(player.cookie, room);
  assert.equal((await pending())[0].token, receipt.matchingProgress.nextToken);
  await keep(receipt);
  await waitFor(restored.events, (e) => e.closedToken === receipt.matchingProgress.nextToken);
  save("restored", await pending());
  step("same continuation twice");
  let initial;
  enable(false);
  for (let i = 0; i < 20; i++) {
    initial = await send({ count: 4, matchingPool: { turn: "reaction" } });
    if (initial.matchingProgress.moves.length) break;
    await keep(initial);
  }
  assert(initial.matchingProgress.moves.length);
  enable(true);
  const follow = { token: initial.matchingProgress.nextToken, move: "free-reroll" };
  const race = await Promise.all([request({ matchingFollowUp: follow }), request({ matchingFollowUp: follow })]);
  save("reroll statuses", race.map((v) => v.status).sort());
  assert.deepEqual(race.map((v) => v.status).sort(), [201, 409]);
  const current = await race.find((v) => v.ok).json();
  const p = current.matchingProgress;
  assert.notEqual(p.nextToken, follow.token);
  assert.equal((await pending())[0].token, p.nextToken);
  await keep(current);
  step("private delegated");
  enable(false);
  const events = await Promise.all([player, gm, ally].map(async (u) => (await connect(u.cookie, room)).events));
  for (let i = 0; i < 20; i++) {
    initial = await send({ count: 3, matchingPool: { turn: "reaction" }, private: true });
    if (initial.matchingProgress.moves.length) break;
    await keep(initial);
  }
  await waitFor(events[0], "matching-rolls-changed");
  await sleep(60);
  for (const log of events) log.length = 0;
  const next = { token: initial.matchingProgress.nextToken, rollerId: player.account.id, move: "free-reroll" };
  const decision = await send({ matchingFollowUp: next }, 201, gm);
  verify(decision, 3, initial, next);
  await waitFor(events[0], (e) => e.closedToken === next.token);
  await keep(decision, { rollerId: player.account.id }, 200, gm);
  await waitFor(events[0], (e) => !!e.message?.keptMatchingResult);
  await sleep(60);
  const transcript = events.map((log) =>
    log
      .filter((e) => e.type === "message" || e.type === "matching-rolls-changed")
      .map((e) => (e.type === "message" ? (e.message.private ? "private" : "public") : e.type))
  );
  save("audience", transcript);
  assert.deepEqual(transcript[2], ["public"]);
  assert.equal(events[2].find((e) => e.message).message.body, "Rolled privately");
  assert.equal((await get(prefix + "/messages", ally)).messages.filter((v) => v.private).length, 0);
  if (native && process.env.DEVILS_TOYS_DICE_ENGINE === "cannon") {
    step("mid-roll changes");
    enable(true);
    const cost = { adrenaline: { expected: 4, dice: 1, requestId: token(), clearDistracted: false } };
    const stale = order(a, { ...cost, modifier: 10 }, { targetId: target });
    const mid = request(stale);
    await sleep(60);
    patch(a, { adrenaline: 3 });
    assert.equal((await mid).status, 409);
    assert.equal(sheet(a).adrenaline, 3);
    assert.equal(count(), 1);
    const round = request(order(a, { modifier: 10 }, { targetId: target }));
    await sleep(60);
    turn(-1);
    const res = await round;
    assert([400, 409].includes(res.status));
    assert.match((await res.json()).error, /changed/);
    assert.equal((await pending()).length, 0);
    assert.equal((await panel()).hero.combatCover.actionTurn, 1);
  }
});
