import { expect, it } from "vitest";
import {
  coreCoveringFireOptions,
  coreCoveringReaction,
  layCoreCoveringFire,
  prepareCoreEncounterAttack,
  useCoreCoveringReaction
} from "./core-combat.js";
import { db } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("gives Covering Fire to eligible allies once, includes Rapid Fire, and respects Relentless", () => {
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
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'ally', '', 'player'), (103, 'observer', '', 'player')`);
  const room = createRoom({ name: "Covering Fire", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, '{}')"
  );
  const gunner = Number(add.run(room, system.id, 101, "Gunner").lastInsertRowid);
  const ally = Number(add.run(room, system.id, 102, "Ally").lastInsertRowid);
  const observer = Number(add.run(room, system.id, 103, "Observer").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(gunner, room);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?), (?, 103, 'player', ?)"
  ).run(room, ally, room, observer);
  const encounter = Number(
    db.prepare("INSERT INTO encounters (room_id, name, active, created_by) VALUES (?, 'Fight', 1, 101)").run(room)
      .lastInsertRowid
  );
  const addCombatant = db.prepare(
    "INSERT INTO encounter_combatants (encounter_id, kind, character_id, name, side) VALUES (?, 'character', ?, ?, 'party')"
  );
  addCombatant.run(encounter, gunner, "Gunner");
  addCombatant.run(encounter, ally, "Ally");
  function enemy(name: string, feats = "") {
    const npc = db
      .prepare("INSERT INTO custom_npcs (room_id, created_by, name) VALUES (?, 101, ?)")
      .run(room, name).lastInsertRowid;
    return Number(
      db
        .prepare(
          `INSERT INTO encounter_combatants (encounter_id, kind, npc_id, name, hp_current, hp_max, statblock_json)
      VALUES (?, 'npc', ?, ?, 6, 6, ?)`
        )
        .run(encounter, npc, name, JSON.stringify({ attack: "Basic", defense: "Basic", activeFeats: feats }))
        .lastInsertRowid
    );
  }
  const normal = enemy("Enemy");
  const relentless = enemy("Relentless Enemy", "**Relentless**");
  const action = prepareCoreEncounterAttack(room, 101, gunner, normal, false)!;
  const reaction = prepareCoreEncounterAttack(room, 102, ally, normal, true)!;
  const relentlessAction = prepareCoreEncounterAttack(room, 101, gunner, relentless, false)!;
  const relentlessReaction = prepareCoreEncounterAttack(room, 102, ally, relentless, true)!;

  expect(layCoreCoveringFire(room, system.id, 101, relentlessAction, true, false)).toContain("No Reaction bonus");
  expect(layCoreCoveringFire(room, system.id, 101, action, true, true)).toContain("jammed");
  expect(coreCoveringReaction(room, 102, reaction).dice).toBe(0);
  expect(layCoreCoveringFire(room, system.id, 101, action, false, false)).toContain("for Ally");
  expect(coreCoveringFireOptions(room, 101, gunner)?.reactionDice).toBe(0);
  expect(coreCoveringFireOptions(room, 103, observer)).toBeUndefined();
  const first = coreCoveringReaction(room, 102, reaction);
  expect(first.dice).toBe(1);
  expect(layCoreCoveringFire(room, system.id, 101, action, true, false)).toContain("Ally, Gunner");
  expect(coreCoveringFireOptions(room, 101, gunner)?.reactionDice).toBe(1);
  useCoreCoveringReaction(room, 102, reaction, first);
  expect(() => useCoreCoveringReaction(room, 102, reaction, first)).toThrow("Covering Fire changed");
  const ignored = coreCoveringReaction(room, 102, relentlessReaction);
  expect(ignored.grants).toHaveLength(1);
  expect(ignored.dice).toBe(0);
  useCoreCoveringReaction(room, 102, relentlessReaction, ignored);
  expect(coreCoveringReaction(room, 102, reaction).grants).toEqual([]);

  db.prepare("UPDATE encounters SET core_reaction_round = 1 WHERE id = ?").run(encounter);
  expect(coreCoveringFireOptions(room, 101, gunner)?.available).toBe(false);
  expect(() => layCoreCoveringFire(room, system.id, 101, action, false, false)).toThrow("Action Turn");
});
