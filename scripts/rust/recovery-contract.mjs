import { compare } from "./core-cases.mjs";
import { order, table, verify } from "./matching-cases.mjs";
import { assessCoreDifficulty } from "../../shared/src/index.ts";
import assert from "node:assert/strict";
await compare("recovery rolls", async (ctx) => {
  const { step, save, player, ally, gm, token, db, patch, sheet, native, pc, post, get, room, group, state } = ctx;
  const { send, keep, panel, pending } = table(ctx);
  const a = await pc(player, "First"),
    b = await pc(ally, "Second");
  for (const id of [a, b])
    patch(id, {
      focus: 3,
      heal: 3,
      fix: 3,
      gritLost: 1,
      adrenaline: 5,
      hurt: true,
      "ride.armor-lost": 2,
      "ride.name": "Track"
    });
  const ride = db
    .prepare("INSERT INTO group_assets(room_id,kind,name,sheet_json) VALUES(?,'ride','Truck',?)")
    .run(room, JSON.stringify({ $profile: "core", speed: 3, "armor-capacity": 3, "armor-lost": 3 })).lastInsertRowid;
  const route = group + "/core-time-out";
  const support = group + "/core-supporting";
  const normalize = (v) =>
    JSON.parse(JSON.stringify(v, (k, v) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? "uuid" : v)));
  const supp = (body) => get(support).then((v) => post(support, { ...body, revision: v.revision }));
  const profile = {
    name: "Friend",
    help: "Looks around",
    flaw: "Clumsy",
    introduced: false,
    flawRevealed: false,
    withParty: false,
    attributes: { brawn: 4, nerves: 3, smooth: 3, focus: 3, crime: 4 }
  };
  const id = (await supp({ type: "add", profile })).characters[0].id;
  const cast = { matchingPool: { turn: "action", supporting: { id, attribute: "brawn" }, difficulty: "impossible" } };
  step("supporting rolls");
  save("gm only", await send(cast, 403));
  save("hidden", await send(cast, 409, gm));
  save("bad pool", await send({ ...cast, private: true, count: 4 }, 400, gm));
  const secret = await send({ ...cast, private: true }, 201, gm);
  const p = verify(secret, 4);
  assert.equal(p.supporting.name, "Friend");
  assert.equal((await pending()).length, 0);
  await keep(secret, { supportingLoss: true }, 200, gm);
  assert.equal((await get(support)).characters[0].grit, 2);
  await supp({ type: "edit", id, profile: { ...profile, withParty: true } });
  const visitor = await send(cast, 201, gm);
  const k = await keep(visitor, { supportingLoss: true }, 200, gm);
  assert(k.message.keptMatchingResult.notes.includes("Friend lost 1 Grit."));
  assert.equal((await get(support)).characters[0].grit, 1);
  step("Time-Out choices");
  state({ mission: "Day One", shot: "Opening" });
  const scene = (await post(route, { type: "start", showdown: false })).scene;
  const sceneId = scene.id;
  const job = (
    await post(route, { type: "add-repair", sceneId, revision: scene.revision, name: "Key", difficulty: "basic" })
  ).scene.repairs[0];
  const saved = () =>
    JSON.parse(db.prepare("SELECT state_json FROM core_time_outs WHERE room_id=?").get(room).state_json);
  const reset = (v) =>
    db.prepare("UPDATE core_time_outs SET state_json=? WHERE room_id=?").run(JSON.stringify(v), room);
  // Re-use one baseline scene so every outcome tests the same action count.
  const before = saved();
  const options = await panel();
  assert.equal(options.treatment.targets[0].id, id);
  assert(options.heroHealing.targets.some((t) => t.id === a));
  assert(options.repair.targets.some((t) => t.kind === "personal" && t.id === b));
  save("targets", normalize(options));
  const focus = { attribute: "focus", skill: "heal" };
  const heal = { heroHealing: { sceneId, targetId: b, condition: "hurt" } };
  const prescription = order(a, focus, heal);
  const treatment = { treatment: { sceneId, targetId: id } };
  const repair = (target) => order(a, { ...focus, skill: "fix" }, { repair: { sceneId, target } });
  const shared = repair({ kind: "shared", id: ride });
  save("private", await send({ ...prescription, private: true }, 400));
  save("unknown", await send(order(a, focus, { treatment: { sceneId, targetId: token() } }), 409));
  save("mixed", await send(order(a, focus, { ...heal, ...treatment }), 400));
  save("other skill", await send(order(a, {}, heal), 400));
  save("healing only", await send(order(a, {}, treatment), 400));
  save("wrong time", await send(order(a, focus, { ...heal, turn: "reaction" }), 400));
  save("bad repair", await send(order(a, focus, { repair: { sceneId, target: { kind: "shared", id: ride } } }), 400));
  step("healing");
  const r = await send(prescription);
  const result = verify(r, 6);
  assert.equal(result.heroHealing.name, "Second");
  save("wrong difficulty", await keep(r, { difficulty: "critical" }, 400));
  patch(b, { hurt: false });
  save("healed elsewhere", await keep(r, {}, 409));
  patch(b, { hurt: true });
  reset({ ...before, recoveryDay: 7 });
  save("new day", await keep(r, {}, 409));
  reset(before);
  if (native) {
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'stop'); END;");
    await keep(r, {}, 500);
    db.exec("DROP TRIGGER stop");
    assert.equal(sheet(b).hurt, true);
    assert.deepEqual(saved(), before);
  }
  const healed = await keep(r);
  assert.equal(sheet(b).hurt, !healed.assessment.met);
  assert.equal(saved().scene.revision, before.scene.revision + 1);
  assert.equal((await panel()).heroHealing?.targets.some((t) => t.id === b) ?? false, false);
  reset(before);
  const self = await send(order(a, focus, { heroHealing: { sceneId, targetId: a, condition: "hurt" } }));
  verify(self, 5);
  assert(self.roll.detail.includes("−1 for treating"));
  await keep(self);
  reset(before);
  step("support treatment");
  const tr = await send(order(a, focus, treatment));
  const treated = await keep(tr);
  assert.equal((await get(support)).characters[0].grit, options.treatment.targets[0].grit + treated.assessment.met);
  step("object and ride repairs");
  for (const target of [
    { kind: "object", id: job.id },
    { kind: "shared", id: ride },
    { kind: "personal", id: b }
  ]) {
    reset(before);
    const r = await send(repair(target));
    const p = verify(r, 6);
    assert(p.repair);
    const k = await keep(r);
    assert.equal(k.message.keptMatchingResult.remaining, undefined);
    if (target.kind === "object")
      assert.equal(saved().scene.repairs[0].repairedBy, k.assessment.met ? "First" : undefined);
    else {
      const expected = assessCoreDifficulty(p, "impossible").met
        ? 3
        : assessCoreDifficulty(p, "extreme").met
          ? 2
          : k.assessment.met
            ? 1
            : 0;
      if (target.kind === "personal") assert.equal(sheet(b)["ride.armor-lost"], Math.max(0, 2 - expected));
      else
        assert.equal(
          JSON.parse(db.prepare("SELECT sheet_json FROM group_assets WHERE id=?").get(ride).sheet_json)["armor-lost"],
          3 - expected
        );
    }
  }
  save("done", await pending(ally));
});
