import { beforeEach, expect, it } from "vitest";
import { coreHeroPool } from "@devils-toys/shared";
import {
  activeChaseRoll,
  applyChaseCommand,
  CORE_CHASE_STATE,
  coreChaseInput,
  coreChaseView,
  keepChaseRoll
} from "./core-chase.js";
import { raiseCoreHeat, readCoreMission, writeCoreMission } from "./core-heat.js";
import { db, one } from "./db.js";
import { evaluateMatchingPool } from "./dice.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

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
          { key: "gritLost", label: "Grit lost", kind: "number", defaultValue: 0, meter: { max: 12, shape: "circle" } },
          {
            key: "adrenaline",
            label: "Adrenaline",
            kind: "number",
            defaultValue: 1,
            meter: { max: 6, shape: "circle" }
          },
          { key: "spotlight", label: "Spotlight", kind: "number", defaultValue: 0, meter: { max: 3, shape: "circle" } }
        ]
      },
      {
        id: "conditions",
        label: "Conditions",
        fields: ["confused", "tired", "nervous"].map((key) => ({
          key,
          label: key,
          kind: "checkbox",
          defaultValue: false
        }))
      }
    ]
  }
});
db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
  VALUES (101, 'special-driver', '', 'gm'), (102, 'special-passenger', '', 'player')`);
let room: number, driver: number, passenger: number, ride: number;

function view() {
  return coreChaseView(room, system.id, 101, true)!;
}
function command(type: string, data: Record<string, unknown> = {}, account = 101) {
  const chase = view();
  const input = type === "start" ? { type, ...data } : { type, chaseId: chase.id, version: chase.version, ...data };
  return applyChaseCommand(room, system.id, account, account === 101, coreChaseInput.parse(input));
}
function kept(account: number, dice: number[]) {
  const roll = activeChaseRoll(room, system.id, account)!;
  return keepChaseRoll(room, system.id, account, roll, evaluateMatchingPool(dice));
}
function sheet(id: number) {
  const row = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id);
  return JSON.parse(row!.sheet_json);
}

beforeEach(() => {
  room = createRoom({ name: "Special chase", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  driver = Number(add.run(room, system.id, 101, "Driver", '{"confused":true}').lastInsertRowid);
  passenger = Number(add.run(room, system.id, 102, "Passenger", "{}").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(driver, room);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, passenger);
  ride = Number(
    db
      .prepare("INSERT INTO group_assets (room_id, kind, name, sheet_json) VALUES (?, 'ride', 'Armored Ride', ?)")
      .run(room, '{"speed":3,"armor-capacity":6,"type.armored":true}').lastInsertRowid
  );
  command("start", {
    name: "Special chase",
    need: 18,
    revealNeed: false,
    rideId: ride,
    driverId: driver,
    heroes: [driver, passenger],
    speedModifier: 0,
    hotBoxes: [],
    eraseAtZero: false
  });
  const { group } = readCoreMission(room);
  const saved = group[CORE_CHASE_STATE] as Record<string, unknown>[];
  saved[0].adrenaline = 12;
  writeCoreMission(room, group);
});

it("uses Fiery Rain on each Hero’s next reaction and applies Obstacle Armor damage once", () => {
  command("special", { action: "fiery-rain" });
  command("special", { action: "obstacle", rideId: ride });
  expect(activeChaseRoll(room, system.id, 101)).toMatchObject({
    difficulty: "critical",
    modifier: -1,
    turn: "reaction",
    sceneTurn: "action",
    special: { label: "Obstacle", attribute: "nerves", skill: "cool" }
  });
  expect(() => command("advance")).toThrow("pending Special Action");
  const pending = activeChaseRoll(room, system.id, 101)!;
  kept(101, [1, 2]);
  expect(view()).toMatchObject({ speed: 3, ride: { armor: 5 }, director: { adrenaline: 10 } });
  expect(() => keepChaseRoll(room, system.id, 101, pending, evaluateMatchingPool([1, 2]))).toThrow("already kept");
  command("advance");
  expect(activeChaseRoll(room, system.id, 101)?.modifier).toBe(0);
  expect(activeChaseRoll(room, system.id, 102)?.modifier).toBe(-1);
});

it("applies the distinct Rush Hour, Jay-Walker, Scramble and Malfunction consequences", () => {
  command("special", { action: "rush-hour", rideId: ride });
  kept(101, [1, 2]);
  expect(view()).toMatchObject({ speed: 2, ride: { armor: 6 } });
  command("special", { action: "jay-walker", rideId: ride });
  kept(101, [1, 2]);
  expect(sheet(driver).nervous).toBe(true);
  command("special", { action: "scramble", rideId: ride });
  kept(102, [1, 2]);
  expect(sheet(passenger).confused).toBe(true);
  expect(view().ride?.armor).toBe(6);
  kept(101, [1, 2]);
  expect(sheet(driver)).toMatchObject({ confused: true, tired: true });
  expect(view().ride?.armor).toBe(5);
  command("special", { action: "malfunction", rideId: ride, heroId: passenger });
  expect(activeChaseRoll(room, system.id, 101)?.special).toBeUndefined();
  expect(activeChaseRoll(room, system.id, 102)?.special).toMatchObject({ skill: "fix" });
  kept(102, [1, 2]);
  expect(view()).toMatchObject({ speed: 1, ride: { armor: 4 }, director: { adrenaline: 5 } });
});

it("makes Bump skip one Hero’s next Action Turn and Faster applies a fixed Minimum Speed", () => {
  command("special", { action: "bump", rideId: ride });
  expect(view().heroes.some(({ skipsAction }) => skipsAction)).toBe(false);
  command("advance");
  kept(101, [3, 3, 3]);
  kept(102, [4, 4, 4]);
  command("advance");
  const skipped = view().heroes.filter(({ skipsAction }) => skipsAction);
  expect(skipped).toHaveLength(1);
  expect(activeChaseRoll(room, system.id, skipped[0].id === driver ? 101 : 102)).toBeUndefined();
  command("special", { action: "faster" });
  command("advance");
  kept(101, [3, 3, 3]);
  kept(102, [4, 4, 4]);
  command("advance");
  expect(view()).toMatchObject({ result: "lost", minimumTarget: 4 });
  expect(view().minimumRoll).toBeUndefined();
});

it("lets only the driver brake or accept Armor loss from Explosive Weapons", () => {
  command("special", { action: "explosive-weapons", rideId: ride });
  expect(view().special).toMatchObject({ driverChoice: true, heroes: [driver] });
  expect(() => command("driver-choice", { choice: "brake" }, 102)).toThrow("active driver");
  command("driver-choice", { choice: "brake" });
  expect(view()).toMatchObject({ speed: 1, ride: { armor: 6 } });
  command("special", { action: "explosive-weapons", rideId: ride });
  command("driver-choice", { choice: "continue" });
  expect(view()).toMatchObject({ speed: 1, ride: { armor: 3 }, director: { adrenaline: 6 } });
});

it("holds destruction at zero Armor until a Hero spends Spotlight or the Director confirms", () => {
  db.prepare("UPDATE group_assets SET sheet_json = ? WHERE id = ?").run(
    '{"speed":3,"armor-capacity":6,"armor-lost":6,"type.armored":true}',
    ride
  );
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run('{"spotlight":1}', passenger);
  const { group } = readCoreMission(room);
  writeCoreMission(room, { ...group, heat: 2 });
  raiseCoreHeat(room, system.id, "showdown");

  command("advance");
  const pendingPassengerRoll = activeChaseRoll(room, system.id, 102)!;
  kept(101, [1, 2]);
  expect(view()).toMatchObject({ speed: 2, ride: { armor: 0 }, rideRescue: { rideId: ride } });
  expect(coreChaseView(room, system.id, 102, false)?.rideRescue?.spotlight).toBe(1);
  expect(sheet(driver).gritLost).toBeUndefined();
  expect(activeChaseRoll(room, system.id, 102)).toBeUndefined();
  expect(() => keepChaseRoll(room, system.id, 102, pendingPassengerRoll, evaluateMatchingPool([1, 1, 1]))).toThrow(
    "pending Ride rescue"
  );
  expect(() => command("advance")).toThrow("pending Ride rescue");
  expect(() => command("confirm-ride-loss", { rideId: ride }, 102)).toThrow("Director");
  expect(() => command("save-ride", { rideId: ride, expectedSpotlight: 2 }, 102)).toThrow("Spotlight changed");
  command("save-ride", { rideId: ride, expectedSpotlight: 1 }, 102);
  expect(view()).toMatchObject({ speed: 2, ride: { armor: 0 }, note: expect.stringContaining("Showdown") });
  expect(view().rideRescue).toBeUndefined();
  expect(sheet(passenger)).toMatchObject({ spotlight: 0 });
  expect(sheet(driver).gritLost).toBeUndefined();
  expect(() => command("save-ride", { rideId: ride, expectedSpotlight: 1 }, 102)).toThrow("no pending");
  keepChaseRoll(room, system.id, 102, pendingPassengerRoll, evaluateMatchingPool([1, 1, 1]));

  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run('{"spotlight":1}', passenger);
  command("special", { action: "explosive-weapons", rideId: ride });
  command("driver-choice", { choice: "continue" });
  expect(view().rideRescue).toMatchObject({ rideId: ride });
  command("confirm-ride-loss", { rideId: ride });
  expect(view()).toMatchObject({ result: "lost", rides: [{ id: ride, status: "destroyed" }] });
  expect(sheet(driver).gritLost).toBe(6);
  expect(sheet(passenger)).toMatchObject({ spotlight: 1, gritLost: 6 });
});

it("runs the Gone in 60 Seconds deadline through the next Action Turn", () => {
  command("special", { action: "sixty-seconds" });
  command("advance");
  expect(view()).toMatchObject({ turn: "reaction", actionDeadline: 2 });
  kept(101, [3, 3, 3]);
  kept(102, [4, 4, 4]);
  command("advance");
  expect(view()).toMatchObject({ turn: "action", actionTurn: 2 });
  command("advance");
  expect(view()).toMatchObject({ result: "lost", note: expect.stringContaining("deadline expired") });
});

it("applies Car Jump’s Speed and Armor and awards Full Throttle once", () => {
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run(
    JSON.stringify({
      adrenaline: 2,
      nervous: true,
      feats: ["Car Jump", { catalogueId: "outgunned/core/feat/full-throttle", title: "Full Throttle!" }]
    }),
    driver
  );
  kept(101, [1, 1, 1]);
  command("advance");
  kept(101, [4, 4, 4]);
  kept(102, [5, 5, 5]);
  command("advance");
  expect(view()).toMatchObject({ turn: "action", speed: 4, driverFeats: { carJump: true, adrenaline: 2 } });
  const pending = activeChaseRoll(room, system.id, 101)!;
  expect(() => command("car-jump", { goal: "speed", expectedAdrenaline: 2 }, 102)).toThrow("participating driver");
  command("car-jump", { goal: "speed", expectedAdrenaline: 2 });
  expect(view()).toMatchObject({ speed: 6, ride: { armor: 5 }, note: expect.stringContaining("Full Throttle!") });
  expect(sheet(driver).adrenaline).toBe(2);
  expect(() => keepChaseRoll(room, system.id, 101, pending, evaluateMatchingPool([2, 2, 2]))).toThrow("already kept");
  command("advance");
  const reaction = activeChaseRoll(room, system.id, 101)!;
  expect(reaction).toMatchObject({ ignoresNervous: true, modifier: 0 });
  expect(
    coreHeroPool(
      {
        id: driver,
        name: "Driver",
        broken: true,
        attributes: [{ key: "nerves", label: "Nerves", score: 3, condition: "Nervous" }],
        skills: [{ key: "drive", label: "Drive", score: 2 }]
      },
      "nerves",
      "drive",
      reaction.modifier,
      false,
      0,
      false,
      reaction.ignoresNervous
    )?.penalties
  ).toEqual(["Broken"]);
  kept(101, [1, 2]);
  kept(102, [4, 4, 4]);
  command("advance");
  command("car-jump", { goal: "speed", expectedAdrenaline: 2 });
  expect(view()).toMatchObject({ speed: 6, ride: { armor: 3 } });
  expect(sheet(driver).adrenaline).toBe(1);
});

it("clears an Obstacle with Car Jump on a surface Ride and uses the Action Turn", () => {
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run('{"adrenaline":2,"feats":["Car Jump"]}', driver);
  db.prepare("UPDATE group_assets SET sheet_json = ? WHERE id = ?").run(
    '{"speed":3,"armor-capacity":6,"type.flying":true}',
    ride
  );
  command("special", { action: "obstacle", rideId: ride });
  expect(() => command("car-jump", { goal: "barrier", expectedAdrenaline: 2 })).toThrow("land or water");
  expect(sheet(driver).adrenaline).toBe(2);
  db.prepare("UPDATE group_assets SET sheet_json = ? WHERE id = ?").run(
    '{"speed":3,"armor-capacity":6,"type.nautical":true}',
    ride
  );
  expect(view().driverFeats).toMatchObject({ barrier: true, carJump: true });
  command("car-jump", { goal: "barrier", expectedAdrenaline: 2 });
  expect(view()).toMatchObject({ speed: 3, ride: { armor: 5 } });
  expect(view().special).toBeUndefined();
  expect(activeChaseRoll(room, system.id, 101)).toBeUndefined();
  expect(sheet(driver).adrenaline).toBe(1);
});

it("makes a winning Crazy Stunt leave a destroyed Ride and spends one Adrenaline", () => {
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run(
    '{"adrenaline":2,"feats":["Crazy Stunt"]}',
    driver
  );
  const { group } = readCoreMission(room);
  const [chase] = group[CORE_CHASE_STATE] as { filled: number }[];
  chase.filled = 17;
  writeCoreMission(room, group);
  expect(() => command("crazy-stunt", { expectedAdrenaline: 1 })).toThrow("Review the driver’s Adrenaline");
  command("crazy-stunt", { expectedAdrenaline: 2 });
  expect(view()).toMatchObject({ filled: 18, result: "won", rides: [{ id: ride, status: "destroyed" }] });
  expect(view().note).toMatch(/Crazy Stunt.*(Heads|Tails).*The Heroes won the chase/);
  expect(sheet(driver).adrenaline).toBe(1);
  const asset = one<{ sheet_json: string }>("SELECT sheet_json FROM group_assets WHERE id = ?", ride)!;
  expect(JSON.parse(asset.sheet_json)["core.ride-destroyed"]).toBe(true);
});

it("fills the coin outcome’s Need and ends a chase if Crazy Stunt destroys its last Ride short of the goal", () => {
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run(
    '{"adrenaline":1,"feats":["Crazy Stunt"]}',
    driver
  );
  command("crazy-stunt", { expectedAdrenaline: 1 });
  const chase = view();
  expect(chase.note).toMatch(/Heads|Tails/);
  expect(chase.filled).toBe(chase.note?.includes("Tails") ? 5 : 1);
  expect(chase).toMatchObject({ result: "lost", rides: [{ id: ride, status: "destroyed" }] });
});
