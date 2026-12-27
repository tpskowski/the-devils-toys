import { compare } from "./core-cases.mjs";
import { fight } from "./combat-cases.mjs";
import { order, table, verify } from "./matching-cases.mjs";
import { coreAttackGrit, coreSuccessValue, coreGritLoss } from "../../shared/src/index.ts";
import assert from "node:assert/strict";
await compare("arsenal", async (ctx) => {
  const { step, save, player, ally, gm, token, db, patch, sheet, native, pc } = ctx;
  const { a, b, target, turn, other, enemy, cover, encounter } = await fight(ctx);
  const { send, keep, panel, pending } = table(ctx);
  const director = await pc(gm, "Third");
  // GMs create unclaimed characters by default. Give the test Director an
  // active owned Hero so the response includes the attack details.
  db.prepare("UPDATE characters SET owner_account_id=?,pool_room_id=NULL WHERE id=?").run(gm.account.id, director);
  db.prepare("UPDATE memberships SET active_character_id=? WHERE room_id=? AND account_id=?").run(
    director,
    ctx.room,
    gm.account.id
  );
  patch(director, { nerves: 3, shoot: 3 });
  db.prepare(
    "INSERT INTO encounter_combatants(encounter_id,kind,character_id,name,side) VALUES(?,'character',?,'Third','party')"
  ).run(encounter, director);
  const dummy = enemy("Third enemy", { defense: "Impossible" });
  const names = ["Test pistol", "Burst", "Blast", "Stuck", "Pack"];
  const item = (traits, coreAmmo = { loaded: true, reserve: 2 }) => ({
    weapon: true,
    range: "Melee X Close +1 Medium +0 Long -2",
    traits,
    coreAmmo
  });
  const weapons = [
    item(["Accurate"]),
    item(["Rapid Fire"]),
    item(["Explosive", "Single Shot"], { shots: 5 }),
    item(["Jam"]),
    false
  ];
  const load = () => patch(a, { inventory: names, inventoryWeapons: weapons, adrenaline: 5, gritLost: 1 });
  const ref = (index, extra = {}) => ({ index, label: names[index], ...extra });
  const w = (i, extra = {}) => ref(i, { requestId: token(), ...extra });
  const fire = (shot, other = {}, targetId = target, extra = {}) =>
    order(a, { shot, ...other }, { targetId, ...extra });
  const ammo = (i) => sheet(a).inventoryWeapons[i].coreAmmo;
  load();
  step("invalid combinations");
  const row = await panel();
  save("weapon choices", row);
  assert.equal(row.hero.weapons.length, 4);
  assert.equal(row.hero.jamWeapons.length, 1);
  for (const [key, body] of Object.entries({
    invalid: fire(w(0, { range: "melee" })),
    incorrect: fire(w(0, { carefree: "two-handed", range: "close" })),
    second: fire(w(0, { second: ref(1) })),
    same: fire(w(0, { fullAutoRange: "medium", second: ref(0) })),
    single: fire(w(2, { fullAutoRange: "close" })),
    mix: fire(w(0), { skill: "drive" }),
    risky: fire(w(0), {}, target, { shootingRisk: { melee: [], nearby: [b] } }),
    melee: order(a, {}, { targetId: target, shootingRisk: { nearby: [], melee: [b] } }),
    wrongTurn: fire(w(0), {}, target, { turn: "reaction" }),
    twoRanges: fire(w(0, { range: "medium", fullAutoRange: "long" })),
    twoHands: fire(w(0, { carefree: "two-handed", fullAutoRange: "medium", second: ref(1) })),
    conflicting: fire(w(0), { aimWeapon: w(1) }),
    reaction: order(a, { reactionRequestId: token() })
  }))
    save(key, await send(body, 400));
  for (const [key, body] of Object.entries({
    changed: fire(w(0, { label: "Missing" })),
    missing: fire(w(4)),
    duplicate: fire(w(0), {}, target, { shootingRisk: { melee: [b, b], nearby: [] } }),
    exposed: fire(w(2), {}, target, { shootingRisk: { melee: [], nearby: [a] } }),
    aiming: fire(undefined, { aimWeapon: w(1) }),
    jam: fire(undefined, { jamWeapon: w(1) }),
    invalidCover: fire(undefined, { coveringFire: w(2, { range: "close" }) })
  }))
    save(key, await send(body, 409));
  step("aim");
  const aim = fire(undefined, { aimWeapon: w(0) });
  const receipt = await send(aim);
  assert(!receipt.matchingProgress);
  save("took aim", receipt);
  save("retry", await send(aim, 200));
  save("no second", await send(fire(w(0)), 409));
  save("no cover", await cover({}, 409));
  turn(1);
  save("waiting", await send(fire(w(0)), 409));
  turn(-1);
  save("ready", await panel());
  const shot = await send(fire(w(0, { range: "close" })));
  verify(shot, 7);
  assert(shot.roll.detail.includes("Accurate aim +1 die"));
  await keep(shot);
  assert.equal(ammo(0).loaded, shot.matchingProgress.successes.length > 0);
  assert.equal((await panel()).hero.aim.target, undefined);
  step("mag on miss");
  load();
  const miss = await send(fire(w(0), { modifier: -20 }, dummy));
  verify(miss, 2);
  assert(ammo(0).loaded);
  patch(a, { inventory: ["Changed", ...names.slice(1)] });
  save("stale gun", await keep(miss, {}, 409));
  load();
  const resolved = await keep(miss);
  assert.equal(ammo(0).loaded, false);
  assert(resolved.message.keptMatchingResult.notes.includes("Missed shot"));
  save("empty mag", await send(fire(w(0)), 409));
  step("full auto");
  load();
  const fast = fire(w(0, { range: "medium", fullAutoRange: "medium", second: ref(1) }));
  if (native) {
    db.exec("CREATE TRIGGER reject_spend BEFORE INSERT ON core_roll_spends BEGIN SELECT RAISE(ABORT,'reject'); END;");
    await send(fast, 500);
    db.exec("DROP TRIGGER reject_spend");
    assert(ammo(0).loaded && ammo(1).loaded);
    assert.equal((await pending()).length, 0);
  }
  const double = await send(fast);
  verify(double, 7);
  assert(!ammo(0).loaded && !ammo(1).loaded);
  assert(double.roll.detail.includes("Full Auto: +2 dice · Used 2 mags"));
  const { diceAnimations, ...replay } = double;
  assert.deepEqual(await send(fast, 200), replay);
  await keep(double);
  save("ammo", sheet(a));
  step("covering fire");
  load();
  const covering = fire(undefined, { coveringFire: w(1, { range: "medium" }) });
  save("covering fire", await send(covering));
  assert.equal(ammo(1).loaded, false);
  save("granted", await panel(ally));
  assert.equal((await panel(ally)).hero.coveringFire.reactionDice, 1);
  assert.equal((await panel()).hero.coveringFire.reactionDice, 1);
  turn(2);
  const react = (id, targetId) => order(id, { reactionRequestId: token() }, { turn: "reaction", targetId });
  const r = await send(react(b, target), 201, ally);
  verify(r, 7);
  await keep(r, {}, 200, ally);
  assert.equal((await panel(ally)).hero.coveringFire.reactionDice, 0);
  const relentless = await send(react(a, other));
  verify(relentless, 6);
  await keep(relentless);
  assert.equal((await panel()).hero.coveringFire.reactionDice, 0);
  turn(-2);
  step("total cover");
  await cover({ actionTurn: 2, level: "total" });
  save("full spent", await send(order(a, {}, { targetId: target }), 409));
  turn(3);
  const automatic = await send(react(a, target));
  assert.equal(automatic.roll.matchingPool.label, "Automatic success");
  assert(!automatic.matchingProgress);
  save("safe", automatic);
  turn(-3);
  await cover({ actionTurn: 3, level: "none" });
  step("shooting gamble");
  load();
  let eyes = false;
  for (let i = 0; i < 24 && !eyes; i++) {
    load();
    const blast = await send(fire(w(2, { range: "close" }), {}, target, { shootingRisk: { melee: [b], nearby: [b] } }));
    const p = verify(blast, 7);
    assert.equal(ammo(2).shots, 4);
    assert.equal(p.gamble, true);
    assert.deepEqual(p.shootingGamble, { melee: ["Second"], nearby: ["Second"] });
    if (p.snakeEyes) {
      eyes = true;
      patch(b, { "left-for-dead": true });
      save("not ally", await keep(blast, { applyGamble: true, applyShootingGamble: true }, 409));
      assert.equal(sheet(a).gritLost, 1);
      patch(b, { "left-for-dead": false });
      const v = await keep(blast, { applyGamble: true, applyShootingGamble: true });
      assert.deepEqual(v.loss, coreGritLoss(1, 5, p.snakeEyes));
      assert.equal(sheet(b).gritLost, 1 + p.snakeEyes);
    } else await keep(blast);
  }
  assert(eyes);
  step("jam");
  let jammed = false;
  for (let i = 0; i < 100 && !jammed; i++) {
    load();
    const id = token();
    const r = await send(
      fire(undefined, {
        jamWeapon: w(3, { requestId: id }),
        adrenaline: { requestId: id, dice: 1, expected: 5, clearDistracted: false }
      })
    );
    if (r.matchingProgress) {
      verify(r, 6);
      assert(r.roll.detail.includes("Jam check"));
      assert.equal(sheet(a).adrenaline, 4);
      await keep(r);
    } else {
      jammed = true;
      assert.equal(ammo(3).loaded, false);
      assert.equal(sheet(a).adrenaline, 5);
      save("jammed", r.roll);
    }
  }
  assert(jammed);
  step("director attack");
  db.prepare("UPDATE encounter_combatants SET hp_current=6 WHERE id=?").run(target);
  const gmRoll = await send(order(director, { modifier: 10 }, { targetId: target }), 201, gm);
  const p = verify(gmRoll, 9);
  const expected = coreAttackGrit(p, "basic", 4, 6, 6, [4, 2, 5], true, coreSuccessValue(p));
  const k = await keep(gmRoll, { applyAttack: true, attackHitLimit: 4 }, 200, gm);
  assert.deepEqual(k.attack, { ...expected, lost: 6 - expected.after, combo: 0 });
});
