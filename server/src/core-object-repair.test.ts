import { expect, it } from "vitest";
import {
  applyCoreTimeOut,
  coreRepairOptions,
  coreTimeOutView,
  keepCoreRepair,
  prepareCoreRepair,
  timeOutInput
} from "./core-time-out.js";
import { db } from "./db.js";
import { evaluateMatchingPool } from "./dice.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("spends Fixing actions, preserves failed jobs, and prevents a second repair of the same object", () => {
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
            }
          ]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'mechanic', '', 'player')`);
  const room = createRoom({ name: "Object repairs", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, '{}')"
  );
  const director = Number(add.run(room, system.id, 101, "Director Hero").lastInsertRowid);
  const mechanic = Number(add.run(room, system.id, 102, "Mechanic").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(
    director,
    room
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, mechanic);

  const view = (account = 101) => coreTimeOutView(room, system.id, account);
  const command = (account: number, input: Record<string, unknown>) => {
    const scene = view().scene;
    const ref = scene ? { sceneId: scene.id, revision: scene.revision } : {};
    applyCoreTimeOut(room, system.id, account, account === 101, timeOutInput.parse({ ...ref, ...input }));
  };
  command(101, { type: "start", showdown: false });
  expect(() => command(102, { type: "add-repair", name: "Projector" })).toThrow("Only the Director");
  command(101, { type: "add-repair", name: "Projector" });
  command(101, { type: "add-repair", name: "Shortwave receiver", difficulty: "double-basic" });
  const scene = view().scene!;
  const [projector, receiver] = scene.repairs!;
  expect(coreRepairOptions(room, system.id, 102)?.targets).toEqual([
    { kind: "object", id: receiver.id, name: receiver.name, difficulty: "double-basic" }
  ]);
  expect(() => command(102, { type: "fix-object", id: receiver.id })).toThrow("needs no roll");
  command(102, { type: "fix-object", id: projector.id });
  expect(() => command(101, { type: "fix-object", id: projector.id })).toThrow("open object repair");
  const target = { kind: "object" as const, id: receiver.id };
  const attempt = prepareCoreRepair(room, system.id, 102, mechanic, scene.id, target)!;
  const otherAttempt = prepareCoreRepair(room, system.id, 101, director, scene.id, target)!;
  expect(keepCoreRepair(room, system.id, 101, otherAttempt, evaluateMatchingPool([2, 2, 6])).note).toContain("failed");
  expect(view().scene?.repairs?.[1].repairedBy).toBeUndefined();
  expect(keepCoreRepair(room, system.id, 102, attempt, evaluateMatchingPool([2, 2, 6, 6])).note).toContain("repaired");
  expect(() => keepCoreRepair(room, system.id, 101, otherAttempt, evaluateMatchingPool([2, 2, 6, 6]))).toThrow(
    "no longer available"
  );
  expect(view(102).scene).toMatchObject({
    heroes: [
      { id: director, remaining: 1, actions: [{ kind: "fix" }] },
      { id: mechanic, remaining: 0, actions: [{ kind: "fix" }, { kind: "fix" }] }
    ],
    repairs: [{ repairedBy: "Mechanic" }, { repairedBy: "Mechanic" }]
  });
});
