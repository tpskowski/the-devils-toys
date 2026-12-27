import { compare } from "./core-cases.mjs";
import { order, table, verify } from "./matching-cases.mjs";
import assert from "node:assert/strict";
import { assessCoreDifficulty, CORE_DIFFICULTIES } from "../../shared/src/index.ts";
await compare("matching", async (ctx) => {
  const { db, step, save, gm, player, ally, pc, sheet, patch, enable, token, native } = ctx;
  const { pending, send, keep, protect, panel } = table(ctx);
  const id = await pc(player, "Lead");
  patch(id, {
    focus: 3,
    heal: 2,
    nerves: 3,
    shoot: 3,
    nervous: true,
    distracted: true,
    broken: true,
    adrenaline: 6,
    gritLost: 0,
    inventory: ["Coin", "Key"]
  });
  const rollerId = player.account.id;
  const simple = { count: 3, matchingPool: { turn: "action" } };
  step("reject invalid requests");
  save("panel", await panel());
  save("empty", await pending());
  for (const [label, body] of Object.entries({
    small: { ...simple, count: 1 },
    large: { ...simple, count: 10 },
    mix: { ...simple, expression: "d6" },
    missing: { matchingPool: simple.matchingPool },
    bad: { ...simple, matchingPool: { turn: "bad" } },
    target: { ...simple, matchingPool: { turn: "action", targetId: 5 } },
    count: { ...order(id), count: 2 },
    attribute: order(id, { attribute: "unknown" }),
    skill: order(id, { skill: "other" }),
    duplicate: order(id, {
      adrenaline: { dice: 1, expected: 6, clearDistracted: false, requestId: token() },
      sacrifice: { index: 0, label: "Coin", requestId: token() }
    }),
    wrong: order(id, { adrenaline: { dice: 0, expected: 6, clearDistracted: true, requestId: token() } })
  }))
    save(label, await send(body, 400));
  save("invisible", await send({ ...simple, invisible: true }, 403));
  save("inactive", await send(order(999), 409));
  save("stale gear", await send(order(id, { sacrifice: { index: 9, label: "Key", requestId: token() } }), 409));
  save("no token", await keep(token(), {}, 409));
  save("no protection", await protect(token(), {}, 409));
  save("lost", await send({ matchingFollowUp: { token: token(), move: "free-reroll" } }, 409));
  step("manual privacy");
  for (const [name, body, u] of [
    ["secret", { private: true }, player],
    ["gm", { private: true }, gm],
    ["hidden", { invisible: true }, gm],
    ["ordinary", {}, player]
  ]) {
    const v = await send({ ...simple, ...body }, 201, u);
    const p = verify(v, 3);
    assert.equal(v.private, !!(body.private || body.invisible));
    const views = await Promise.all([player, ally, gm].map((a) => pending(a)));
    const visible = views.map((v) => v.length);
    assert.deepEqual(visible, u === gm ? [0, 0, 1] : body.private ? [1, 0, 1] : [1, 1, 1]);
    save(name + " audience", visible);
    const r = views[2][0];
    assert.equal(r.token, p.nextToken);
    assert.equal(r.accountId, u.account.id);
    assert.deepEqual(r.pool, p.pool);
    assert.deepEqual(r.moves, p.moves);
    assert.equal(r.displayName, v.message.displayName);
    assert.equal(r.turn, "action");
    save(name + " lock", await send(simple, 409, u));
    save(name + " unauthorized", await keep(v, { rollerId: u.account.id }, 403, ally));
    save(name + " stale", await keep(v, { rollerId: u.account.id, token: token() }, 409, gm));
    save(name + " damage", await keep(v, { applyDanger: true }, 400, u));
    save(name + " loss", await keep(v, { supportingLoss: true }, 400, u));
    save(name + " attack", await keep(v, { applyAttack: true }, 400, u));
    save(name + " hit", await keep(v, { attackHitLimit: 1 }, 400, u));
    save(name + " cover", await keep(v, { coverMove: { level: "total", recipients: [id] } }, 400, u));
    save(name + " energy", await keep(v, { damageControl: 1 }, 400, u));
    save(name + " reload", await keep(v, { punchReload: true }, 400, u));
    const k = await keep(v, { rollerId: u.account.id }, 200, gm);
    assert.deepEqual(k.message.keptMatchingResult, {
      ...v.roll.matchingPool,
      pool: p.pool,
      turn: "action",
      gamble: false,
      automatic: false,
      notes: ""
    });
    assert.equal(k.message.accountId, u.account.id);
    assert.equal(k.message.detail, p.label);
    assert.equal(k.message.body, "Kept roll → " + p.label);
    save(name + " used", await keep(v, {}, 409, u));
  }
  step("spending");
  const requestId = token();
  const spend = order(
    id,
    {
      attribute: "focus",
      skill: "heal",
      adrenaline: { expected: 6, dice: 1, clearDistracted: true, requestId },
      sacrifice: { index: 1, label: "Key", requestId },
      reckless: true
    },
    { difficulty: "critical", dangerous: true }
  );
  const v = await send(spend);
  verify(v, 7);
  assert.equal(sheet(id).adrenaline, 3);
  assert.equal(sheet(id).distracted, false);
  assert.deepEqual(sheet(id).inventory, ["Coin", ""]);
  assert(v.roll.detail.includes("Conditions: Broken"));
  assert(v.roll.detail.includes("Spent 2 Adrenaline"));
  assert(v.roll.detail.includes("Sacrificed Key"));
  const { diceAnimations, ...receipt } = v;
  assert.deepEqual(await send(spend, 200), receipt);
  save("duplicate id", await send({ ...spend, private: true }, 409));
  save("difficulty", await keep(v, { difficulty: "basic" }, 400));
  save("spent", sheet(id));
  if (native) {
    db.exec("CREATE TRIGGER refuse_commit BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'stop'); END;");
    await keep(v, { useDefaults: true }, 500);
    assert.equal((await pending())[0].token, v.matchingProgress.nextToken);
    db.exec("DROP TRIGGER refuse_commit");
    assert.equal(sheet(id).gritLost, 0);
  }
  await keep(v);
  assert.deepEqual(await send(spend, 200), receipt);
  assert.equal((await pending()).length, 0);
  save("after keep", sheet(id));
  step("random roll replay");
  const kinds = new Set();
  for (let i = 0; i < 64; i++) {
    const count = 2 + (i % 8);
    const difficulty = CORE_DIFFICULTIES[i % CORE_DIFFICULTIES.length];
    let r = await send({
      count,
      matchingPool: { turn: "reaction", difficulty, gamble: true, dangerous: true }
    });
    let p = verify(r, count);
    const next = { token: p.nextToken, move: "all-in" };
    await send({ matchingFollowUp: next }, 400);
    await send({ matchingFollowUp: { ...next, rollerId } }, 403, ally);
    await send({ matchingFollowUp: { token: p.nextToken, move: "reroll" } }, 400);
    while (p.moves.length) {
      const move = p.moves.includes("reroll") && i % 2 ? "reroll" : p.moves.at(-1);
      kinds.add(move);
      const follow = {
        token: p.nextToken,
        move,
        rollerId,
        ...(move === "reroll" ? { riskFace: p.successes[0].face } : {})
      };
      const before = r;
      r = await send({ matchingFollowUp: follow }, 201, i % 3 ? player : gm);
      p = verify(r, count, before, follow);
      await keep(before, {}, 409);
      assert.equal((await pending())[0].token, p.nextToken);
    }
    const k = await keep(r);
    const check = assessCoreDifficulty(r.roll.matchingPool, difficulty);
    assert.deepEqual(k.assessment, check);
    assert.deepEqual(k.message.keptMatchingResult.assessment, check);
    assert.deepEqual(k.message.keptMatchingResult.remaining, check.remaining);
    assert.equal(k.message.body, "Kept roll → " + check.label);
  }
  assert(kinds.has("free-reroll") && kinds.has("reroll"));
  step("racing keeps");
  const fresh = await send(simple);
  const results = await Promise.all(
    [player, gm].map((u) =>
      fetch(ctx.base + ctx.prefix + "/rolls/keep", {
        method: "POST",
        headers: u.headers,
        body: JSON.stringify({ token: fresh.matchingProgress.nextToken, rollerId })
      })
    )
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  step("3D held dice");
  enable(true);
  let held = false;
  for (let i = 0; i < 24 && !held; i++) {
    let r = await send({ count: 6, matchingPool: { turn: "action" } });
    const p = verify(r, 6);
    assert.equal(r.diceAnimations.length, 1);
    if (p.successes.length && p.moves.length) {
      const follow = { token: p.nextToken, move: "free-reroll" };
      const before = r;
      r = await send({ matchingFollowUp: follow });
      verify(r, 6, before, follow);
      held = true;
    }
    await keep(r);
  }
  assert(held);
  save("done", await pending());
});
