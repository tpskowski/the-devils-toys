import { compare } from "./core-cases.mjs";
import { fight } from "./combat-cases.mjs";
import { order, table, verify } from "./matching-cases.mjs";
import {
  coreAttackGrit,
  coreSuccessValue,
  coreCounterattackValue,
  applyCoreProtection,
  assessCoreDifficulty
} from "../../shared/src/index.ts";
import assert from "node:assert/strict";
await compare("tactics", async (ctx) => {
  const { save, step, db, gm, player, ally, def, patch, sheet, native, room } = ctx;
  const { a, b, turn, target, other, enemy } = await fight(ctx);
  const { send, pending, keep, protect, panel } = table(ctx);
  const base = enemy("Opponent");
  const hard = enemy("Tough", { attack: "Critical" });
  const extreme = enemy("Difficult", { attack: "Impossible" });
  const hp = (targetId, v) => {
    if (v !== undefined) db.prepare("UPDATE encounter_combatants SET hp_current=? WHERE id=?").run(v, targetId);
    return db.prepare("SELECT hp_current FROM encounter_combatants WHERE id=?").get(targetId).hp_current;
  };
  const rollerId = player.account.id;
  const reaction = (id, targetId, modifier = 0) => order(id, { modifier }, { turn: "reaction", targetId });
  turn(1);
  step("failed reaction");
  patch(a, { feats: ["Punch Reload", "Combo"], adrenaline: 5 });
  const hurt = await send(reaction(a, hard, -20));
  const h = verify(hurt, 2);
  assert.equal(h.assessment.met, 0);
  assert.equal(h.combatFeats.punchReload, true);
  assert(h.protection);
  save("reaction", await protect(hurt));
  save("requested", await protect(hurt, { request: true }));
  save("withdrawn", await protect(hurt, { request: false }));
  save("ask again", await protect(hurt, { request: true }));
  save("locked", await send(order(a), 409));
  save("counter", await keep(hurt, { applyAttack: true }, 400));
  save("cover", await keep(hurt, { coverMove: { level: "partial", recipients: [a] } }, 400));
  assert.deepEqual((await pending(ally))[0].moves, []);
  const view = (await panel()).pendingProtection;
  assert.equal(view.nextToken, h.nextToken);
  assert.equal(view.dangerHero, "First");
  assert.deepEqual(view.assessment, h.assessment);
  assert.equal((await panel(ally)).pendingProtection, undefined);
  assert.equal((await panel(gm)).pendingProtection, undefined);
  step("aid");
  let donor, option;
  for (let i = 0; i < 80 && !option; i++) {
    donor = await send(reaction(b, base, 20), 201, ally);
    const p = verify(donor, 9);
    const status = await protect(donor, {}, 200, ally);
    option = status.targets.at(0);
    const budget = coreCounterattackValue(p.assessment);
    if (!option) {
      assert(budget < 3);
      await keep(donor, {}, 200, ally);
    }
  }
  assert.equal(option.cost, 3);
  assert.equal(option.unmet, 1);
  assert.equal(option.name, "First");
  const aid = { id: option.id, count: 1 };
  save("duplicate aid", await keep(donor, { protect: [aid, aid] }, 409, ally));
  save("too much", await keep(donor, { protect: [{ ...aid, count: 2 }] }, 409, ally));
  save("cancel", await protect(hurt, { request: false }));
  save("revoked", await keep(donor, { protect: [aid] }, 409, ally));
  await protect(hurt, { request: true });
  aid.id = (await protect(donor, {}, 200, ally)).targets[0].id;
  assert.notEqual(aid.id, option.id);
  turn(2);
  save("late", await keep(donor, { protect: [aid] }, 409, ally));
  save("old", await protect(hurt));
  turn(1);
  if (native) {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'stop'); END;");
    await keep(donor, { protect: [aid] }, 500, ally);
    db.exec("DROP TRIGGER stop");
    assert.equal((await protect(hurt)).received, 0);
  }
  const grant = await keep(donor, { protect: [aid] }, 200, ally);
  assert(grant.message.keptMatchingResult.notes.includes("Protected First (1)"));
  assert.equal((await protect(hurt)).received, 1);
  save("no deficit", await protect(hurt, { request: true }, 409));
  assert.deepEqual((await pending())[0].assessment, applyCoreProtection(h.assessment, 1));
  save("cannot reload", await keep(hurt, { punchReload: true }, 400));
  const kept = await keep(hurt, { rollerId, useDefaults: true }, 200, gm);
  assert.equal(kept.assessment.met, 1);
  assert.equal(
    kept.message.keptMatchingResult.notes,
    "Protection covered 1 requirement · Dangerous Roll: 0 Grit loss · Reaction to Tough"
  );
  assert.equal(sheet(a).gritLost, 1);
  save("after protection", await pending());
  step("danger and reload");
  const shot = await send(reaction(a, hard, -20));
  await keep(shot, { punchReload: true, applyDanger: true });
  assert.equal(sheet(a).gritLost, 4);
  assert.equal(sheet(a).adrenaline, 6);
  patch(a, { adrenaline: 4 });
  const second = await send(reaction(a, hard, -20));
  assert(!second.matchingProgress.combatFeats?.punchReload);
  save("spent reload", await keep(second, { punchReload: true }, 409));
  await keep(second);
  const huge = await send(reaction(a, extreme, -20));
  const loss = await keep(huge, { useDefaults: true });
  assert.equal(loss.loss.after, 12);
  save("hot box", loss.loss);
  const again = await send(reaction(a, extreme, -20));
  const final = await keep(again, { useDefaults: true });
  assert(final.loss.rouletteRequired);
  save("death", final.loss);
  patch(a, { adrenaline: 5, gritLost: 1 });
  turn(-1);
  step("action hits");
  let combo = false,
    cover = false;
  for (let i = 0; i < 16; i++) {
    hp(target, 6);
    turn(-i - 1);
    const r = await send(order(a, { modifier: 10 }, { targetId: target }));
    const p = verify(r, 9);
    assert(r.roll.detail.includes("Enemy Feats -1"));
    const value = coreSuccessValue(p);
    const jackpot = p.successes.some((v) => v.count >= 6);
    const cmd = { applyAttack: true, attackHitLimit: 1, rollerId };
    let cost = 0;
    const before = sheet(a).adrenaline;
    if (!jackpot && value >= 1 && !combo) {
      cmd.combo = 1;
      combo = true;
      assert(p.combatFeats.combo);
    }
    if (!jackpot && value >= 2 && !cover) {
      cmd.coverMove = { level: "partial", recipients: [b] };
      assert.equal(p.coverMove.actionTurn, i + 1);
      assert.equal(p.coverMove.budget, value);
      cost = 1;
      cover = true;
    }
    const damage = coreAttackGrit(p, "basic", 1, 6, 6, [4, 2, 5], true, value - cost, cmd.combo);
    const k = await keep(r, cmd, 200, gm);
    // The response is scoped to the roller even on a delegated keep.
    assert.equal(k.attack, undefined);
    assert.equal(hp(target), damage.after);
    assert.equal(sheet(a).adrenaline, before - (cmd.combo ?? 0));
    if (cost) assert.equal((await panel(ally)).hero.combatCover.level, "partial");
  }
  assert(combo && cover);
  step("changed target");
  const stale = await send(order(a, {}, { targetId: base }));
  db.prepare("UPDATE encounter_combatants SET included=0 WHERE id=?").run(base);
  save("target changed", await keep(stale, { applyAttack: true }, 409));
  await keep(stale);
  turn(19);
  const rule = def.optionalRules?.find((r) => r.feature === "core-combat-rolls");
  if (rule) {
    const changed = await send(reaction(a, other, -20));
    db.prepare("INSERT OR REPLACE INTO room_system_rules(room_id,rule_id,enabled) VALUES(?,?,0)").run(room, rule.id);
    save("off", await protect(changed, {}, 409));
    save("manual attack", await send(reaction(a, target), 409));
    const k = await keep(changed, { applyDanger: true, applyAttack: true, combo: 1 });
    assert.equal(k.loss, undefined);
    assert.equal(k.message.keptMatchingResult.notes, "");
    assert.deepEqual(k.assessment, assessCoreDifficulty(changed.roll.matchingPool, "double-critical"));
  }
  save("final state", sheet(a));
});
