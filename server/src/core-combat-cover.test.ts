import { expect, it } from "vitest";
import {
  coreCoverOptions,
  coreCoverRoll,
  moveCoreCover,
  prepareCoreEncounterAttack,
  recordCoreEncounterAction
} from "./core-combat.js";
import { db } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("accounts for cover actions, Piercing Bullets, and moving a friend with extra successes", () => {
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
            }
          ]
        }
      ]
    }
  });
  db.exec(
    `INSERT INTO accounts (id, username, password_hash, account_role) VALUES (101, 'director', '', 'gm'), (102, 'ally', '', 'player')`
  );
  const room = createRoom({ name: "Combat Cover", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare("INSERT INTO characters (origin_room_id, system, owner_account_id, name) VALUES (?, ?, ?, ?)");
  const hero = Number(add.run(room, system.id, 101, "Hero").lastInsertRowid);
  const ally = Number(add.run(room, system.id, 102, "Ally").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(hero, room);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, ally);
  const encounter = db
    .prepare("INSERT INTO encounters (room_id, name, active, created_by) VALUES (?, 'Fight', 1, 101)")
    .run(room).lastInsertRowid;
  const addCombatant = db.prepare(
    `INSERT INTO encounter_combatants (encounter_id, kind, character_id, name, side) VALUES (?, 'character', ?, ?, 'party')`
  );
  addCombatant.run(encounter, hero, "Hero");
  addCombatant.run(encounter, ally, "Ally");
  const npc = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name) VALUES (?, 101, 'Enemy')")
    .run(room).lastInsertRowid;
  const target = Number(
    db
      .prepare(
        `INSERT INTO encounter_combatants (encounter_id, kind, npc_id, name, hp_current, hp_max, statblock_json)
    VALUES (?, 'npc', ?, 'Enemy', 6, 6, ?)`
      )
      .run(encounter, npc, '{"attack":"Basic","defense":"Basic"}').lastInsertRowid
  );
  const attack = prepareCoreEncounterAttack(room, 101, hero, target, false)!;
  const reaction = prepareCoreEncounterAttack(room, 101, hero, target, true)!;
  const opts = () => coreCoverOptions(room, system.id, 101, hero)!;
  const move = (level: "none" | "partial" | "total", targets = [hero], budget?: number) =>
    moveCoreCover(room, system.id, 101, attack, opts().actionTurn!, level, targets, budget);
  const turn = (round: number) =>
    db.prepare("UPDATE encounters SET core_reaction_round = ? WHERE id = ?").run(round, encounter);
  expect(move("partial")).toBe(0);
  expect(coreCoverRoll(room, 101, attack).modifier).toBe(-1);
  expect(coreCoverRoll(room, 101, reaction).modifier).toBe(1);
  expect(() => move("none")).toThrow("required free action");
  const feats = '{"attack":"Basic","defense":"Basic","activeFeats":"Piercing Bullets"}';
  db.prepare("UPDATE encounter_combatants SET statblock_json = ? WHERE id = ?").run(feats, target);
  expect(coreCoverRoll(room, 101, reaction).modifier).toBe(0);
  expect(() => move("total", [hero, ally], 8)).toThrow("too few extra");
  expect(move("total", [hero, ally], 9)).toBe(9);
  expect(opts().allies).toEqual([{ id: ally, name: "Ally", level: "total" }]);
  expect(coreCoverRoll(room, 101, attack).modifier).toBe(-3);
  expect(coreCoverRoll(room, 101, reaction).automatic).toBe(true);
  turn(-1);
  expect(move("none")).toBe(0);
  turn(-2);
  recordCoreEncounterAction(room, 101, attack);
  expect(() => move("total")).toThrow("required free action");
  turn(-3);
  expect(move("total")).toBe(0);
  expect(() => coreCoverRoll(room, 101, attack)).toThrow("spent the Action Turn");
});
