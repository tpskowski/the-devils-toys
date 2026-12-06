import { expect, it } from "vitest";
import { applyCoreTimeOut, coreTimeOutView, timeOutInput } from "./core-time-out.js";
import { db, one } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("prices and sells the active Hero’s personal Ride without changing other property", () => {
  const system = installToybox();
  registerSystem({
    ...system,
    groupPage: {
      sections: [],
      groupAssets: [{ kind: "ride", label: "Rides", singularLabel: "Ride", sheet: { sections: [], lists: [] } }]
    },
    characterSheet: {
      lists: [],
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
        },
        {
          id: "personal-ride",
          label: "Ride",
          fields: [
            { key: "ride.name", label: "Name", kind: "text" },
            { key: "ride.speed", label: "Speed", kind: "number" },
            { key: "ride.armor-lost", label: "Armor lost", kind: "number" },
            { key: "ride.armor-capacity", label: "Armor", kind: "number" },
            { key: "ride.type.car", label: "Car", kind: "checkbox" }
          ]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'driver', '', 'player'), (103, 'other', '', 'player')`);
  const room = createRoom({ name: "Personal Ride sale", system: system.id, theme: "used", gmAccountId: 101 });
  const addHero = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  const driver = Number(
    addHero.run(room, system.id, 102, "Driver", '{"cash":4,"job":"Mechanic","ride.name":"Old car","ride.speed":0}')
      .lastInsertRowid
  );
  const other = Number(addHero.run(room, system.id, 103, "Other Hero", "{}").lastInsertRowid);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?), (?, 103, 'player', ?)"
  ).run(room, driver, room, other);
  const view = (id = 102) => coreTimeOutView(room, system.id, id, id === 101);
  const seller = { seller: "Garage", pricing: "standard", usedArmorLost: 2, acceptsResale: true };
  function command(account: number, body: Record<string, unknown>) {
    const scene = view().scene;
    const input = timeOutInput.parse(scene ? { sceneId: scene.id, revision: scene.revision, ...body } : body);
    return applyCoreTimeOut(room, system.id, account, account === 101, input);
  }
  const sheet = () =>
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", driver)!.sheet_json);
  const ref = () => {
    const { heroId, quote } = view().shopping!.personalRide!;
    return { heroId, quote };
  };
  const buy = {
    type: "buy",
    itemIds: ["ride:car:common"],
    destination: "inventory",
    personalRide: true,
    expectedCash: 4,
    expectedTotal: 3
  };
  command(101, { type: "start", showdown: false });
  command(101, { type: "set-shop", shop: seller });
  expect(() => command(102, buy)).toThrow("empty personal Ride sheet");
  expect(view(103).shopping?.personalRide).toBeUndefined();
  const price = { type: "price-personal-ride", ride: ref(), originalPrice: 3 };
  const sale = { type: "sell", slots: [], personalRide: ref(), expectedCash: 4, expectedPayout: 1 };
  expect(() => command(102, price)).toThrow("Only the Director");
  expect(() => command(102, sale)).toThrow("original price");
  command(101, price);
  expect(() => command(103, { ...sale, expectedCash: 1 })).toThrow("personal Ride");
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run(
    JSON.stringify({ ...sheet(), "ride.armor-lost": 2 }),
    driver
  );
  expect(() => command(102, sale)).toThrow("original price");
  expect(view().shopping?.personalRide?.valueThirds).toBeUndefined();
  command(101, { ...price, ride: ref() });
  command(102, { ...sale, personalRide: ref() });
  expect(sheet()).toEqual({ cash: 5, job: "Mechanic" });
  expect(view().shopping?.personalRide).toBeUndefined();
  expect(view().shopping?.canBuyPersonalRide).toBe(true);
  command(102, { ...buy, expectedCash: 5 });
  expect(sheet()).toMatchObject({
    cash: 2,
    job: "Mechanic",
    "ride.name": "Car",
    "ride.type.car": true,
    "ride.speed": 1,
    "ride.armor-lost": 0,
    "ride.purchase-price": 3
  });
  expect(one("SELECT 1 FROM group_assets WHERE room_id = ?", room)).toBeUndefined();

  command(103, { type: "pass" });
  command(101, { type: "end" });
  command(101, { type: "start", showdown: false });
  command(101, { type: "set-shop", shop: seller });
  expect(view().shopping?.personalRide?.valueThirds).toBe(9);
  expect(view(101).shopping?.personalRidesToPrice).toEqual([]);
  command(102, { ...sale, personalRide: ref(), expectedCash: 2 });
  expect(sheet()).toEqual({ cash: 3, job: "Mechanic" });
});
