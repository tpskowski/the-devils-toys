import { expect, it } from "vitest";
import { coreStartingSheet, coreWeaponAmmo, slotWeapon } from "@devils-toys/shared";
import { applyCoreFeat, coreFeatInput, coreFeatView } from "./core-hero-feats.js";
import { applyCoreTimeOut, coreTimeOutView, timeOutInput } from "./core-time-out.js";
import { readCoreMission } from "./core-heat.js";
import { db, one } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("starts a Cash Flow Hero with three Cash", () => {
  const cashFlow = "outgunned/core/feat/cash-flow";
  const definition = {
    attributes: [
      { key: "focus", label: "Focus" },
      { key: "smooth", label: "Smooth" }
    ],
    skills: [{ key: "know", label: "Know" }],
    roles: [{ id: "role", label: "Role", attributes: ["focus"], skills: [], feats: [cashFlow, "other"], gear: [] }],
    tropes: [{ id: "trope", label: "Trope", attributes: ["smooth"], skills: [], feats: ["trope-feat"] }],
    feats: [
      { catalogueId: cashFlow, title: "Cash Flow" },
      { catalogueId: "other", title: "Other" },
      { catalogueId: "trope-feat", title: "Trope Feat" }
    ],
    youngFeat: "young"
  };
  expect(
    coreStartingSheet(definition, {
      role: "role",
      trope: "trope",
      tropeAttribute: "smooth",
      age: "Adult",
      job: "Job",
      catchphrase: "Catchphrase",
      flaw: "Flaw",
      freeSkills: ["know", "know"],
      roleFeats: [cashFlow, "other"],
      tropeFeat: "trope-feat",
      gear: []
    }).cash
  ).toBe(3);
});

it("loads starting spares for reloadable weapons and records other grants as notes", () => {
  const gear = [
    { label: "Clothes", choices: [{ label: "Clothes" }] },
    { label: "Ride", choices: [{ label: "Car", rideSpeed: 0, mag: "Machine Gun" }] },
    { label: "Pistol with Silencer", choices: [{ label: "Pistol with Silencer", mag: "Pistol" }] },
    { label: "Bow or Pistol", choices: [{ label: "Bow" }, { label: "Pistol", mag: "Pistol" }] },
    { label: "Rifle", choices: [{ label: "Rifle", mag: "Rifle" }] },
    { label: "Revolver", choices: [{ label: "Revolver", mag: "Revolver" }] },
    { label: "Knife", choices: [{ label: "Knife" }] }
  ];
  const definition = {
    attributes: [
      { key: "focus", label: "Focus" },
      { key: "smooth", label: "Smooth" }
    ],
    skills: [{ key: "know", label: "Know" }],
    roles: [{ id: "role", label: "Role", attributes: ["focus"], skills: [], feats: ["first", "second"], gear }],
    tropes: [{ id: "trope", label: "Trope", attributes: ["smooth"], skills: [], feats: ["trope-feat"] }],
    feats: ["first", "second", "trope-feat"].map((id) => ({ catalogueId: id, title: id })),
    youngFeat: "young"
  };
  const sheet = coreStartingSheet(
    definition,
    {
      role: "role",
      trope: "trope",
      tropeAttribute: "smooth",
      age: "Adult",
      job: "",
      catchphrase: "",
      flaw: "",
      freeSkills: ["know", "know"],
      roleFeats: ["first", "second"],
      tropeFeat: "trope-feat",
      gear: gear.map(() => ({ choice: 0 }))
    },
    () => new Set([1, 3])
  );
  expect(sheet.inventory).toEqual(["Clothes", "Pistol with Silencer", "Bow", "Rifle", "Revolver", "Knife"]);
  expect(sheet).toHaveProperty(["ride.name"], "Car");
  expect(coreWeaponAmmo(slotWeapon(sheet, "inventory", 1), false)).toEqual({ loaded: true, reserve: 1 });
  expect(coreWeaponAmmo(slotWeapon(sheet, "inventory", 3), false)).toEqual({ loaded: true, reserve: 1 });
  expect(slotWeapon(sheet, "inventory", 0)).toBeUndefined();
  expect(slotWeapon(sheet, "inventory", 2)).toBeUndefined();
  expect(slotWeapon(sheet, "inventory", 4)).toBeUndefined();
  expect(slotWeapon(sheet, "inventory", 5)).toBeUndefined();
  expect(sheet.mags).toBe("1 Mag (Machine Gun)\n1 Mag (Revolver)");
});

it("applies a named session once and pays Cash calls at the following Time-Out", () => {
  const system = installToybox();
  registerSystem({
    ...system,
    characterSheet: {
      lists: [{ key: "inventory", label: "Gear", slots: ["1", "2"] }],
      sections: [
        {
          id: "resources",
          label: "Resources",
          fields: [
            { key: "cash", label: "Cash", kind: "number", defaultValue: 1, meter: { max: 5, shape: "dollar" } },
            {
              key: "adrenaline",
              label: "Adrenaline",
              kind: "number",
              defaultValue: 1,
              meter: { max: 6, shape: "circle" }
            },
            {
              key: "gritLost",
              label: "Grit loss",
              kind: "number",
              defaultValue: 0,
              meter: { max: 12, shape: "circle" }
            }
          ]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'player', '', 'player')`);
  const room = createRoom({ name: "Hero Feats", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  const director = Number(
    add.run(room, system.id, 101, "Director Hero", '{"cash":3,"feats":["Cash Flow"]}').lastInsertRowid
  );
  const player = Number(
    add.run(
      room,
      system.id,
      102,
      "Player Hero",
      JSON.stringify({
        cash: 4,
        adrenaline: 2,
        inventory: ["Map"],
        feats: [
          { catalogueId: "outgunned/core/feat/cash-flow", title: "Cash Flow" },
          "Always Prepared",
          "I'll Make A Phone Call"
        ]
      })
    ).lastInsertRowid
  );
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(
    director,
    room
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, player);
  const feat = (account: number, command: Record<string, unknown>) =>
    applyCoreFeat(
      room,
      system.id,
      account,
      account === 101,
      coreFeatInput.parse({ revision: readCoreMission(room).revision, ...command })
    );
  function scene(account: number, command: Record<string, unknown>) {
    const scene = coreTimeOutView(room, system.id, account).scene;
    return applyCoreTimeOut(
      room,
      system.id,
      account,
      account === 101,
      timeOutInput.parse({ ...(scene ? { sceneId: scene.id, revision: scene.revision } : {}), ...command })
    );
  }
  const sheet = (id: number) =>
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id)!.sheet_json);
  const start = { type: "start-session", name: "Session One", excluded: [player] };
  expect(() => feat(102, start)).toThrow("Director starts");
  expect(feat(101, start).affected.map(({ id }) => id)).toEqual([director]);
  expect([sheet(director).cash, sheet(player).cash]).toEqual([4, 4]);
  expect(() => feat(101, { ...start, name: "session  one" })).toThrow("already started");
  expect(() => feat(101, { type: "prepare", kind: "gear", detail: "Radio", expectedAdrenaline: 1 })).toThrow(
    "needs this Feat"
  );
  feat(102, { type: "prepare", kind: "gear", detail: "Pocket radio", expectedAdrenaline: 2 });
  expect(sheet(player)).toMatchObject({ adrenaline: 1, inventory: ["Map", "Pocket radio"] });
  expect(() => feat(102, { type: "prepare", kind: "gear", detail: "Additional gear", expectedAdrenaline: 1 })).toThrow(
    "insufficient room"
  );
  expect(sheet(player).adrenaline).toBe(1);

  scene(101, { type: "start", showdown: false });
  const call = { type: "phone", expectedAdrenaline: 1, request: { kind: "cash", amount: 3, contact: "A friend" } };
  feat(102, call);
  expect(sheet(player)).toMatchObject({ cash: 4, adrenaline: 0 });
  expect(coreFeatView(room, system.id, 101, false).contacts).toHaveLength(0);
  expect(coreFeatView(room, system.id, 102, false).contacts).toHaveLength(1);
  expect(
    coreTimeOutView(room, system.id, 102).scene?.heroes.find(({ id }) => id === player)?.contactArrivals
  ).toBeUndefined();
  scene(101, { type: "pass" });
  scene(102, { type: "pass" });
  scene(101, { type: "end" });
  scene(101, { type: "start", showdown: false });
  expect(sheet(player).cash).toBe(5);
  expect(coreFeatView(room, system.id, 102, false).contacts).toHaveLength(0);
  expect(coreTimeOutView(room, system.id, 102).scene?.heroes.find(({ id }) => id === player)).toMatchObject({
    remaining: 2,
    contactArrivals: ["A friend delivered 1 Cash."]
  });
});
