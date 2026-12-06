import { expect, it } from "vitest";
import {
  applyCoreTimeOut,
  coreHeroHealingOptions,
  coreTimeOutView,
  keepCoreHeroHealing,
  prepareCoreHeroHealing,
  timeOutInput
} from "./core-time-out.js";
import { db, one } from "./db.js";
import { evaluateMatchingPool } from "./dice.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("uses the printed Healing rolls and consent, and tracks attempts across Time-Outs", () => {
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
        },
        {
          id: "conditions",
          label: "Conditions",
          fields: ["hurt", "scared", "tired", "nervous", "broken", "like-a-fool"].map((key) => ({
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
    VALUES (101, 'director', '', 'gm'), (102, 'player', '', 'player')`);
  const room = createRoom({ name: "Time-Out recovery", system: system.id, theme: "used", gmAccountId: 101 });
  const add = db.prepare(
    "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, ?, ?, ?)"
  );
  const director = Number(
    add.run(room, system.id, 101, "Director Hero", '{"hurt":true,"tired":true,"nervous":true}').lastInsertRowid
  );
  const player = Number(
    add.run(room, system.id, 102, "Player Hero", '{"scared":true,"broken":true,"like-a-fool":true,"nervous":true}')
      .lastInsertRowid
  );
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 101").run(
    director,
    room
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, player);

  const view = () => coreTimeOutView(room, system.id, 101);
  function run(account: number, body: Record<string, unknown>) {
    const scene = view().scene;
    const request = scene ? { sceneId: scene.id, revision: scene.revision, ...body } : body;
    return applyCoreTimeOut(room, system.id, account, account === 101, timeOutInput.parse(request));
  }
  function prepare(target: number, condition: string) {
    return prepareCoreHeroHealing(room, system.id, 101, director, view().scene!.id, target, condition);
  }
  function keep(target: number, condition: string, dice: number[]) {
    return keepCoreHeroHealing(room, system.id, 101, prepare(target, condition)!, evaluateMatchingPool(dice));
  }
  function sheet(id: number) {
    return JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", id)!.sheet_json);
  }

  run(101, { type: "start", showdown: false });
  expect(prepare(director, "hurt")).toMatchObject({ attribute: "focus", difficulty: "critical", modifier: -1 });
  expect(prepare(player, "like-a-fool")).toMatchObject({ attribute: "smooth", difficulty: "critical", modifier: 0 });
  expect(coreHeroHealingOptions(room, system.id, 102)?.targets.map(({ condition }) => condition)).toEqual(["hurt"]);
  expect(() => run(102, { type: "heal", targetId: director, condition: "nervous" })).toThrow("affected Hero");
  expect(() => run(101, { type: "heal", targetId: player, condition: "broken" })).toThrow("needs a Healing roll");
  expect(() => run(102, { type: "heal", targetId: player, condition: "scared" })).toThrow("needs two Heroes");

  const invite = () => {
    run(102, { type: "ask-to-confide", listenerId: director, condition: "scared" });
    return view().scene!.confidences![0].id;
  };
  let id = invite();
  expect(() => run(102, { type: "answer-confide", id, accept: true })).toThrow("invited Hero");
  run(101, { type: "answer-confide", id, accept: false });
  expect(view().scene!.heroes.map(({ remaining }) => remaining)).toEqual([2, 2]);
  id = invite();
  run(101, { type: "answer-confide", id, accept: true });
  expect(view().scene!.heroes.map(({ remaining }) => remaining)).toEqual([1, 1]);
  expect(sheet(player).scared).toBe(false);
  expect(keep(player, "broken", [4, 4, 4]).note).toContain("failed");
  expect(sheet(player).broken).toBe(true);
  run(102, { type: "heal", targetId: director, condition: "tired" });
  run(101, { type: "end" });

  run(101, { type: "start", showdown: false });
  expect(prepare(player, "broken")).toBeUndefined();
  expect(keep(player, "like-a-fool", [3, 3, 3]).affected?.id).toBe(player);
  expect(sheet(player)["like-a-fool"]).toBe(false);
  expect(() => run(102, { type: "heal", targetId: player, condition: "nervous" })).toThrow("already cleared two");
  const oldCheck = prepare(director, "hurt")!;
  expect(() => run(102, { type: "new-recovery-day" })).toThrow("Only the Director");
  run(101, { type: "new-recovery-day" });
  expect(() => keepCoreHeroHealing(room, system.id, 101, oldCheck, evaluateMatchingPool([2, 2, 2]))).toThrow(
    "recovery day"
  );
  expect(keep(player, "broken", [4, 4, 4, 4]).affected?.id).toBe(player);
  expect(sheet(player).broken).toBe(false);
  run(102, { type: "heal", targetId: player, condition: "nervous" });
  expect(sheet(player).nervous).toBe(false);
});
