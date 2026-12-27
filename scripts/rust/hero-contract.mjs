import { compare } from "./core-cases.mjs";
import assert from "node:assert/strict";
await compare(
  "party",
  async ({
    step,
    save,
    post,
    get,
    player,
    ally,
    db,
    prefix,
    native,
    def,
    characters,
    pc,
    sheet,
    patch,
    group,
    mission,
    state,
    token
  }) => {
    step("new party");
    const start = { gritLost: 3, adrenaline: 6, spotlight: 1, lethalBullets: 0 };
    const a = await pc(player, "First", start),
      b = await pc(ally, "Second", { ...start, spotlight: 2 });
    const meter = characters + "/" + a + "/meter-check",
      light = characters + "/" + a + "/spotlight",
      heat = group + "/core-heat",
      roulette = prefix + "/roulette",
      restore = characters + "/" + a + "/back-from-the-dead";
    save("open", await get(group));
    const revision = async () => (await get(group)).revision;
    save("role", await post(heat, { event: "start", revision: await revision() }, 403, player));
    save("stale", await post(heat, { event: "start", revision: 99 }, 409));
    save("start", await post(heat, { event: "start", revision: await revision() }));
    assert.equal(mission().heat, 2);
    save("started", await post(heat, { event: "start", revision: await revision() }, 409));
    const exchange = { requestId: token(), expectedSpotlight: 1, action: { type: "exchange" } };
    step("exchange");
    save("not owner", await post(light, exchange, 403));
    save("missing", await post(light, {}, 400, player));
    const granted = await post(light, exchange, 201, player);
    save("exchange", granted);
    assert.deepEqual(await post(light, exchange, 200, player), granted);
    save("receipt", await post(light, { ...exchange, expectedSpotlight: 2 }, 409, player));
    assert.equal(sheet(a).spotlight, 2);
    assert.equal(sheet(a).adrenaline, 0);
    step("meter");
    const input = { requestId: token(), fieldKey: "lethalBullets", expectedCount: 0 };
    save("access", await post(meter, input, 403, ally));
    save("unknown", await post(meter, { ...input, fieldKey: "gritLost" }, 400, player));
    save("moved", await post(meter, { ...input, expectedCount: 1 }, 409, player));
    const rolls = await Promise.all([post(meter, input, 200, player), post(meter, input, 200, player)]);
    assert.deepEqual(rolls[0].message, rolls[1].message);
    assert.notEqual(rolls[0].repeated, rolls[1].repeated);
    assert.equal(sheet(a).lethalBullets, 1);
    save("passed", { ...rolls[0].message.meterCheck, roll: 0 });
    save("different", await post(meter, { ...input, fieldKey: "other" }, 409, player));
    step("heat");
    for (const kind of ["loss", "defeat", "delay"]) {
      save(kind, await post(heat, { event: kind, revision: await revision() }));
    }
    if (native) {
      const prev = sheet(a),
        rev = await revision();
      db.exec(
        "CREATE TRIGGER fail_heat BEFORE UPDATE ON characters WHEN OLD.id=" +
          b +
          " BEGIN SELECT RAISE(ABORT, 'simulated failure'); END"
      );
      await post(heat, { event: "mistake", revision: rev }, 500);
      db.exec("DROP TRIGGER fail_heat");
      assert.deepEqual(sheet(a), prev);
      assert.equal(await revision(), rev);
    }
    save("threshold", await post(heat, { event: "mistake", revision: await revision() }));
    assert.equal(sheet(a).lethalBullets, 2);
    assert.equal(sheet(b).lethalBullets, 1);
    step("failed cylinder");
    const fail = async () => {
      patch(a, { lethalBullets: 6 });
      const requestId = token();
      const roll = await post(meter, { ...input, requestId, expectedCount: 6 }, 200, player);
      assert.equal(roll.message.meterCheck.passed, false);
      return roulette + "/" + requestId;
    };
    const rescue = await fail();
    save("queued", await get(roulette));
    save("own", await get(roulette, player));
    save("ally", await get(roulette, ally));
    save("return pending", await post(restore, {}, 409, player));
    save("fail again", await post(meter, { ...input, requestId: token() }, 409, player));
    save("self", await post(rescue, { action: "rescued" }, 403, player));
    save("decision", await post(rescue, { action: "left-for-dead" }, 403, ally));
    save("other", await post(rescue, { action: "rescued", rescuerCharacterId: b }, 403, ally));
    patch(a, { lethalBullets: 4 });
    save("altered", await post(rescue, { action: "rescued" }, 409, ally));
    patch(a, { lethalBullets: 6 });
    step("showdown");
    for (let i = 7; i < 12; i++) save("rise " + i, await post(heat, { event: "delay", revision: await revision() }));
    save("showdown", await post(heat, { event: "showdown", revision: await revision() }));
    save("locked", await post(heat, { event: "loss", revision: await revision() }, 409));
    assert.equal(sheet(a).adrenaline, 1);
    assert.equal(sheet(b).lethalBullets, 2);
    const chosen = { action: "rescued", rescuerCharacterId: b };
    const yes = await post(rescue, chosen, 201);
    save("rescued", yes);
    assert.deepEqual(await post(rescue, chosen), yes);
    assert.equal(sheet(b).spotlight, 1);
    save("unrecorded", await post(rescue, { action: "rescued" }, 409));
    save("resolved", await post(rescue, { action: "left-for-dead" }, 409));
    save("removed", await get(roulette));
    save("group", await get(group, player));
    const condition = def.characterSheet.sections
      .find((s) => s.id === "conditions")
      ?.fields.find((f) => f.kind === "checkbox" && f.key !== "left-for-dead");
    if (condition) {
      patch(a, { [condition.key]: true });
      save(
        "clear",
        await post(
          light,
          { requestId: token(), expectedSpotlight: 2, action: { key: condition.key, type: "clear-condition" } },
          201,
          player
        )
      );
      assert.equal(sheet(a)[condition.key], false);
    }
    save(
      "extreme",
      await post(
        light,
        { requestId: token(), expectedSpotlight: sheet(a).spotlight, action: { type: "extreme" } },
        201,
        player
      )
    );
    step("new mission");
    state({ mission: "Next" });
    save("changed", (await get(group)).coreHeat);
    save("reset", await post(heat, { event: "start", revision: await revision() }));
    const death = await fail();
    const dead = await post(death, { action: "left-for-dead" }, 201);
    save("lost", dead);
    assert.deepEqual(await post(death, { action: "left-for-dead" }), dead);
    assert.equal(mission().heat, 3);
    assert.equal(sheet(a)["left-for-dead"], true);
    save("revive", await post(restore, {}, 200, player));
    save("revived", await post(restore, {}, 200, player));
    save("state", mission());
  }
);
