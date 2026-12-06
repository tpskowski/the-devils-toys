import { expect, it } from "vitest";
import {
  coreAimAction,
  coreAimOptions,
  prepareCoreEncounterAttack,
  recordCoreAim,
  recordCoreEncounterAction,
  useCoreAim
} from "./core-combat.js";
import { db } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("reserves the aiming turn and uses Accurate only on the next turn against the saved target", () => {
  const system = installToybox();
  registerSystem({
    ...system,
    coreHeroCreation: { attributes: [], skills: [], roles: [], tropes: [], feats: [], youngFeat: "" }
  });
  db.prepare(
    "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (101, 'director', '', 'gm')"
  ).run();
  const room = createRoom({ name: "Aiming", system: system.id, theme: "used", gmAccountId: 101 });
  const hero = Number(
    db
      .prepare("INSERT INTO characters (origin_room_id, system, owner_account_id, name) VALUES (?, ?, 101, 'Hero')")
      .run(room, system.id).lastInsertRowid
  );
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(hero, room);
  const encounter = Number(
    db.prepare("INSERT INTO encounters (room_id, name, active, created_by) VALUES (?, 'Fight', 1, 101)").run(room)
      .lastInsertRowid
  );
  db.prepare(
    `INSERT INTO encounter_combatants (encounter_id, kind, character_id, name, side) VALUES (?, 'character', ?, 'Hero', 'party')`
  ).run(encounter, hero);
  function enemy(name: string) {
    const npc = db
      .prepare("INSERT INTO custom_npcs (room_id, created_by, name) VALUES (?, 101, ?)")
      .run(room, name).lastInsertRowid;
    return Number(
      db
        .prepare(
          `INSERT INTO encounter_combatants (encounter_id, kind, npc_id, name, hp_current, hp_max, statblock_json)
      VALUES (?, 'npc', ?, ?, 6, 6, ?)`
        )
        .run(encounter, npc, name, '{"attack":"Basic","defense":"Basic"}').lastInsertRowid
    );
  }
  const target = enemy("First enemy");
  const other = enemy("Second enemy");
  const rifle = { index: 1, label: "Rifle" };
  const aim = () => coreAimOptions(room, 101, hero);
  const shot = (id: number) => prepareCoreEncounterAttack(room, 101, hero, id, false)!;
  const turn = (round: number) =>
    db.prepare("UPDATE encounters SET core_reaction_round = ? WHERE id = ?").run(round, encounter);
  expect(aim()).toMatchObject({ available: true });
  recordCoreAim(room, 101, shot(target), rifle);
  expect(aim()).toMatchObject({ available: false, ready: false, target: { id: target }, weapon: rifle });
  expect(() => recordCoreAim(room, 101, shot(other), rifle)).toThrow("already used");
  expect(() => coreAimAction(room, 101, shot(target), [rifle])).toThrow("next Action Turn");
  turn(1);
  expect(aim()?.ready).toBe(false);
  turn(-1);
  expect(aim()?.ready).toBe(true);
  expect(coreAimAction(room, 101, shot(other), [rifle])?.bonus).toBe(0);
  expect(coreAimAction(room, 101, shot(target), [{ index: 2, label: "Rifle" }])?.bonus).toBe(0);
  const aimed = coreAimAction(room, 101, shot(target), [rifle])!;
  expect(aimed.bonus).toBe(1);
  useCoreAim(aimed);
  expect(() => useCoreAim(aimed)).toThrow("already used");
  expect(coreAimAction(room, 101, shot(target), [rifle])).toBeUndefined();
  recordCoreAim(room, 101, shot(target), rifle);
  db.prepare("DELETE FROM encounter_combatants WHERE id = ?").run(target);
  expect(() => coreAimAction(room, 101, shot(other), [rifle])).toThrow("next Action Turn");
  turn(-3);
  expect(coreAimAction(room, 101, shot(other), [rifle])?.bonus).toBe(0);
  recordCoreEncounterAction(room, 101, shot(other));
  expect(aim()?.available).toBe(false);
  expect(() => recordCoreAim(room, 101, shot(other), rifle)).toThrow("already acted");
});
