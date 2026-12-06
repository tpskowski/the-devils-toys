import { expect, it } from "vitest";
import { readCoreMission, writeCoreMission } from "./core-heat.js";
import {
  applyCoreSupporting,
  coreSupportingInput,
  coreSupportingRollSource,
  coreSupportingView,
  recoverSupportingParty
} from "./core-supporting.js";
import {
  applyCoreTimeOut,
  coreTimeOutView,
  keepCoreTreatment,
  prepareCoreTreatment,
  timeOutInput
} from "./core-time-out.js";
import { db, one } from "./db.js";
import { evaluateMatchingPool } from "./dice.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { installToybox } from "./test-fixture.js";

it("keeps the roster private and links Breaks, Time-Out treatment, and rescue to Core resources", () => {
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
              key: "spotlight",
              label: "Spotlight",
              kind: "number",
              defaultValue: 1,
              meter: { max: 3, shape: "circle" }
            }
          ]
        }
      ]
    }
  });
  db.exec(`INSERT INTO accounts (id, username, password_hash, account_role)
    VALUES (101, 'director', '', 'gm'), (102, 'hero', '', 'player')`);
  const room = createRoom({ name: "Supporting Characters", system: system.id, theme: "used", gmAccountId: 101 });
  const hero = Number(
    db
      .prepare(
        "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, 102, ?, ?)"
      )
      .run(room, system.id, "Player Hero", JSON.stringify({ gritLost: 5, spotlight: 2 })).lastInsertRowid
  );
  db.prepare(
    "INSERT INTO memberships (room_id, account_id, role, active_character_id) VALUES (?, 102, 'player', ?)"
  ).run(room, hero);
  const view = (director = false) => coreSupportingView(room, system.id, director ? 101 : 102, director);
  const command = (body: Record<string, unknown>, director = true) =>
    applyCoreSupporting(
      room,
      system.id,
      director ? 101 : 102,
      director,
      coreSupportingInput.parse({ revision: readCoreMission(room).revision, ...body })
    );
  const profile = {
    name: "Guide",
    help: "Knows the neighborhood",
    flaw: "Gets lost in crowds",
    introduced: true,
    flawRevealed: false,
    withParty: true,
    attributes: { brawn: 4, nerves: 3, smooth: 3, focus: 3, crime: 3 }
  };
  command({ type: "add", profile });
  command({ type: "add", profile: { ...profile, name: "Offstage", introduced: false, withParty: false } });
  const [guide, offstage] = view(true).characters;
  expect(view().characters.map(({ name }) => name)).toEqual(["Guide"]);
  expect(view().characters[0].flaw).toBeUndefined();
  expect(view().characters[0].attributes).toBeUndefined();
  expect(() => command({ type: "edit", id: guide.id, profile }, false)).toThrow("Only the Director");
  command({ type: "edit", id: guide.id, profile: { ...profile, flawRevealed: true } });
  expect(view().characters[0].flaw).toBe(profile.flaw);
  for (let step = 0; step < 3; step++) command({ type: "lose-grit", id: guide.id });
  command({ type: "lose-grit", id: offstage.id });
  expect(recoverSupportingParty(room)).toEqual([{ name: "Guide", grit: 1 }]);
  expect(view(true).characters.map(({ grit }) => grit)).toEqual([1, 2]);

  applyCoreTimeOut(room, system.id, 101, true, timeOutInput.parse({ type: "start", showdown: false }));
  const scene = coreTimeOutView(room, system.id, 102).scene!;
  expect(view().characters[0].grit).toBe(2);
  const treatment = prepareCoreTreatment(room, system.id, 102, hero, scene.id, guide.id)!;
  expect(keepCoreTreatment(room, system.id, 102, treatment, evaluateMatchingPool([1, 2]))).toBe(
    "Treatment of Guide failed."
  );
  expect(view().characters[0].grit).toBe(2);
  expect(coreTimeOutView(room, system.id, 102).scene?.heroes[0].remaining).toBe(1);
  expect(keepCoreTreatment(room, system.id, 102, treatment, evaluateMatchingPool([2, 2, 2]))).toBe(
    "Guide recovered 1 Grit."
  );
  expect(view().characters[0].grit).toBe(3);
  expect(prepareCoreTreatment(room, system.id, 102, hero, scene.id, guide.id)).toBeUndefined();
  expect(() => keepCoreTreatment(room, system.id, 102, treatment, evaluateMatchingPool([2, 2, 2]))).toThrow(
    "available Time-Out action"
  );

  for (let step = 0; step < 4; step++) command({ type: "lose-grit", id: guide.id });
  expect(view().characters[0]).toMatchObject({ grit: 0, fate: "awaiting-rescue" });
  expect(recoverSupportingParty(room)).toEqual([]);
  command({ type: "rescue", id: guide.id, expectedSpotlight: 2 }, false);
  expect(view().characters[0]).toMatchObject({ grit: 0, fate: "active" });
  const sheet = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", hero);
  expect(JSON.parse(sheet!.sheet_json)).toMatchObject({ gritLost: 0, spotlight: 1 });
  expect(coreSupportingRollSource(room, guide.id)?.attributes.brawn).toBe(4);
  expect(view().canSacrifice).toBe(true);
  writeCoreMission(room, { ...readCoreMission(room).group, heat: 5 });
  const deed = { type: "sacrifice", benefit: "extreme", deed: "Holds the gate long enough for the party to escape." };
  expect(() => command({ ...deed, id: offstage.id }, false)).toThrow("introduced");
  const outcome = command({ ...deed, id: guide.id }, false);
  expect(outcome.note).toContain("Extreme Success");
  expect(view().characters[0].fate).toBe("left-for-dead");
  expect(readCoreMission(room).group.heat).toBe(6);
  expect(coreSupportingRollSource(room, guide.id)).toBeUndefined();
  expect(() => command({ ...deed, id: guide.id }, false)).toThrow("still active");
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", hero)!.sheet_json)
      .spotlight
  ).toBe(1);
});
