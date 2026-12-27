import { compare } from "./core-cases.mjs";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
await compare(
  "time out",
  async ({
    step,
    save,
    get,
    post,
    gm,
    player,
    ally,
    pc,
    patch,
    sheet,
    group,
    base,
    db,
    native,
    state,
    mission,
    dataDir
  }) => {
    const route = group + "/core-time-out";
    const hero = await pc(player, "First"),
      friend = await pc(ally, "Second");
    patch(hero, {
      gritLost: 4,
      lethalBullets: 0,
      adrenaline: 4,
      cash: 2,
      feats: ["I’ll Make a Phone Call"],
      scared: true,
      nervous: true,
      distracted: true,
      hurt: true,
      inventory: []
    });
    patch(friend, { gritLost: 3, cash: 5, nervous: true, "ride.name": "Track", "ride.speed": 1, "ride.armor-lost": 1 });
    state({ mission: "Run", shot: "One", heat: 2 });
    const phone = group + "/core-feats";
    await post(
      phone,
      {
        type: "phone",
        expectedAdrenaline: 4,
        request: { kind: "cash", contact: "Caller", amount: 3 },
        revision: (await get(phone)).revision
      },
      200,
      player
    );
    let scene;
    const normalized = (v) =>
      JSON.parse(
        JSON.stringify(v, (key, value) =>
          typeof value === "string" && /^[0-9a-f-]{36}$/.test(value) ? "generated" : value
        )
      );
    const view = async (key, user = player) => {
      const v = await get(route, user);
      save(key, normalized(v));
      return v;
    };
    const ref = () => ({ sceneId: scene.id, revision: scene.revision });
    const send = async (key, b, user = gm, status = 200) => {
      step(key);
      const value = await post(route, { ...(scene && b.type !== "start" ? ref() : {}), ...b }, status, user);
      save(key, normalized(value));
      if (status === 200) scene = value.scene;
      return value;
    };
    await view("none");
    const start = { type: "start", showdown: false };
    await send("start by user", start, player, 403);
    await send("invalid", {}, gm, 400);
    if (native) {
      db.exec(
        "CREATE TRIGGER reject_scene BEFORE INSERT ON core_time_outs BEGIN SELECT RAISE(ABORT,'abort scene'); END"
      );
      const before = sheet(hero),
        grp = mission();
      await post(route, start, 500);
      db.exec("DROP TRIGGER reject_scene");
      assert.deepEqual(sheet(hero), before);
      assert.deepEqual(mission(), grp);
      assert.equal((await get(phone)).contacts.length, 1);
    }
    await send("start", start);
    assert.equal(sheet(hero).cash, 5);
    assert.equal(sheet(hero).gritLost, 0);
    assert.equal((await get(phone)).contacts.length, 0);
    await send("another", start, gm, 409);
    await view("first");
    await view("second", ally);
    await send("not done", { type: "end" }, gm, 409);
    await send("player action", { type: "pass" }, gm, 403);
    await send("requires roll", { type: "heal", targetId: hero, condition: "hurt" }, player, 409);
    await send("private", { type: "heal", targetId: hero, condition: "nervous" }, ally, 409);
    await send("listener", { type: "heal", targetId: hero, condition: "scared" }, player, 409);
    const ask = { type: "ask-to-confide", condition: "scared", listenerId: friend };
    await send("ask", ask, player);
    await send("again", ask, player, 409);
    const answer = (accept) => ({ type: "answer-confide", id: scene.confidences[0].id, accept });
    await send("self", answer(true), player, 403);
    await send("decline", answer(false), ally);
    await send("ask again", ask, player);
    await send("accept", answer(true), ally);
    assert.equal(sheet(hero).scared, false);
    await send("rest", { type: "heal", targetId: hero, condition: "nervous" }, player);
    await send("add", { type: "add-repair", name: "Key" });
    await send("repair", { type: "fix-object", id: scene.repairs[0].id }, ally);
    await send("remove", { type: "remove-repair", id: scene.repairs[0].id }, gm, 409);
    await send("spent", { type: "pass" }, ally, 409);
    await send("agree", { type: "vote", agree: true }, player);
    await send("need votes", { type: "extend" }, gm, 409);
    await send("also agree", { type: "vote", agree: true }, ally);
    await send("extend", { type: "extend" });
    assert.equal(mission().heat, 3);
    await send("two conditions", { type: "heal", condition: "distracted", targetId: hero }, player, 409);
    await send("new day", { type: "new-recovery-day" });
    await send("next day", { type: "heal", condition: "distracted", targetId: hero }, player);
    await send("record", { type: "record", kind: "work", detail: "Check" }, ally);
    await send("end", { type: "end" });
    await send("repeated", start, gm, 409);
    state({ shot: "Two" });
    await send("next", start);
    const shop = { seller: "Example", pricing: "standard", usedArmorLost: 2, acceptsResale: true };
    const offer = { name: "Pouch", kind: "gear", price: 3 };
    const set = { type: "set-shop", shop };
    await send("bad stock", { ...set, shop: { ...shop, stock: ["bad"] } }, gm, 409);
    await send("non director", set, player, 403);
    await send("open", set);
    await send("custom", { type: "add-shop-offer", offer });
    const custom = scene.shop.custom[0].id;
    const buy = { type: "buy", destination: "inventory", expectedCash: 5, expectedTotal: 3, itemIds: [custom] };
    await send("cash stale", { ...buy, expectedCash: 4 }, player, 409);
    await send("prices", { ...set, shop: { ...shop, pricing: "black-market" } });
    await send("price stale", buy, player, 409);
    await send("reset", set);
    const old = ref();
    await send("bought", buy, player);
    await send("duplicate", { ...buy, ...old }, player, 409);
    const slot = { list: "inventory", index: 0, label: offer.name };
    const sale = { type: "sell", slots: [slot], expectedCash: 2, expectedPayout: 1 };
    await send("double slot", { ...sale, slots: [slot, slot] }, player, 409);
    await send("sell", sale, player);
    assert.equal(sheet(hero).cash, 3);
    assert.equal(sheet(hero).inventory[0], "");
    const prior = (await view("ride quote", gm)).shopping.personalRidesToPrice.find((r) => r.heroId === friend);
    const price = { type: "price-personal-ride", ride: { heroId: friend, quote: prior.quote }, originalPrice: 3 };
    patch(friend, { "ride.speed": 2 });
    await send("changed ride", price, gm, 409);
    patch(friend, { "ride.speed": 1, cash: 4 });
    await send("price", price);
    await send(
      "sell personal",
      { type: "sell", personalRide: price.ride, slots: [], expectedCash: 4, expectedPayout: 1 },
      ally
    );
    assert.equal(sheet(friend)["ride.name"], undefined);
    const ride = { ...buy, itemIds: ["ride:car:common"] };
    await send("personal", { ...ride, personalRide: true }, ally);
    assert.equal(sheet(friend)["ride.purchase-price"], 3);
    await send("end shop", { type: "end" });
    state({ shot: "Three" });
    await send("vehicles", start);
    await send("reopen", set);
    await send("car", { ...ride, expectedCash: 3 }, player);
    const asset = db.prepare("SELECT id,revision FROM group_assets WHERE kind='ride' ORDER BY id DESC LIMIT 1").get();
    const file = path.join(dataDir, "uploads", "example.webp");
    await writeFile(file, "portrait");
    db.prepare("UPDATE group_assets SET portrait_stored_name='example.webp' WHERE id=?").run(asset.id);
    const sell = { ...sale, slots: [], rides: [asset], expectedCash: 0 };
    await send("unapproved", sell, player, 409);
    await send("approve", { type: "authorize-ride-sale", id: asset.id });
    await send("wrong revision", { ...sell, rides: [{ ...asset, revision: asset.revision + 1 }] }, player, 409);
    if (native) {
      db.exec("CREATE TRIGGER abort_sale BEFORE UPDATE ON core_time_outs BEGIN SELECT RAISE(ABORT,'abort sale'); END");
      await post(route, { ...ref(), ...sell }, 500, player);
      db.exec("DROP TRIGGER abort_sale");
      assert(existsSync(file));
      assert(db.prepare("SELECT 1 FROM group_assets WHERE id=?").get(asset.id));
      assert.equal(sheet(hero).cash, 0);
    }
    await send("sell shared", sell, player);
    assert(!existsSync(file));
    assert.equal(sheet(hero).cash, 1);
    step("concurrent actions");
    const same = { ...ref(), type: "record", kind: "work" };

    const race = await Promise.all(
      [0, 1].map(async () => {
        const r = await fetch(new URL(route, base), {
          method: "POST",
          headers: ally.headers,
          body: JSON.stringify(same)
        });
        await r.arrayBuffer();
        return r.status;
      })
    );
    assert.deepEqual(race.sort(), [200, 409]);
    await view("after race", ally);
  }
);
