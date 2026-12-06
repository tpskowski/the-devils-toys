import { expect, it } from "vitest";
import {
  applyCoreTimeOut,
  coreRepairOptions,
  keepCoreRepair,
  prepareCoreRepair,
  timeOutInput
} from "./core-time-out.js";
import { db, one } from "./db.js";
import { evaluateMatchingPool } from "./dice.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("applies kept Focus + Fix results to shared and personal Armor and uses one action per attempt", () => {
  const system = installToybox();
  registerSystem({
    ...system,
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
            { key: "ride.armor-lost", label: "Armor lost", kind: "number" }
          ]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'mechanic', '', 'player')`);
  const room = createRoom({ name: "Time-Out repairs", system: system.id, theme: "used", gmAccountId: 101 });
  const addHero = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  const director = Number(addHero.run(room, system.id, 101, "Director Hero", "{}").lastInsertRowid);
  const mechanic = Number(
    addHero.run(room, system.id, 102, "Mechanic", '{"ride.name":"Bike","ride.armor-lost":3}').lastInsertRowid
  );
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(
    director,
    room
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, mechanic);
  const addRide = db.prepare("INSERT INTO group_assets (room_id, kind, name, sheet_json) VALUES (?, 'ride', ?, ?)");
  const truck = Number(addRide.run(room, "Truck", '{"armor-capacity":6,"armor-lost":6}').lastInsertRowid);
  addRide.run(room, "Destroyed Ride", '{"armor-lost":3,"core.ride-destroyed":true}');
  expect(coreRepairOptions(room, system.id, 101)).toBeUndefined();
  applyCoreTimeOut(room, system.id, 101, true, timeOutInput.parse({ type: "start", showdown: false }));

  const options = coreRepairOptions(room, system.id, 101)!;
  expect(options.targets.map(({ name }) => name)).toEqual(["Truck", "Bike"]);
  function keep(account: number, hero: number, kind: "shared" | "personal", id: number, dice: number[]) {
    const roll = prepareCoreRepair(room, system.id, account, hero, options.sceneId, { kind, id })!;
    return keepCoreRepair(room, system.id, account, roll, evaluateMatchingPool(dice));
  }

  expect(keep(101, director, "shared", truck, [3, 4]).note).toBe("Repair of Truck failed.");
  expect(keep(101, director, "shared", truck, [3, 3, 3]).note).toBe("Truck recovered 1 Armor.");
  expect(coreRepairOptions(room, system.id, 101)).toBeUndefined();
  expect(keep(102, mechanic, "shared", truck, [3, 3, 3, 3]).note).toBe("Truck recovered 2 Armor.");
  const repaired = keep(102, mechanic, "personal", mechanic, [2, 2, 2, 2, 2]);
  expect(repaired.note).toBe("Bike recovered 3 Armor.");
  expect(repaired.owner?.id).toBe(mechanic);
  const asset = one<{ sheet_json: string; revision: number }>(
    "SELECT sheet_json, revision FROM group_assets WHERE id = ?",
    truck
  )!;
  expect(JSON.parse(asset.sheet_json)["armor-lost"]).toBe(3);
  expect(asset.revision).toBe(2);
  const personal = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", mechanic)!;
  expect(JSON.parse(personal.sheet_json)["ride.armor-lost"]).toBe(0);
  expect(coreRepairOptions(room, system.id, 102)).toBeUndefined();
});
