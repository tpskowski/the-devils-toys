import { compare } from "./core-cases.mjs";
import { order, table, verify } from "./matching-cases.mjs";
import { chaseActionChange, chaseSpeedChange, coreConditionFields } from "../../shared/src/index.ts";
import assert from "node:assert/strict";
await compare("pursuit", async (ctx) => {
  const { step, save, player, ally, db, patch, sheet, native, pc, post, room, group, state, mission } = ctx;
  const { send, keep, panel, pending } = table(ctx);
  const a = await pc(player, "First"),
    b = await pc(ally, "Second");
  const attributes = {
    focus: 3,
    fix: 3,
    streetwise: 3,
    nerves: 3,
    shoot: 3,
    cool: 3,
    dexterity: 3,
    endure: 3,
    gritLost: 1,
    adrenaline: 3,
    spotlight: 2
  };
  for (const id of [a, b]) patch(id, attributes);
  const rideId = db
    .prepare("INSERT INTO group_assets(room_id,kind,name,sheet_json) VALUES(?,'ride','Truck',?)")
    .run(room, JSON.stringify({ $profile: "core", speed: 3, "armor-capacity": 3, "armor-lost": 0 })).lastInsertRowid;
  const route = group + "/core-chase";
  const key = "$director.core.active-chase";
  const start = {
    type: "start",
    name: "Pursuit",
    need: 12,
    revealNeed: false,
    heroes: [a, b],
    speedModifier: 1,
    hotBoxes: [3, 6, 9],
    eraseAtZero: true,
    rideId,
    driverId: a
  };
  await post(route, start);
  const scene = () => mission()[key][0];
  const cmd = (b) => post(route, { ...b, chaseId: scene().id, version: scene().version });
  const normalize = (v) =>
    JSON.parse(JSON.stringify(v, (k, v) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? "uuid" : v)));
  const baseline = scene();
  const reset = (extra = {}) => state({ [key]: [{ ...baseline, ...extra }] });
  const build = async (user = player, extra = {}) => {
    const { chase } = await panel(user);
    const { id, turn, actionTurn, special } = chase;
    return order(
      user === player ? a : b,
      { attribute: special?.attribute ?? "nerves", skill: special?.skill ?? "shoot", ...extra },
      { chaseId: id, turn, chaseActionTurn: actionTurn, chaseSpecialId: special?.id }
    );
  };
  step("action");
  save("begin", normalize(await panel()));
  const request = await build(player, { modifier: -3 });
  save("secret", await send({ ...request, private: true }, 400));
  save("outdated", await send({ ...request, matchingPool: { ...request.matchingPool, chaseActionTurn: 9 } }, 409));
  const action = await send(request);
  verify(action, 3);
  save("difficulty", await keep(action, { difficulty: "critical" }, 400));
  reset({ rides: [{ ...baseline.rides[0], driverId: b }] });
  save("driver changed", await keep(action, {}, 409));
  reset({ actionTurn: 2 });
  save("turn changed", await keep(action, {}, 409));
  reset();
  if (native) {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'stop'); END;");
    await keep(action, {}, 500);
    db.exec("DROP TRIGGER stop");
    assert.deepEqual(scene(), baseline);
  }
  const applied = await keep(action);
  const change = chaseActionChange(action.roll.matchingPool);
  const speed = chaseSpeedChange(4, 0, change, true).speed;
  assert.equal(scene().speed, speed);
  assert(applied.message.detail.includes("Chase Speed: " + speed));
  assert.equal((await panel()).chase, undefined);
  await cmd({ type: "advance" });
  step("reaction");
  const react = await send(await build(player, { modifier: -20 }));
  const p = verify(react, 2);
  assert.equal(p.assessment.difficulty, "critical");
  const checked = await keep(react);
  assert.equal(checked.loss.after, 4);
  assert.equal(scene().speed, speed - 1);
  assert.equal(
    JSON.parse(db.prepare("SELECT sheet_json FROM group_assets WHERE id=?").get(rideId).sheet_json)["armor-lost"],
    1
  );
  const passenger = await send(await build(ally, { modifier: -20 }), 201, ally);
  await keep(passenger, {}, 200, ally);
  assert.equal(sheet(b).gritLost, 4);
  await cmd({ type: "advance" });
  assert.equal(scene().actionTurn, 2);
  step("high speed and full throttle");
  reset({ speed: 6, highSpeed: true });
  patch(a, { ...attributes, nervous: true, feats: ["Full Throttle"] });
  const high = await panel();
  save("high", normalize(high));
  assert(high.chase.ignoresNervous && high.chase.gamble);
  const risky = await send(await build(player, { modifier: -3 }));
  const risk = verify(risky, 3);
  await keep(risky);
  assert.equal(sheet(a).gritLost, 1 + risk.snakeEyes);
  for (const action of ["obstacle", "jay-walker", "rush-hour", "scramble", "malfunction"]) {
    step("special " + action);
    reset({ adrenaline: 6, reactionPenalties: { [a]: 1 } });
    db.prepare("UPDATE group_assets SET sheet_json=json_set(sheet_json,'$.armor-lost',0) WHERE id=?").run(rideId);
    patch(a, { ...attributes, nervous: false, confused: false, feats: [] });
    await cmd({ type: "special", action, rideId, ...(action === "malfunction" ? { heroId: a } : {}) });
    const special = (await panel()).chase;
    assert.equal(special.turn, "reaction");
    save("special " + action, normalize(special));
    const choice = await build(player, { modifier: -20 });
    save(
      "skill " + action,
      await send(
        { ...choice, matchingPool: { ...choice.matchingPool, hero: { ...choice.matchingPool.hero, skill: "shoot" } } },
        400
      )
    );
    const r = await send(choice);
    const p = verify(r, 2);
    assert.equal(p.chase.special, special.special.label);
    const before = scene();
    reset({ ...before, special: undefined });
    save("interrupted " + action, await keep(r, {}, 409));
    reset(before);
    const kept = await keep(r);
    assert(kept.message.detail.includes("Reaction failed."));
    assert.equal(scene().reactionPenalties[a], undefined);
    assert(!scene().special?.heroes.includes(a));
    if (action === "jay-walker") assert(sheet(a).nervous);
    if (action === "scramble")
      assert.equal(
        sheet(a).confused,
        coreConditionFields(ctx.def.characterSheet).some((f) => f.key === "confused")
      );
    save("outcome " + action, kept.message.keptMatchingResult.notes);
  }
  save("empty", await pending());
});
