import { compare } from "./core-cases.mjs";
import { fight } from "./combat-cases.mjs";
import assert from "node:assert/strict";
await compare("combat", async (ctx) => {
  const { save, step, gm, ally, db, patch, native } = ctx;
  const { a, b, target, other, enemy, turn, encounter, cover, panel } = await fight(ctx);
  step("initial cover");
  enemy("No valid defense", { defense: "?" });
  enemy("No attack", { attack: 4, defense: "  2    basic" });
  const first = await panel();
  assert.equal(first.targets.length, 3);
  assert.equal(first.reactionTargets.length, 2);
  save("initial", first);
  save("no hero", await panel(gm));
  save("spectator", await cover({}, 409, gm));
  for (const [name, args] of Object.entries({
    missing: { level: undefined },
    extra: { turn: 1 },
    number: { recipientId: 0 },
    bad: { level: "?" },
    negative: { actionTurn: -1 }
  }))
    save(name, await cover(args, 400));
  for (const [name, args] of Object.entries({
    same: { level: "none" },
    absent: { recipientId: 9999 },
    target: { targetId: 999 },
    turn: { actionTurn: 1 }
  }))
    save(name, await cover(args, 409));
  step("partial for ally");
  save("ally", await cover({ recipientId: b }));
  save("spent", await cover({}, 409));
  save("ally view", await panel(ally));
  save("ally cannot abandon", await cover({ level: "none", recipientId: b }, 409));
  save("ally to full", await cover({ level: "total", recipientId: b }, 200, ally));
  save("complete", await panel(ally));
  turn(1);
  save("reaction", await cover({ actionTurn: 1 }, 409));
  turn(-1);
  save("downgrade", await cover({ actionTurn: 1, recipientId: b }, 409, ally));
  save("leave", await cover({ actionTurn: 1, recipientId: b, level: "none" }, 200, ally));
  step("aim reserved");
  db.prepare(
    "INSERT INTO core_accurate_aims(encounter_id,character_id,target_id,weapon_index,weapon_label,action_turn) VALUES(?,?,?,0,'Item',1)"
  ).run(encounter, a, target);
  save("aim", await panel());
  save("aim prevents cover", await cover({ actionTurn: 1 }, 409));
  turn(2);
  save("waiting", await panel());
  turn(-2);
  save("ready", await panel());
  db.prepare("INSERT INTO core_encounter_action_commits VALUES(?,?,2)").run(encounter, a);
  save("cannot spend full", await cover({ actionTurn: 2, level: "total" }, 409));
  save("can spend quick", await cover({ actionTurn: 2 }));
  step("roster");
  turn(-3);
  patch(b, { "left-for-dead": true });
  save("unavailable ally", await cover({ actionTurn: 3, recipientId: b }, 409));
  save("downed", await panel(ally));
  save("cannot act", await cover({ actionTurn: 3, recipientId: b }, 409, ally));
  db.prepare("UPDATE encounter_combatants SET included=0 WHERE id=?").run(other);
  save("excluded", await cover({ actionTurn: 3, targetId: other, level: "none" }, 409));
  if (native) {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'stop'); END;");
    await cover({ actionTurn: 3, level: "none" }, 500);
    db.exec("DROP TRIGGER stop");
    const state = (await panel()).hero.combatCover;
    assert.equal(state.level, "partial");
    assert.equal(state.quickAvailable, true);
  }
  save("after rollback", await cover({ actionTurn: 3, level: "none" }));
  save("final", await panel());
  step("reaction turn compare-and-set");
  const path = ctx.prefix + "/encounters/" + encounter + "/core-reaction-turn";
  const open = { open: true, expectedRound: -3 },
    close = { open: false, expectedRound: 4 };
  await ctx.post(path, open, 403, ctx.player);
  save("bad round", await ctx.post(path, { ...open, extra: true }, 400));
  save("opened", await ctx.post(path, open));
  save("stale opening", await ctx.post(path, open, 409));
  save("already open", await ctx.post(path, { ...open, expectedRound: 4 }, 409));
  save("closed", await ctx.post(path, close));
  save("stale closing", await ctx.post(path, close, 409));
});
