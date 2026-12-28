import http from "node:http";
import express from "express";
import * as attackDice from "./dcc-attack-dice.js";
import * as diceModule from "./dice.js";
import { rollDice } from "./dice.js";
import { vi, beforeAll, beforeEach, afterAll, expect, it } from "vitest";
import type { CharacterFieldDefinition, CharacterSheetDefinition, CharacterRuleContext } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { installToybox, toyboxRepo } from "./test-fixture.js";
import { readSystemRepoDirectory } from "./system-repo.js";
import { writeSystemBundle } from "./system-install.js";
import { registerSystem } from "./systems.js";
import { createRoom } from "./rooms.js";
import { dccAttackRouter } from "./dcc-attack-route.js";
import { newGear } from "@devils-toys/shared";
import { encounterRouter, visibleEncounter } from "./encounters.js";
import { characterRouter, updateCharacter } from "./characters.js";

installToybox();
const bundle = readSystemRepoDirectory(toyboxRepo());
bundle.system.npcStatblock.fields = [
  ...bundle.system.npcStatblock.fields,
  { key: "activeFeats", label: "Active Enemy Feats", kind: "text", editableInEncounter: true }
];
const track: CharacterFieldDefinition = {
  key: "gritLost",
  label: "Grit lost",
  kind: "number",
  defaultValue: 0,
  inEncounter: true,
  meter: {
    max: 12,
    shape: "shield",
    clickable: true,
    capacityKey: "capacity",
    markers: [{ at: 12, label: "Hot", reminder: "Gain 2 adrenaline" }]
  }
};
bundle.system.characterSheet.sections = [
  ...bundle.system.characterSheet.sections,
  { id: "grit", label: "Grit", fields: [track] }
];
const alternate: CharacterSheetDefinition = {
  ...bundle.system.characterSheet,
  sections: bundle.system.characterSheet.sections
    .map((section) => ({
      ...section,
      fields: section.fields.filter((field) => !["hpCurrent", "hpMax", "gritLost"].includes(field.key))
    }))
    .concat([
      {
        id: "strain",
        label: "Strain",
        fields: [
          {
            ...track,
            key: "strainLost",
            label: "Strain lost",
            meter: { ...track.meter!, markers: [{ at: 12, label: "Power", reminder: "Gain 1 power" }] }
          }
        ]
      }
    ])
};
bundle.system.composition = {
  defaultBase: "core",
  bases: [
    { id: "core", label: "Core", modules: ["base-core"], characterRequires: [], mechanics: {} },
    {
      id: "super",
      label: "Super",
      modules: ["base-super"],
      characterRequires: ["powers"],
      mechanics: {},
      characterSheet: alternate
    }
  ],
  modules: [
    { id: "base-core", label: "Core", kind: "base", requires: [], contentModules: [] },
    { id: "base-super", label: "Super", kind: "base", requires: ["powers"], contentModules: [] },
    { id: "powers", label: "Powers", kind: "mechanic", requires: [], contentModules: [] },
    {
      id: "limits",
      label: "Capacity",
      kind: "mechanic",
      requires: [],
      contentModules: [],
      characterSheet: {
        scope: "character",
        sections: [
          {
            id: "limits",
            label: "Limits",
            fields: [{ key: "capacity", label: "Capacity", kind: "number", defaultValue: 12 }]
          }
        ]
      }
    }
  ],
  mechanicVariants: []
};
// Exercise the complete installer, including schema and cross-reference validation.
writeSystemBundle(bundle);
registerSystem(bundle.system);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (841, 'resource-gm', '', 'gm'), (842, 'resource-player', '', 'player'), (843, 'resource-other', '', 'player')"
).run();
const server = http.createServer(
  express()
    .use(express.json())
    .use((req: AuthedRequest, _res, next) => {
      const id = Number(req.headers["test-account"] ?? 842);
      req.account = {
        id,
        username: id === 841 ? "resource-gm" : "resource-player",
        isAdmin: false,
        role: id === 841 ? "gm" : "player"
      };
      next();
    })
    .use(dccAttackRouter)
    .use(encounterRouter)
    .use(characterRouter)
);
let origin: string, room: number, limitedRoom: number, encounter: number;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});
beforeEach(() => {
  db.prepare("DELETE FROM characters").run();
  db.prepare("DELETE FROM rooms").run();
  room = createRoom({
    name: "Resources",
    system: bundle.system.id,
    theme: "used",
    gmAccountId: 841,
    configuration: { base: "core", modules: ["powers", "limits"], resolutions: {} }
  });
  limitedRoom = createRoom({ name: "Limited", system: bundle.system.id, theme: "used", gmAccountId: 841 });
  for (const roomId of [room, limitedRoom])
    for (const id of [842, 843])
      db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'player')").run(roomId, id);
  encounter = Number(
    db
      .prepare("INSERT INTO encounters (room_id, name, active, created_by) VALUES (?, 'Resources encounter', 1, 841)")
      .run(room).lastInsertRowid
  );
});
function character(profile = "core", modules: string[] = [], owner = 842) {
  const sheet = {
    gritLost: 3,
    strainLost: 11,
    capacity: 7,
    hpCurrent: 4,
    hpMax: 6,
    bullets: 2,
    notes: "Keep",
    adrenaline: 1
  };
  const context: CharacterRuleContext = { profile, modules, resolutions: {} };
  const id = Number(
    db
      .prepare(
        "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json, rule_context_json) VALUES (?, ?, ?, 'Resource Hero', ?, ?)"
      )
      .run(room, bundle.system.id, owner, JSON.stringify(sheet), JSON.stringify(context)).lastInsertRowid
  );
  const combatant = Number(
    db
      .prepare(
        "INSERT INTO encounter_combatants (encounter_id, kind, character_id, name, side) VALUES (?, 'character', ?, 'Resource Hero', 'party')"
      )
      .run(encounter, id).lastInsertRowid
  );
  return { id, combatant, sheet };
}
function saved(id: number) {
  return JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id)!.sheet_json);
}
async function request(path: string, method = "GET", body?: unknown, account = 842) {
  const response = await fetch(origin + path, {
    method,
    headers: { "Content-Type": "application/json", "test-account": String(account) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
}
const path = (combatant?: number, roomId = room, encounterId = encounter) =>
  `/rooms/${roomId}/encounters/${encounterId}${combatant ? `/combatants/${combatant}` : ""}`;

it("carries the scout focus into damage once, including a same-round critical", async () => {
  const { id } = character();
  const sheet = {
    ...saved(id),
    class: "scout",
    level: 1,
    weapons: "Club",
    meleeDamage: 2,
    criticalDie: "1d12",
    criticalTable: "III"
  };
  db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify(sheet), id);
  registerSystem({
    ...bundle.system,
    dccAdvancement: {
      modifiers: [],
      classes: { scout: { rows: [{ attack: "+d3" }] } },
      combat: {
        dice: [20],
        baseDie: 20,
        fumbleFace: 1,
        reuseDeedClasses: ["scout"],
        maneuver: {
          label: "Focus",
          title: "Focus",
          minimum: 2,
          help: ["Declare before rolling."],
          dialog: { choices: [{ value: "" }, { value: "Push" }, { value: "Custom" }] }
        },
        mightyDeeds: [{ name: "Push", effects: ["Step back", "Fall prone"] }],
        backstabClasses: [],
        augurEffects: {},
        tables: { III: [{ text: "Critical" }] }
      }
    } as unknown as import("@devils-toys/shared").DccAdvancement
  });
  const first = rollDice("1d20", () => 0.45);
  const dice = vi
    .spyOn(attackDice, "rollDccAttackDice")
    .mockReturnValueOnce({ ...first, rolls: [10, 3], total: 13 })
    .mockReturnValueOnce(rollDice("1d20", () => 0.99));
  const attack = async (sameRound: boolean) => {
    const response = await request(`/rooms/${room}/characters/${id}/weapon-attack`, "POST", {
      weapon: "Club",
      sides: 20,
      mode: "melee",
      damage: sameRound ? "4" : "1d10",
      mightyDeed: { name: sameRound ? "Custom" : "Push" },
      adjustment: 0,
      sameRound
    });
    expect(response.status).toBe(200);
    return response.data.message;
  };
  try {
    const normal = await attack(false);
    const critical = await attack(true);
    expect(normal.dccAttack.mightyDeed.effect).toBe("Fall prone");
    expect(critical.dccAttack.mightyDeed.name).toBe("Custom");
    expect(critical.dccAttack.mightyDeed.description).toBeUndefined();
    expect(dice.mock.calls).toEqual([
      [20, "d3"],
      [20, ""]
    ]);
    for (const [source, action] of [
      [normal, "damage"],
      [critical, "critical"]
    ]) {
      expect(source.dccAttack.actions.damage.modifier).toBe(5);
      const result = await request(`/rooms/${room}/dcc-attacks/${source.id}/${action}`, "POST", {});
      expect(result.status).toBe(200);
      const { body, detail } = result.data.message;
      if (action === "damage") {
        expect(detail).toMatch(/^\[\d+\] \+2 \+3 \(focus\)$/);
        const base = Number(detail.slice(1, detail.indexOf("]")));
        expect(body).toContain("damage → " + (base + 5));
      } else {
        expect(body).toContain("weapon damage → 9");
        expect(detail).toContain("4 fixed damage +2 +3 (focus)");
      }
    }
  } finally {
    dice.mockRestore();
    registerSystem(bundle.system);
  }
});

it("advances rounds for equipment abilities without deed classes", async () => {
  registerSystem({
    ...bundle.system,
    dccAdvancement: {
      combat: { equipmentAttacks: { bash: { oncePerRound: true } } }
    } as unknown as import("@devils-toys/shared").DccAdvancement
  });
  try {
    expect(visibleEncounter(841, room, encounter)?.dccRound).toBe(1);
    expect((await request(path() + "/dcc-next-round", "POST", { expectedRound: 1 }, 841)).status).toBe(204);
    expect(visibleEncounter(841, room, encounter)?.dccRound).toBe(2);
  } finally {
    registerSystem(bundle.system);
  }
});

it("keeps edited armor totals and applies inventory-only deltas on the server", () => {
  const { id } = character();
  const initial = { ...saved(id), dccInventory: [], armorClass: 10, speed: "30 ft", ancestry: "human" };
  db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify(initial), id);
  registerSystem({
    ...bundle.system,
    dccAdvancement: {
      modifiers: [],
      inventory: { unarmoredFumble: "1d4" },
      creation: {
        coinValues: {},
        abilityOrder: [],
        augurNames: {},
        ancestries: { human: { prefixes: [], speed: 30 } },
        baseArmorClass: 10
      }
    } as unknown as import("@devils-toys/shared").DccAdvancement
  });
  try {
    const armor = { ...newGear("armor", "coat", "Coat"), equipped: true, ac: 4, speed: -5, penalty: -2 };
    const sheet = { ...initial, dccInventory: [armor], armorClass: 16, speed: "35 ft" };
    expect(updateCharacter(842, room, id, { sheet })).not.toHaveProperty("error");
    expect(saved(id)).toMatchObject({ armorClass: 16, speed: "35 ft", dccArmorPenalty: -2 });
    expect(updateCharacter(842, room, id, { sheetPatch: { dccInventory: [] } })).not.toHaveProperty("error");
    expect(saved(id)).toMatchObject({ armorClass: 12, speed: "40 ft", dccArmorPenalty: 0 });
    const echoed = { ...saved(id), dccInventory: [armor] };
    expect(updateCharacter(842, room, id, { sheet: echoed })).not.toHaveProperty("error");
    expect(saved(id)).toMatchObject({ armorClass: 16, speed: "35 ft", dccArmorPenalty: -2 });
    const adjusted = { ...saved(id), dccInventory: [] };
    expect(updateCharacter(842, room, id, { sheet: adjusted, dccArmorTotalsApplied: true })).not.toHaveProperty(
      "error"
    );
    expect(saved(id)).toMatchObject({ armorClass: 16, speed: "35 ft", dccArmorPenalty: 0 });
  } finally {
    registerSystem(bundle.system);
  }
});

it("rolls the individual variant with each participant's own dexterity", async () => {
  const first = character(),
    second = character();
  for (const [id, dexModifier] of [
    [first.id, -5],
    [second.id, 5]
  ]) {
    db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify({ ...saved(id), dexModifier }), id);
  }
  db.prepare("UPDATE encounters SET individual_initiative=1 WHERE id=?").run(encounter);
  registerSystem({
    ...bundle.system,
    initiative: {
      ...bundle.system.initiative,
      allowIndividualVariant: true,
      sideOrder: "roll",
      roll: { dice: "1d6", label: "Initiative", modifierFrom: "dex" }
    }
  });
  try {
    const result = await request(path() + "/roll-initiative", "POST", {}, 841);
    expect(result.status).toBe(200);
    const value = (id: number) =>
      one<{ initiative: number }>("SELECT initiative FROM encounter_combatants WHERE id=?", id)!.initiative;
    expect(value(first.combatant)).toBeLessThanOrEqual(1);
    expect(value(second.combatant)).toBeGreaterThanOrEqual(6);
  } finally {
    registerSystem(bundle.system);
  }
});

it("applies sheet initiative only to included characters in the active encounter and allows GM corrections", async () => {
  const { id, combatant } = character();
  character();
  const sheet = { ...saved(id), class: "warrior", level: 2, agilityModifier: 1, weapons: "Battleaxe (1d10)" };
  db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify(sheet), id);
  const inactive = db
    .prepare("INSERT INTO encounters (room_id,name,created_by) VALUES (?,'Later',841)")
    .run(room).lastInsertRowid;
  db.prepare(
    "INSERT INTO encounter_combatants (encounter_id,kind,character_id,name,side) VALUES (?,'character',?,'Later','party')"
  ).run(inactive, id);
  registerSystem({
    ...bundle.system,
    initiative: {
      ...bundle.system.initiative,
      model: "individual",
      sideOrder: "roll",
      roll: { dice: "1d20", label: "Initiative" }
    },
    dccAdvancement: {
      modifiers: [],
      classes: { warrior: { promotion: { initiativePerLevel: true } } },
      inventory: { armor: {}, unarmoredFumble: "1d4" },
      combat: {
        twoHandedWeapons: ["battleaxe"],
        classWeapons: {},
        backstabClasses: [],
        missileWeapons: [],
        closeStrengthWeapons: [],
        backstabWeapons: {}
      },
      creation: { coinValues: {}, abilityOrder: [] }
    } as unknown as import("@devils-toys/shared").DccAdvancement
  });
  const rollPath = `/rooms/${room}/characters/${id}/check`;
  const roll = { key: "initiative", twoHanded: true };
  const value = () =>
    one<{ initiative: number | null }>("SELECT initiative FROM encounter_combatants WHERE id=?", combatant)!.initiative;
  try {
    expect((await request(rollPath, "POST", roll, 843)).status).toBe(404);
    const result = await request(rollPath, "POST", roll);
    expect(result.status).toBe(200);
    expect(value()).toBeGreaterThanOrEqual(4);
    expect(value()).toBeLessThanOrEqual(19);
    expect(result.data.message.body).toContain("1d16+3 → " + value());
    expect(
      one("SELECT id FROM encounter_combatants WHERE id<>? AND initiative IS NOT NULL", combatant)
    ).toBeUndefined();
    expect((await request(path(combatant), "PATCH", { initiative: 40 })).status).toBe(403);
    expect((await request(path(combatant), "PATCH", { initiative: -2 }, 841)).status).toBe(200);
    expect(value()).toBe(-2);
    const gmRoll = path() + "/roll-initiative";
    const rolls = vi.spyOn(diceModule, "rollDice");
    try {
      expect((await request(gmRoll, "POST", {}, 841)).status).toBe(200);
      expect(rolls).toHaveBeenCalledWith("1d16+3");
    } finally {
      rolls.mockRestore();
    }
    expect(value()).toBeGreaterThanOrEqual(4);
    expect(value()).toBeLessThanOrEqual(19);
    expect(
      one("SELECT id FROM encounter_combatants WHERE encounter_id=? AND initiative IS NOT NULL", inactive)
    ).toBeUndefined();
    expect((await request(path(combatant), "PATCH", { initiative: -2 }, 841)).status).toBe(200);
    db.prepare("UPDATE encounter_combatants SET included=0 WHERE id=?").run(combatant);
    expect((await request(rollPath, "POST", roll)).status).toBe(200);
    expect((await request(gmRoll, "POST", {}, 841)).status).toBe(200);
    expect(value()).toBe(-2);
    expect((await request(path(combatant), "PATCH", { initiative: null }, 841)).status).toBe(200);
    expect(value()).toBeNull();
  } finally {
    registerSystem(bundle.system);
  }
});
it("ignores a departed visitor when waiting, marking and dealing initiative cards", async () => {
  registerSystem({
    ...bundle.system,
    initiative: {
      ...bundle.system.initiative,
      model: "cards",
      cards: { size: 3, slotsFrom: "turns", firstRoundPicks: true, waiting: true }
    }
  });
  try {
    const visitor = character();
    const first = character();
    const second = character();
    db.prepare("UPDATE rooms SET show_other_room_characters = 1 WHERE id = ?").run(room);
    db.prepare("UPDATE characters SET origin_room_id = ? WHERE id = ?").run(limitedRoom, visitor.id);
    const activate = db.prepare(
      "UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 842"
    );
    activate.run(visitor.id, room);
    const cards = (body: unknown) => request(path() + "/cards", "POST", body, 841);
    const picks = [visitor, first, second].map(({ combatant }, index) => ({ combatantId: combatant, rank: index + 1 }));
    const deal = await cards({ action: "deal", revision: 0, picks });
    expect(deal.status).toBe(200);
    expect(deal.data.encounter.cardRound.slots).toHaveLength(3);
    activate.run(first.id, room);
    expect((await cards({ action: "mark", revision: 1, rank: 1, used: "turn" })).status).toBe(409);
    const waited = await cards({ action: "wait", revision: 1, rank: 2, target: 3 });
    expect(waited.status).toBe(200);
    expect(waited.data.encounter.cardRound.slots).toMatchObject([
      { rank: 2, combatantId: second.combatant },
      { rank: 3, combatantId: first.combatant, waited: true }
    ]);
    character();
    const next = await cards({ action: "deal", revision: 2 });
    expect(next.status).toBe(200);
    expect(next.data.encounter.cardRound.slots).toHaveLength(3);
  } finally {
    registerSystem(bundle.system);
  }
});

it("lets the GM retire one team member's Feats without changing shared Grit or the other statblock fields", async () => {
  const hp = bundle.system.npcStatblock.hitPointsKey;
  const added = await request(
    path() + "/combatants",
    "POST",
    {
      kind: "npc",
      newNpc: { name: "Villains", statblock: { [hp]: 9, activeFeats: "First: shield\nSecond: flight" } }
    },
    841
  );
  expect(added.status).toBe(201);
  const id = added.data.encounter.combatants[0].id;
  expect((await request(path(id), "PATCH", { hpCurrent: 4 }, 841)).status).toBe(200);
  const update = { statblockText: { key: "activeFeats", value: "Second: flight" } };
  expect((await request(path(id), "PATCH", update)).status).toBe(403);
  expect((await request(path(id), "PATCH", { statblockText: { key: "attack", value: "Basic" } }, 841)).status).toBe(
    400
  );
  expect((await request(path(id), "PATCH", update, 841)).status).toBe(200);
  const gm = (await request(path(), "GET", undefined, 841)).data.encounter.combatants[0];
  expect(gm).toMatchObject({
    hpCurrent: 4,
    hpMax: 9,
    statblock: { activeFeats: "Second: flight" }
  });
  expect((await request(path())).data.encounter.combatants[0]).not.toHaveProperty("statblock");
});

it("projects the Hero's own track, source reminders and active capacity without changing saved state", async () => {
  const hero = character("super", ["limits"]);
  const response = await request(path());
  expect(response.status).toBe(200);
  const combatant = response.data.encounter.combatants[0];
  expect(combatant).not.toHaveProperty("hpCurrent");
  expect(combatant.resources).toEqual([
    {
      field: expect.objectContaining({
        key: "strainLost",
        meter: expect.objectContaining({ markers: [{ at: 12, label: "Power", reminder: "Gain 1 power" }] })
      }),
      value: 11,
      capacityValue: 7
    }
  ]);
  expect(saved(hero.id)).toEqual(hero.sheet);
});
it("ignores hidden saved capacity and preserves conventional HP for a Hero whose sheet declares it", async () => {
  const hero = character();
  const response = await request(path());
  expect(response.data.encounter.combatants[0]).toMatchObject({ hpCurrent: 4, hpMax: 6, resources: [{ value: 3 }] });
  expect(response.data.encounter.combatants[0].resources[0]).not.toHaveProperty("capacityValue");
  expect((await request(path(hero.combatant), "PATCH", { hpCurrent: 2 })).status).toBe(200);
  expect(saved(hero.id)).toEqual({ ...hero.sheet, hpCurrent: 2 });
});
it("keeps a newer encounter value when an older sheet saves unrelated changes", async () => {
  const hero = character("super", ["limits"]);
  const sheetPath = `/rooms/${room}/characters/${hero.id}`;
  expect((await request(path(hero.combatant), "PATCH", { resourceValues: { strainLost: 9 } }, 841)).status).toBe(200);
  const autosave = await request(sheetPath, "PATCH", {
    sheet: { ...hero.sheet, notes: "Updated notes" },
    expectedEncounterValues: { strainLost: 11 }
  });
  expect(autosave.status).toBe(200);
  const merged = { ...hero.sheet, strainLost: 9, notes: "Updated notes" };
  expect(autosave.data.character.sheet).toEqual(merged);
  expect(saved(hero.id)).toEqual(merged);

  const staleEdit = await request(sheetPath, "PATCH", {
    sheet: { ...hero.sheet, strainLost: 10 },
    expectedEncounterValues: { strainLost: 11 }
  });
  expect(staleEdit.status).toBe(409);
  expect(saved(hero.id)).toEqual(merged);

  const deliberateEdit = await request(sheetPath, "PATCH", {
    sheet: { ...merged, strainLost: 10 },
    expectedEncounterValues: { strainLost: 9 }
  });
  expect(deliberateEdit.status).toBe(200);
  expect(saved(hero.id)).toEqual({ ...merged, strainLost: 10 });
});

it("writes only the manual resource, including values beyond the track, for its owner and GM", async () => {
  const hero = character("super", ["limits"]);
  for (const [account, value] of [
    [842, 13],
    [841, -1],
    [842, 4.5]
  ]) {
    const result = await request(path(hero.combatant), "PATCH", { resourceValues: { strainLost: value } }, account);
    expect(result.status).toBe(200);
    expect(saved(hero.id)).toEqual({ ...hero.sheet, strainLost: value });
    expect(result.data.encounter.combatants[0].resources[0].value).toBe(value);
  }
});
it("refuses other players, inactive encounters, foreign rooms and incompatible Heroes without changes", async () => {
  const hero = character("super", ["limits"]);
  const body = { resourceValues: { strainLost: 5 } };
  expect((await request(path(hero.combatant), "PATCH", body, 843)).status).toBe(404);
  expect((await request(path(hero.combatant, limitedRoom), "PATCH", body, 841)).status).toBe(404);
  db.prepare("UPDATE encounters SET active = 0 WHERE id = ?").run(encounter);
  expect((await request(path(hero.combatant), "PATCH", body)).status).toBe(404);
  db.prepare("UPDATE encounters SET active = 1, room_id = ? WHERE id = ?").run(limitedRoom, encounter);
  for (const account of [841, 842])
    expect((await request(path(hero.combatant, limitedRoom), "PATCH", body, account)).status).toBe(404);
  expect((await request(path(undefined, limitedRoom), "GET", undefined, 841)).data.encounter.combatants).toEqual([]);
  expect(saved(hero.id)).toEqual(hero.sheet);
});
it("refuses undeclared and hidden fields, legacy HP on an HP-less profile, and mixed requests atomically", async () => {
  const hero = character("super", ["limits"]);
  const before = one("SELECT * FROM encounter_combatants WHERE id = ?", hero.combatant);
  for (const body of [
    { resourceValues: { gritLost: 4 } },
    { resourceValues: { capacity: 8 } },
    { resourceValues: { strainLost: 5, bullets: 4 } },
    { resourceValues: {} },
    { resourceValues: { strainLost: "5" } },
    { resourceValues: { strainLost: 5 }, included: false },
    { resourceValues: { strainLost: 5 }, hpCurrent: 2 },
    { resourceValues: { strainLost: 5 }, unknown: true },
    { hpCurrent: 2 }
  ]) {
    expect((await request(path(hero.combatant), "PATCH", body, 841)).status).toBe(400);
    expect(saved(hero.id)).toEqual(hero.sheet);
    expect(one("SELECT * FROM encounter_combatants WHERE id = ?", hero.combatant)).toEqual(before);
  }
});
it("offers resources only for character combatants", async () => {
  const added = await request(
    path() + "/combatants",
    "POST",
    { kind: "npc", newNpc: { name: "NPC", statblock: { [bundle.system.npcStatblock!.hitPointsKey]: 3 } } },
    841
  );
  expect(added.status).toBe(201);
  const npc = added.data.encounter.combatants[0].id;
  expect((await request(path(npc), "PATCH", { resourceValues: { gritLost: 4 } }, 841)).status).toBe(400);
  expect(one<{ hp_current: number }>("SELECT hp_current FROM encounter_combatants WHERE id = ?", npc)?.hp_current).toBe(
    3
  );
});
