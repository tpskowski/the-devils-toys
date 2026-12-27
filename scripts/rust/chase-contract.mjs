// Real campaign state and controllers on both engines. Edit the test ledger
// only to isolate mid-chase branches, without requiring a lucky dice throw.
import { compare } from "./core-cases.mjs";
import assert from "node:assert/strict";
await compare(
  "chases",
  async ({
    step,
    save,
    gm,
    player,
    ally,
    group,
    get,
    post,
    action,
    pc,
    patch,
    sheet,
    db,
    base,
    room,
    native,
    mission,
    state
  }) => {
    const route = group + "/core-chase",
      key = "$director.core.active-chase";
    const first = await pc(player, "Driver"),
      second = await pc(ally, "Scout");
    const fresh = { adrenaline: 6, spotlight: 3, gritLost: 2, feats: ["Car Jump", "Full Throttle!", "Crazy Stunt"] };
    patch(first, fresh);
    patch(second, fresh);
    const insert = (name, speed, lost = 0) =>
      Number(
        db
          .prepare("INSERT INTO group_assets(room_id,kind,name,sheet_json) VALUES(?,'ride',?,?)")
          .run(room, name, JSON.stringify({ $profile: "core", speed, "armor-capacity": 3, "armor-lost": lost }))
          .lastInsertRowid
      );
    const one = insert("Blue", 3),
      two = insert("Red", 2, 3),
      three = insert("Green", 2);
    const normalized = (v) =>
      JSON.parse(JSON.stringify(v, (k, v) => (typeof v === "string" && /^[0-9a-f-]{36}$/.test(v) ? "uuid" : v)));
    const view = async (k, user = gm) => {
      const v = await get(route, user);
      save(k, normalized(v));
      return v;
    };
    let id;
    const ref = () => {
      const s = mission()[key];
      const scene = Array.isArray(s) ? s.find((v) => v.id === id) : s;
      return { chaseId: id, version: scene.version };
    };
    const set = (extra) => state({ [key]: mission()[key].map((s) => (s.id === id ? { ...s, ...extra } : s)) });
    const send = async (k, data, user = gm, status = 200) => {
      step(k);
      const result = await post(route, { ...(data.type === "start" ? {} : ref()), ...data }, status, user);
      save(k, normalized(result));
      if (data.type === "start" && status === 200) id = result.chases.at(-1).id;
      return result;
    };
    const start = {
      type: "start",
      name: "Street",
      need: 12,
      revealNeed: false,
      rideId: one,
      driverId: first,
      heroes: [first, second],
      speedModifier: 1,
      hotBoxes: [3, 6, 9],
      eraseAtZero: true
    };
    const foot = { ...start, rideId: undefined, driverId: undefined };
    const jump = { type: "car-jump", goal: "speed", expectedAdrenaline: 6 };
    const advance = { type: "advance" };
    const stop = { type: "withdraw" };
    await view("initial");
    await send("denied", start, player, 403);
    await send("invalid", { ...start, need: 2 }, gm, 400);
    await send("foot speed", { ...foot, speedModifier: -1 }, gm, 409);
    await send("missing driver", { ...start, driverId: undefined }, gm, 409);
    await send(
      "duplicate",
      {
        ...foot,
        rides: [
          { rideId: one, driverId: first, heroes: [first] },
          { rideId: one, driverId: second, heroes: [second] }
        ]
      },
      gm,
      409
    );
    await send("start", start);
    const playerView = await view("player", player);
    assert.equal(playerView.chase.need, undefined);
    assert.equal(playerView.chase.director, undefined);
    assert.equal(playerView.setup, undefined);
    await send("busy", start, gm, 409);
    const old = ref();
    const rev = (await get(group)).revision;
    const edit = await action("PATCH", group, {
      revision: rev,
      state: { speed: 0, need: 2, "core.chase-filled": 8, "$director.core.chase-need": 15 }
    });
    assert.equal(edit.state.speed, 4);
    assert.equal(edit.state["$director.core.chase-need"], 12);
    const before = mission();
    if (native) {
      db.exec("CREATE TRIGGER abort_jump BEFORE UPDATE ON room_state BEGIN SELECT RAISE(ABORT,'abort jump'); END");
      await post(route, { ...ref(), ...jump }, 500, player);
      db.exec("DROP TRIGGER abort_jump");
      assert.deepEqual(mission(), before);
      assert.equal((await get(route)).chase.ride.armor, 3);
      assert.equal(sheet(first).adrenaline, 6);
    }
    await send("not driver", jump, ally, 409);
    await send("jump", jump, player);
    assert.equal(sheet(first).adrenaline, 6);
    const v = await view("after", player);
    assert.equal(v.chase.ride.armor, 2);
    assert.equal(v.chase.speed, 6);
    await send("stale", { ...old, ...advance }, gm, 409);
    await send("repeat", jump, player, 409);
    await send("control", advance, player, 403);
    await send("react", advance);
    await send("not rolled", advance, gm, 409);
    set({ rolled: [first, second] });
    await send("action", advance);
    await send("rain", { type: "special", action: "fiery-rain" });
    await send("barrier", { type: "special", action: "obstacle", rideId: one });
    await send("blocked", { type: "change-driver", driverId: second, rideId: one }, gm, 409);
    await send("clear", { ...jump, goal: "barrier" }, player);
    await send("finish", advance);
    assert.equal((await get(route)).chase.result, "won");
    await send("over", stop, gm, 409);
    state({ heat: 5 });
    await post(group + "/core-heat", { event: "showdown", revision: (await get(group)).revision });
    patch(first, fresh);
    patch(second, fresh);
    await send("rescue setup", { ...start, rideId: two });
    await send("pending", jump, player);
    await send("cannot skip", advance, gm, 409);
    const saveRide = { type: "save-ride", expectedSpotlight: 3, rideId: two };
    await send("stale save", { ...saveRide, expectedSpotlight: 1 }, ally, 409);
    await send("save", saveRide, ally);
    assert.equal(sheet(second).spotlight, 2);
    set({ rolled: [], adrenaline: 3 });
    await send("explosive", { type: "special", action: "explosive-weapons" });
    await send("passenger", { type: "driver-choice", choice: "continue" }, ally, 403);
    await send("continue", { type: "driver-choice", choice: "continue" }, player);
    await send("confirm", { type: "confirm-ride-loss", rideId: two });
    assert.equal(sheet(first).gritLost, 8);
    assert.equal(sheet(second).gritLost, 8);
    await send("wrecked", { ...start, rideId: two }, gm, 409);
    await send("multi", {
      ...foot,
      rides: [
        { rideId: one, driverId: first, heroes: [first] },
        { rideId: three, driverId: second, heroes: [second] }
      ]
    });
    await send("other driver", { type: "change-driver", driverId: second, rideId: one }, gm, 409);
    await send("halt", { type: "stop-ride", rideId: one });
    await send("absent", { type: "leave" }, player, 403);
    await send("shortcut", { type: "shortcut" }, gm, 409);
    set({ filled: 11 });
    await send("win early", { type: "shortcut" });
    await send("legacy", start);
    const current = mission()[key].at(-1);
    const { rides, ...legacy } = current;
    state({ [key]: { ...legacy, rideId: one, driverId: first } });
    await view("restored", ally);
    await send("change", { type: "change-driver", driverId: second, rideId: one });
    await send("passenger leaves", { type: "leave" }, player);
    await send("driver leaves", { type: "leave" }, ally);
    await send("first split", { ...foot, heroes: [first] });
    const a = id;
    await send("second split", { ...foot, heroes: [second] });
    set({ adrenaline: 4 });
    await send("fast", { type: "special", action: "faster" });
    await send("deadline", { type: "special", action: "sixty-seconds" }, gm, 409);
    await send("retire", stop);
    id = a;
    await send("walking", advance, gm, 409);
    set({ rolled: [first], adrenaline: 3 });
    await send("time limit", { type: "special", action: "sixty-seconds" });
    await send("react on foot", advance);
    set({ rolled: [first] });
    await send("return", advance);
    set({ rolled: [first] });
    await send("lost", advance);
    for (let i = 0; i < 7; i++) {
      await send("new " + i, foot);
      await send("end " + i, stop);
    }
    assert.equal(mission()[key].length, 6);
    await send("race", foot);
    const data = { type: "countdown", turns: 3, ...ref() };
    const race = await Promise.all(
      [0, 1].map(async () => {
        const r = await fetch(base + route, { method: "POST", headers: gm.headers, body: JSON.stringify(data) });
        await r.arrayBuffer();
        return r.status;
      })
    );
    assert.deepEqual(race.sort(), [200, 409]);
    await view("post race", player);
  }
);
