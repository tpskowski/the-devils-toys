import { expect, it } from "vitest";
import { slotWeapon } from "@devils-toys/shared";
import { applyChaseCommand, coreChaseInput } from "./core-chase.js";
import { applyCoreTimeOut, coreTimeOutView, timeOutInput } from "./core-time-out.js";
import { db, one } from "./db.js";
import { writeItemCatalog } from "./item-catalog.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("buys stocked gear, services and Rides in one Time-Out action at server-calculated prices", () => {
  const system = installToybox();
  registerSystem({
    ...system,
    groupPage: {
      sections: [],
      groupAssets: [{ kind: "ride", label: "Rides", singularLabel: "Ride", sheet: { sections: [], lists: [] } }]
    },
    characterSheet: {
      lists: [
        { key: "inventory", label: "Gear", slots: ["1", "2", "3", "4"] },
        { key: "storage", label: "Storage", slots: ["1", "2"] }
      ],
      sections: [
        {
          id: "resources",
          label: "Resources",
          fields: [
            {
              key: "gritLost",
              label: "Grit lost",
              kind: "number",
              defaultValue: 0,
              meter: { max: 12, shape: "circle" }
            },
            { key: "cash", label: "Cash", kind: "number", defaultValue: 1, meter: { max: 5, shape: "dollar" } }
          ]
        }
      ]
    }
  });
  const coreGear = {
    id: `${system.id}/core/gear/vest`,
    name: "Vest",
    label: "Vest (reinforced)",
    category: "Tools",
    spec: "reinforced",
    detail: "",
    cost: "3$",
    bulky: false,
    weapon: false
  };
  const pistol = {
    ...coreGear,
    id: `${system.id}/core/gear/pistol`,
    name: "Pistol",
    label: "Pistol (Close 0)",
    spec: "Close 0",
    cost: "1$",
    weapon: true,
    range: "Variable"
  };
  writeItemCatalog(system.id, {
    system: system.id,
    source: "Fixture",
    lists: {
      inventory: [coreGear, pistol, { ...coreGear, id: `${system.id}/beta/gear/vest`, name: "Beta Vest" }]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'buyer', '', 'player')`);
  const room = createRoom({ name: "Time-Out shopping", system: system.id, theme: "used", gmAccountId: 101 });
  const hero = Number(
    db
      .prepare(
        "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, 102, ?, ?)"
      )
      .run(room, system.id, "Buyer", '{"cash":5,"inventory":["Map"],"storage":["","Notebook"]}').lastInsertRowid
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, hero);
  const view = (account = 102) => coreTimeOutView(room, system.id, account, account === 101);
  function command(account: number, body: Record<string, unknown>) {
    const scene = view().scene;
    const request = scene ? { sceneId: scene.id, revision: scene.revision, ...body } : body;
    return applyCoreTimeOut(room, system.id, account, account === 101, timeOutInput.parse(request));
  }
  const buy = { type: "buy", itemIds: [coreGear.id], destination: "storage", expectedCash: 5, expectedTotal: 2 };
  command(101, { type: "start", showdown: false });
  expect(() => command(102, buy)).toThrow("open access");
  const shop = {
    seller: "Yard",
    pricing: "black-market",
    stock: [coreGear.id, "ride:car:used", "two-bit:pistols"],
    usedArmorLost: 2
  };
  expect(() => command(102, { type: "set-shop", shop })).toThrow("Only the Director");
  expect(view(101).shopping?.catalogue?.some(({ name }) => name === "Beta Vest")).toBe(false);
  command(101, { type: "set-shop", shop });
  command(101, { type: "add-shop-offer", offer: { name: "Room rental", kind: "service", price: 2 } });
  const service = view().shopping!.offers.find(({ kind }) => kind === "service")!;
  expect(view().shopping?.catalogue).toBeUndefined();
  expect(view().shopping?.offers.map(({ price }) => price)).toEqual([2, 1, 1, 1]);
  expect(() => command(102, { ...buy, expectedTotal: 3 })).toThrow("price changed");
  expect(() => command(102, { ...buy, itemIds: ["ride:car:common"] })).toThrow("no longer on offer");
  expect(() => command(102, { ...buy, itemIds: [coreGear.id, coreGear.id], expectedTotal: 4 })).toThrow(
    "insufficient room"
  );
  expect(() => command(102, { ...buy, expectedCash: 4 })).toThrow("Cash changed");
  expect(view().scene?.heroes[0].remaining).toBe(2);

  const before = view().scene!;
  const order = { ...buy, expectedTotal: 4, itemIds: [coreGear.id, "ride:car:used", service.id] };
  command(102, order);
  expect(() => command(102, { ...order, revision: before.revision })).toThrow("Time-Out changed");
  expect(view().scene?.heroes[0]).toMatchObject({
    remaining: 1,
    actions: [{ kind: "shop", detail: "Yard · Vest, Two-bit car, Room rental · 4 Cash" }]
  });
  const stored = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", hero)!;
  expect(JSON.parse(stored.sheet_json)).toMatchObject({
    cash: 1,
    inventory: ["Map"],
    storage: ["Vest (reinforced)", "Notebook"]
  });
  const ride = one<{ id: number; sheet_json: string }>(
    "SELECT id, sheet_json FROM group_assets WHERE room_id = ? AND kind = 'ride'",
    room
  )!;
  expect(JSON.parse(ride.sheet_json)).toMatchObject({
    speed: 0,
    "armor-capacity": 3,
    "armor-lost": 2,
    "type.car": true,
    "core.ride-purchase-price": 1
  });

  const bundle = { ...buy, itemIds: ["two-bit:pistols"], expectedCash: 1, expectedTotal: 1 };
  expect(() => command(102, bundle)).toThrow("insufficient room");
  command(102, { ...bundle, destination: "inventory" });
  const sheetNow = () =>
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", hero)!.sheet_json);
  const bundleSheet = sheetNow();
  const label = "Two-bit pistol (Close 0, Jam)";
  expect(bundleSheet).toMatchObject({ cash: 0, inventory: ["Map", label, label, label] });
  expect([1, 2, 3].map((index) => slotWeapon(bundleSheet, "inventory", index)?.traits)).toEqual([
    ["Jam"],
    ["Jam"],
    ["Jam"]
  ]);

  command(101, { type: "end" });
  command(101, { type: "start", showdown: false });
  command(101, { type: "set-shop", shop });
  const vest = { list: "storage", index: 0, label: "Vest (reinforced)" };
  const sale = { type: "sell", slots: [vest], expectedCash: 0, expectedPayout: 1 };
  expect(() => command(102, sale)).toThrow("not buying gear");
  command(101, { type: "set-shop", shop: { ...shop, acceptsResale: true } });
  expect(view().shopping?.resale?.map(({ valueThirds }) => valueThirds)).toEqual([1, 1, 1, 6]);
  expect(() => command(102, sale)).toThrow("resale price changed");
  expect(() => command(102, { ...sale, slots: [vest, vest] })).toThrow("gear slots");
  const wholeLot = { ...sale, slots: [vest, ...[1, 2, 3].map((index) => ({ list: "inventory", index, label }))] };
  command(102, wholeLot);
  expect(() => command(102, { ...wholeLot, expectedCash: 1 })).toThrow("gear slots");
  expect(sheetNow()).toMatchObject({
    cash: 1,
    inventory: ["Map", "", "", ""],
    storage: ["", "Notebook"],
    inventoryWeapons: []
  });
  expect(view().scene?.heroes[0].remaining).toBe(1);

  expect(() => command(102, { type: "authorize-ride-sale", id: ride.id })).toThrow("Only the Director");
  const ridesOnly = {
    type: "sell",
    slots: [],
    rides: [{ id: ride.id, revision: 0 }],
    expectedCash: 1,
    expectedPayout: 1
  };
  expect(() => command(102, ridesOnly)).toThrow("authorized for this sale");
  command(101, { type: "authorize-ride-sale", id: ride.id });
  expect(view().shopping?.rideResale).toEqual([{ id: ride.id, revision: 0, name: "Two-bit car", valueThirds: 3 }]);
  expect(() => command(102, ridesOnly)).toThrow("resale price changed");

  const addRide = db.prepare("INSERT INTO group_assets (room_id, kind, name, sheet_json) VALUES (?, 'ride', ?, ?)");
  const legacy = Number(addRide.run(room, "Legacy motorbike", '{"speed":1}').lastInsertRowid);
  const wreck = Number(addRide.run(room, "Wreck", '{"core.ride-destroyed":true}').lastInsertRowid);
  const chaseRide = Number(addRide.run(room, "Chase car", '{"speed":1}').lastInsertRowid);
  expect(() => command(101, { type: "authorize-ride-sale", id: legacy })).toThrow("original price");
  expect(() => command(101, { type: "authorize-ride-sale", id: wreck, originalPrice: 3 })).toThrow("unavailable");
  command(101, { type: "authorize-ride-sale", id: legacy, originalPrice: 2 });
  command(101, { type: "authorize-ride-sale", id: chaseRide, originalPrice: 3 });
  applyChaseCommand(
    room,
    system.id,
    101,
    true,
    coreChaseInput.parse({
      type: "start",
      name: "Test chase",
      need: 8,
      revealNeed: true,
      rideId: chaseRide,
      driverId: hero,
      heroes: [hero],
      speedModifier: 0,
      hotBoxes: [],
      eraseAtZero: false
    })
  );
  expect(view().shopping?.rideResale?.map(({ id }) => id)).toEqual([ride.id, legacy]);
  expect(() => command(102, { ...ridesOnly, rides: [{ id: chaseRide, revision: 0 }] })).toThrow(
    "authorized for this sale"
  );

  const lot = { ...ridesOnly, rides: [...ridesOnly.rides, { id: legacy, revision: 0 }] };
  db.prepare("UPDATE group_assets SET revision = 1 WHERE id = ?").run(legacy);
  expect(() => command(102, lot)).toThrow("authorized for this sale");
  expect(sheetNow().cash).toBe(1);
  expect(view().scene?.heroes[0].remaining).toBe(1);
  command(102, { ...lot, rides: [...ridesOnly.rides, { id: legacy, revision: 1 }] });
  expect(sheetNow().cash).toBe(2);
  expect(view().scene?.heroes[0]).toMatchObject({ remaining: 0 });
  expect(one("SELECT 1 FROM group_assets WHERE id IN (?, ?)", ride.id, legacy)).toBeUndefined();
  expect(one("SELECT 1 FROM group_assets WHERE id = ?", chaseRide)).toBeDefined();
});
