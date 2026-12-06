import { expect, it } from "vitest";
import {
  activeChaseRoll,
  applyChaseCommand,
  coreChaseInput,
  coreChaseView,
  coreChaseViews,
  keepChaseRoll
} from "./core-chase.js";
import { db, one } from "./db.js";
import { evaluateMatchingPool } from "./dice.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("fills Need at the Action Turn boundary and damages a Ride only for a failed driver reaction", () => {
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
            {
              key: "adrenaline",
              label: "Adrenaline",
              kind: "number",
              defaultValue: 1,
              meter: { max: 6, shape: "circle" }
            }
          ]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'chase-driver', '', 'gm'), (102, 'chase-passenger', '', 'player')`);
  const room = createRoom({ name: "Chase", system: system.id, theme: "used", gmAccountId: 101 });
  const character = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, '{}')"
  );
  const driver = Number(character.run(room, system.id, 101, "Driver").lastInsertRowid);
  const passenger = Number(character.run(room, system.id, 102, "Passenger").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(driver, room);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, passenger);
  const rideId = Number(
    db
      .prepare("INSERT INTO group_assets (room_id, kind, name, sheet_json) VALUES (?, 'ride', 'Ride', ?)")
      .run(room, JSON.stringify({ speed: 3, "armor-capacity": 3, "armor-lost": 2 })).lastInsertRowid
  );
  const view = () => coreChaseView(room, system.id, 101, true)!;

  function direct(type: string, fields: Record<string, unknown> = {}) {
    const chase = view();
    const body =
      type === "start" ? { type, ...fields } : { type, chaseId: chase.id, version: chase.version, ...fields };
    applyChaseCommand(room, system.id, 101, true, coreChaseInput.parse(body));
  }
  function keep(account: number, dice: number[]) {
    const roll = activeChaseRoll(room, system.id, account)!;
    keepChaseRoll(room, system.id, account, roll, evaluateMatchingPool(dice));
    return roll;
  }

  direct("start", {
    name: "Run",
    need: 16,
    revealNeed: false,
    rideId,
    driverId: driver,
    heroes: [driver, passenger],
    speedModifier: 0,
    hotBoxes: [3, 6, 9],
    eraseAtZero: false
  });
  expect(coreChaseView(room, system.id, 102, false)?.need).toBeUndefined();
  const spent = keep(101, [2, 2, 2, 2]);
  expect(view()).toMatchObject({ speed: 5, filled: 0 });
  expect(() => keepChaseRoll(room, system.id, 101, spent, evaluateMatchingPool([1, 2]))).toThrow("already kept");
  keep(102, [3, 3, 3]);
  expect(view()).toMatchObject({ speed: 6, filled: 0 });
  direct("advance");
  expect(view()).toMatchObject({ filled: 6, turn: "reaction", director: { adrenaline: 2 } });
  expect(activeChaseRoll(room, system.id, 101)).toMatchObject({ difficulty: "critical", modifier: -1 });
  keep(102, [1, 2]);
  expect(view()).toMatchObject({ speed: 5, ride: { armor: 1 } });
  expect(() => direct("advance")).toThrow("Each participating Hero");
  keep(101, [2, 2]);
  expect(view()).toMatchObject({ speed: 4, ride: { armor: 0 } });
  direct("advance");
  expect(activeChaseRoll(room, system.id, 101)).toMatchObject({ gamble: true, modifier: 0 });
  direct("advance");
  keep(101, [1, 2]);
  expect(view()).toMatchObject({ result: "lost", note: expect.stringContaining("exploded") });
  for (const id of [driver, passenger]) {
    const sheet = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id);
    expect(JSON.parse(sheet!.sheet_json).gritLost).toBe(6);
  }

  db.exec(
    "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (103, 'parallel-driver', '', 'player')"
  );
  const third = Number(character.run(room, system.id, 103, "Parallel driver").lastInsertRowid);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 103, 'player', ?)"
  ).run(room, third);
  const makeRide = db.prepare("INSERT INTO group_assets (room_id, kind, name, sheet_json) VALUES (?, 'ride', ?, ?)");
  const replacement = Number(makeRide.run(room, "Replacement Ride", '{"speed":3,"armor-lost":3}').lastInsertRowid);
  const secondRide = Number(makeRide.run(room, "Second Ride", '{"speed":0}').lastInsertRowid);
  const thirdRide = Number(makeRide.run(room, "Parallel Ride", '{"speed":2}').lastInsertRowid);
  const shared = {
    name: "Shared objective",
    need: 10,
    revealNeed: false,
    heroes: [driver, passenger],
    rides: [
      { rideId: replacement, driverId: driver, heroes: [driver] },
      { rideId: secondRide, driverId: passenger, heroes: [passenger] }
    ],
    speedModifier: 0,
    hotBoxes: [],
    eraseAtZero: false
  };
  expect(() => direct("start", { ...shared, rides: [{ ...shared.rides[0], rideId }, shared.rides[1]] })).toThrow(
    "available Core Ride"
  );
  direct("start", shared);
  const separate = {
    name: "Parallel objective",
    need: 8,
    revealNeed: true,
    heroes: [third],
    rides: [{ rideId: thirdRide, driverId: third, heroes: [third] }],
    speedModifier: 0,
    hotBoxes: [],
    eraseAtZero: false
  };
  expect(() => direct("start", shared)).toThrow("free to join");
  expect(() =>
    direct("start", { ...separate, rides: [{ rideId: replacement, driverId: third, heroes: [third] }] })
  ).toThrow("available Core Ride");
  direct("start", separate);
  const viewOf = (name: string) => coreChaseViews(room, system.id, 102, false).find((entry) => entry.name === name)!;
  expect(viewOf(shared.name)).toMatchObject({ speed: 1, filled: 0, rides: [{ id: replacement }, { id: secondRide }] });
  expect(viewOf(shared.name).need).toBeUndefined();
  expect(viewOf(separate.name)).toMatchObject({ speed: 2, filled: 0, need: 8 });
  keep(103, [3, 3, 3]);
  expect(viewOf(separate.name).speed).toBe(3);
  expect(viewOf(shared.name).speed).toBe(1);
  direct("advance");
  keep(101, [1, 2]); // Only the crew of the Ride that was already at zero Armor is removed.
  expect(viewOf(shared.name)).toMatchObject({
    filled: 1,
    heroes: [{ id: passenger }],
    rides: [{ status: "destroyed" }, { id: secondRide }]
  });
  expect(viewOf(shared.name).result).toBeUndefined();
  expect(viewOf(separate.name)).toMatchObject({ speed: 3, turn: "action" });
  const savedPassenger = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", passenger);
  expect(JSON.parse(savedPassenger!.sheet_json).gritLost).toBe(6);
  keep(102, [3, 3, 3]);
  direct("advance");
  expect(viewOf(shared.name)).toMatchObject({ turn: "action", actionTurn: 2 });
});
