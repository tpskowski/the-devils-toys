import { expect, it } from "vitest";
import { applyCorePlanB, corePlanBView, planBInput } from "./core-plan-b.js";
import { readCoreMission, writeCoreMission } from "./core-heat.js";
import { db } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("spends one Plan B per Shot and excludes a Hero who used one alone from later consent", () => {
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
    VALUES (101, 'plan-b-first', '', 'gm'), (102, 'plan-b-second', '', 'player')`);
  const room = createRoom({ name: "Plan B", system: system.id, theme: "used", gmAccountId: 101 });
  const character = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, '{}')"
  );
  const first = Number(character.run(room, system.id, 101, "First Hero").lastInsertRowid);
  const second = Number(character.run(room, system.id, 102, "Second Hero").lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(first, room);
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, second);

  function act(account: number, command: Record<string, unknown>) {
    return applyCorePlanB(
      room,
      system.id,
      account,
      account === 101,
      planBInput.parse({ revision: readCoreMission(room).revision, ...command })
    );
  }
  function shot(mission: string, title: string) {
    writeCoreMission(room, { ...readCoreMission(room).group, mission, shot: title });
  }
  const view = () => corePlanBView(room, system.id, 101, true, readCoreMission(room).group);
  const choice = { option: "backup", description: "A friend opens the door" };
  shot("First mission", "One");
  expect(act(101, { type: "propose", ...choice }).activated).toBeUndefined();
  expect(view().proposal?.voters).toEqual([
    { name: "First Hero", agreed: true },
    { name: "Second Hero", agreed: false }
  ]);
  expect(act(101, { type: "solo", ...choice }).activated?.beneficiary).toBe("First Hero");
  expect(view().shotSpent).toBe(true);
  expect(() => act(102, { type: "solo", ...choice, option: "bluff" })).toThrow("already used");

  shot("First mission", "Two");
  expect(view().lockedOut).toBe(true);
  expect(() => act(101, { type: "solo", ...choice, option: "bluff" })).toThrow("eligible");
  expect(() => act(102, { type: "solo", ...choice })).toThrow("already been spent");
  expect(act(102, { type: "propose", ...choice, option: "bluff" }).activated).toMatchObject({
    option: "bluff",
    shot: "Two"
  });
  expect(view().spent).toEqual(["backup", "bluff"]);

  shot("Second mission", "One");
  expect(view()).toMatchObject({ lockedOut: false, spent: [], shotSpent: false });
  shot("First mission", "One");
  expect(view()).toMatchObject({ lockedOut: true, spent: ["backup", "bluff"], shotSpent: true });
});
