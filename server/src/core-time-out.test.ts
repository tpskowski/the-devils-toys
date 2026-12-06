import { expect, it } from "vitest";
import { applyCoreTimeOut, coreTimeOutView, timeOutInput } from "./core-time-out.js";
import { db, one } from "./db.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("spends Healing once and gives a passing Hero exactly one action on unanimous extension", () => {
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
              key: "lethalBullets",
              label: "Lethal Bullets",
              kind: "number",
              defaultValue: 1,
              meter: { max: 6, shape: "circle" }
            }
          ]
        },
        {
          id: "conditions",
          label: "Conditions",
          fields: [{ key: "tired", label: "Tired", kind: "checkbox", defaultValue: false }]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'hero', '', 'player')`);
  const room = createRoom({ name: "Time-Out", system: system.id, theme: "used", gmAccountId: 101 });
  const heroSheet = JSON.stringify({ gritLost: 5, tired: true });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  const directorHero = Number(add.run(room, system.id, 101, "Director Hero", heroSheet).lastInsertRowid);
  const playerHero = Number(add.run(room, system.id, 102, "Player Hero", heroSheet).lastInsertRowid);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(
    directorHero,
    room
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, playerHero);
  db.prepare("UPDATE room_state SET group_json = ? WHERE room_id = ?").run(
    JSON.stringify({ heat: 5, shot: "Shot 1" }),
    room
  );

  const view = () => coreTimeOutView(room, system.id, 101);
  function command(account: number, body: Record<string, unknown>) {
    const scene = view().scene;
    const ids = scene ? { sceneId: scene.id, revision: scene.revision } : {};
    return applyCoreTimeOut(room, system.id, account, account === 101, timeOutInput.parse({ ...ids, ...body }));
  }

  expect(() => command(102, { type: "start", showdown: false })).toThrow("Director");
  command(101, { type: "start", showdown: false });
  const initial = view().scene!;
  command(102, { type: "heal", targetId: directorHero, condition: "tired" });
  expect(() => command(102, { type: "record", kind: "work", revision: initial.revision })).toThrow("changed");
  const row = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", directorHero);
  expect(JSON.parse(row!.sheet_json)).toEqual({ gritLost: 0, tired: false });

  command(101, { type: "pass" });
  command(102, { type: "pass" });
  command(102, { type: "vote", agree: true });
  expect(() => command(101, { type: "extend" })).toThrow("full party");
  command(101, { type: "vote", agree: true });
  command(101, { type: "extend" });
  for (const id of [directorHero, playerHero]) {
    const saved = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id);
    expect(JSON.parse(saved!.sheet_json).lethalBullets).toBe(2);
  }
  expect(view()).toMatchObject({
    heat: 6,
    scene: {
      allowance: 3,
      heroes: [
        { id: directorHero, remaining: 1, extend: false, actions: [] },
        { id: playerHero, remaining: 1, extend: false, actions: [{ kind: "heal" }] }
      ]
    }
  });
});
