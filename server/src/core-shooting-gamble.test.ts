import { expect, it } from "vitest";
import { coreTargetDiceModifier } from "@devils-toys/shared";
import { coreEncounterTargets, coreEnemyAttackModifier, prepareCoreEncounterAttack } from "./core-combat.js";
import { applyShootingGrit, prepareShootingGamble } from "./core-shooting-gamble.js";
import { db, one } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("limits shooting Gambles to eligible allies and applies the Core armor and track rules", () => {
  const system = installToybox();
  registerSystem({
    ...system,
    coreHeroCreation: { attributes: [], skills: [], roles: [], tropes: [], feats: [], youngFeat: "" },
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
    VALUES (101, 'director', '', 'gm'), (102, 'ally-one', '', 'player'), (103, 'ally-two', '', 'player'), (104, 'observer', '', 'player')`);
  const room = createRoom({ name: "Shooting Gamble", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  const shooter = Number(add.run(room, system.id, 101, "Shooter", "{}").lastInsertRowid);
  const melee = Number(add.run(room, system.id, 102, "Melee Hero", '{"gritLost":10,"adrenaline":2}').lastInsertRowid);
  const nearby = Number(add.run(room, system.id, 103, "Nearby Hero", '{"gritLost":7}').lastInsertRowid);
  const observer = Number(add.run(room, system.id, 104, "Observer", "{}").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(
    shooter,
    room
  );
  const join = db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, ?, 'player', ?)"
  );
  join.run(room, 102, melee);
  join.run(room, 103, nearby);
  join.run(room, 104, observer);
  const encounter = db
    .prepare("INSERT INTO encounters (room_id, name, active, created_by) VALUES (?, 'Fight', 1, 101)")
    .run(room).lastInsertRowid;
  const combatant = db.prepare(
    `INSERT INTO encounter_combatants (encounter_id, kind, character_id, name, side) VALUES (?, 'character', ?, ?, 'party')`
  );
  combatant.run(encounter, shooter, "Shooter");
  combatant.run(encounter, melee, "Melee Hero");
  combatant.run(encounter, nearby, "Nearby Hero");
  const npc = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name) VALUES (?, 101, 'Enemy')")
    .run(room).lastInsertRowid;
  const target = Number(
    db
      .prepare(
        `INSERT INTO encounter_combatants (encounter_id, kind, npc_id, name, hp_current, hp_max, statblock_json)
    VALUES (?, 'npc', ?, 'Enemy', 6, 6, ?)`
      )
      .run(encounter, npc, '{"attack":"Basic","defense":"Basic","activeFeats":"Armored, Bulletproof Vests"}')
      .lastInsertRowid
  );
  const attack = prepareCoreEncounterAttack(room, 101, shooter, target, false)!;
  const preview = coreEncounterTargets(room, 101, shooter).targets.find(({ id }) => id === target)!;
  expect(5 + coreTargetDiceModifier(preview, true, false)).toBe(3);
  expect(5 + coreTargetDiceModifier(preview, true, true)).toBe(5);
  expect(5 + coreTargetDiceModifier(preview, false, false)).toBe(4);
  expect(coreEnemyAttackModifier(room, 101, attack, true, false)).toBe(-2);
  expect(coreEnemyAttackModifier(room, 101, attack, true, true)).toBe(0);
  expect(coreEnemyAttackModifier(room, 101, attack, false, false)).toBe(-1);
  expect(() => prepareShootingGamble(room, system.id, attack, { melee: [observer], nearby: [] })).toThrow(
    "eligible ally"
  );
  expect(() => prepareShootingGamble(room, system.id, attack, { melee: [melee, melee], nearby: [] })).toThrow(
    "only once"
  );
  const exposure = prepareShootingGamble(room, system.id, attack, { melee: [melee], nearby: [melee, nearby] });
  const sheet = (id: number) =>
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id)!.sheet_json);
  const losses = applyShootingGrit(room, system.id, 101, attack, exposure, 2, 1);
  expect(losses.find(({ row }) => row.id === melee)?.loss).toMatchObject({
    crossedHotBox: true,
    adrenalineGained: 2,
    rouletteRequired: false
  });
  expect(losses.find(({ row }) => row.id === nearby)?.loss).toMatchObject({ crossedBadBox: true });
  expect(sheet(melee)).toEqual({ gritLost: 12, adrenaline: 4 });
  expect(sheet(nearby)).toEqual({ gritLost: 8 });
  expect(sheet(shooter)).toEqual({});
  const followUp = applyShootingGrit(room, system.id, 101, attack, exposure, 1, 0);
  expect(followUp).toHaveLength(1);
  expect(followUp[0].loss.rouletteRequired).toBe(true);
  expect(sheet(nearby)).toEqual({ gritLost: 8 });
});
