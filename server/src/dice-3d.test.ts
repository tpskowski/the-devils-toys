import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_DICE_PREFERENCES,
  diceAppearance,
  DICE_SHAPES,
  diceGeometry,
  type CustomDie
} from "@devils-toys/shared";
import { evaluateMatchingPool, rollDice, rollCustomDie } from "./dice.js";
import { publicDicePair } from "./chat-messages.js";
import { gameSystemSchema } from "./system-schema.js";
import { installToybox, toyboxDefinition } from "./test-fixture.js";
import { readSystemRepoDirectory } from "./system-repo.js";
import { projectFile } from "./paths.js";
import { buildSystemBundle, readSystemBundle } from "./system-bundles.js";
import { systemContentFor, writeSystemBundle } from "./system-install.js";
import { db } from "./db.js";
import { registerSystem } from "./systems.js";
import {
  dicePreferencesSchema,
  keepDiceOnTray,
  prepareDicePresentation,
  presentDice,
  readDicePreferences
} from "./dice-3d.js";
import { withPhysicalDice } from "./dice-physics.js";
import { broadcastRoom, sendToRoomAccount, sendToRoomGms } from "./realtime.js";
vi.mock("./realtime.js", () => ({ broadcastRoom: vi.fn(), sendToRoomAccount: vi.fn(), sendToRoomGms: vi.fn() }));

describe("roll presentations", () => {
  for (const sides of DICE_SHAPES)
    it(`preserves d${sides} results and face indexes`, () => {
      for (let n = 0; n < sides; n++) {
        const rolled = rollDice(`d${sides}`, () => (n + 0.5) / sides);
        expect(rolled.total).toBe(n + 1);
        expect(rolled.dice[0]).toMatchObject({ shape: sides, face: n, value: n + 1 });
      }
    });
  it("distinguishes tied kept and dropped dice by identity", () => {
    const result = rollDice("3d6kh1+2", () => 0.4);
    expect(result.dice.map((die) => die.kept)).toEqual([true, false, false]);
    expect(result.total).toBe(5);
  });
  it("maps every percentile result including 100, 10 and 1", () => {
    for (let n = 1; n <= 100; n++) {
      const result = rollDice("d100", () => (n - 0.5) / 100);
      const [tens, units] = result.dice;
      expect(tens.value + units.value || 100).toBe(n);
      expect(tens.labels![tens.face]).toBe(tens.value);
      expect(units.labels![units.face]).toBe(units.value);
    }
    expect(rollDice("d%", () => 0.999).total).toBe(100);
    expect(rollDice("d%10", () => 0.999).total).toBe(90);
    expect(rollDice("d%10", () => 0).total).toBe(0);
    expect(rollDice("d00", () => 0.999)).toEqual(rollDice("d%10", () => 0.999));
  });
  it("preserves compound tens/units and drop decisions", () => {
    for (const sides of [44, 66]) {
      const result = rollDice(`2d${sides}kl1`, () => 0);
      expect(result.rolls).toEqual([11, 11]);
      expect(result.dice.map((die) => [die.value, die.role, die.kept])).toEqual([
        [1, "tens", true],
        [1, "units", true],
        [1, "tens", false],
        [1, "units", false]
      ]);
    }
  });
});

describe("custom numeric dice installation", () => {
  beforeAll(() => installToybox());
  const validate = (die: unknown) =>
    gameSystemSchema.safeParse({ ...toyboxDefinition(), dice3d: { version: 1, dice: [die] } });
  it("installs and exports custom definitions through the real bundle path", () => {
    const content = systemContentFor("toybox");
    const read = readSystemBundle(buildSystemBundle(content));
    expect(read.system.dice3d).toEqual(content.system.dice3d);
    writeSystemBundle(read);
    expect(systemContentFor("toybox").system.dice3d).toEqual(content.system.dice3d);
    expect(readSystemRepoDirectory(projectFile("fixtures", "plainbox")).system.dice3d).toBeUndefined();
  });
  it("selects faces uniformly, retaining repeated numeric values", () => {
    const die: CustomDie = { id: "fate", name: "Fate", shape: 6, values: [-1, -1, 0, 0, 1, 1] };
    expect(validate(die).success).toBe(true);
    for (let face = 0; face < 6; face++)
      expect(rollCustomDie("toybox", die, 1, () => (face + 0.5) / 6).dice[0]).toMatchObject({
        definition: "toybox:fate",
        face,
        value: die.values[face]
      });
  });
  it("checks authored convex geometry and complete stable result mappings", () => {
    const die = {
      id: "cube",
      name: "Cube",
      geometry: diceGeometry(6),
      resultFaces: [0, 1, 2, 3, 4, 5],
      values: [1, 2, 3, 4, 5, 6]
    };
    expect(validate(die).success).toBe(true);
    expect(validate({ ...die, resultFaces: [0, 0, 2, 3, 4, 5] }).success).toBe(false);
    expect(validate({ ...die, geometry: { ...die.geometry, faces: die.geometry.faces.slice(1) } }).success).toBe(false);
    expect(validate({ ...die, script: "alert(1)" }).success).toBe(false);
    expect(validate({ ...die, values: [1] }).success).toBe(false);
    expect(validate({ id: "bad", name: "Bad", shape: 7, values: [1, 2] }).success).toBe(false);
  });
});

describe("audience and preference boundaries", () => {
  beforeAll(() => {
    installToybox();
    db.prepare("INSERT INTO accounts (id,username,password_hash) VALUES (920,'dice-test','unused')").run();
    db.prepare("INSERT INTO rooms (id,name,system,theme,created_by) VALUES (920,'Dice','toybox','grim',920)").run();
  });
  it("defaults rooms off and personal animation on; disabling does not erase appearance", () => {
    expect(readDicePreferences(920).enabled).toBe(true);
    expect(presentDice(920, 920, rollDice("d6"), "room")).toEqual([]);
    expect(dicePreferencesSchema.safeParse(DEFAULT_DICE_PREFERENCES).success).toBe(true);
    db.prepare("INSERT INTO dice_preferences VALUES (?,?)").run(
      920,
      JSON.stringify({ ...DEFAULT_DICE_PREFERENCES, enabled: false, theme: "grim" })
    );
    db.prepare("UPDATE rooms SET dice_3d_enabled=1 WHERE id=920").run();
    const [animation] = presentDice(920, 920, rollDice("d6"), "room");
    expect(animation.appearance).toEqual(diceAppearance(DEFAULT_DICE_PREFERENCES, "grim"));
    expect(readDicePreferences(920).enabled).toBe(false);
  });
  it("uses the room dice set by default and preserves personal overrides", () => {
    const setPreferences = (preferences: typeof DEFAULT_DICE_PREFERENCES) =>
      db
        .prepare("UPDATE dice_preferences SET settings_json = ? WHERE account_id = 920")
        .run(JSON.stringify(preferences));
    setPreferences(DEFAULT_DICE_PREFERENCES);
    db.exec("UPDATE rooms SET dice_3d_theme='first-edition' WHERE id=920");
    expect(presentDice(920, 920, rollDice("d6"), "room")[0].appearance).toEqual(
      diceAppearance(DEFAULT_DICE_PREFERENCES, "first-edition")
    );
    setPreferences({ ...DEFAULT_DICE_PREFERENCES, theme: "used" });
    expect(presentDice(920, 920, rollDice("d6"), "room")[0].appearance).toEqual(
      diceAppearance(DEFAULT_DICE_PREFERENCES, "used")
    );
    setPreferences({ ...DEFAULT_DICE_PREFERENCES, theme: "custom" });
    expect(presentDice(920, 920, rollDice("d6"), "room")[0].appearance).toEqual(DEFAULT_DICE_PREFERENCES.custom);
    setPreferences(DEFAULT_DICE_PREFERENCES);
    db.exec("UPDATE rooms SET dice_3d_theme='room' WHERE id=920");
    expect(presentDice(920, 920, rollDice("d6"), "room")[0].appearance).toEqual(
      diceAppearance(DEFAULT_DICE_PREFERENCES, "grim")
    );
  });
  it.each(["heroic", "digital", "midnight-gold", "sea-glass"])(
    "keeps other preferences when %s dice retire",
    (theme) => {
      const preferences = {
        ...DEFAULT_DICE_PREFERENCES,
        enabled: false,
        custom: { ...DEFAULT_DICE_PREFERENCES.custom, body: "#334455" }
      };
      db.prepare("UPDATE dice_preferences SET settings_json = ? WHERE account_id = 920").run(
        JSON.stringify({ ...preferences, theme })
      );
      expect(readDicePreferences(920)).toEqual(preferences);
      db.prepare("UPDATE dice_preferences SET settings_json = ? WHERE account_id = 920").run(
        JSON.stringify(DEFAULT_DICE_PREFERENCES)
      );
    }
  );
  it("records only the two kept standard d6 faces for a public chat pair", () => {
    db.exec("UPDATE rooms SET dice_3d_enabled=1 WHERE id=920");
    const prepare = (expression: string) =>
      prepareDicePresentation(
        920,
        920,
        rollDice(expression, () => 0.5)
      );
    const check = prepare("2d6+1")!;
    expect(publicDicePair(check, true)).toEqual({ values: [4, 4], appearance: check.appearance, check: true });
    expect(publicDicePair(undefined)).toBeUndefined();
    expect(publicDicePair({ ...check, separateValues: [5, 5] })).toBeUndefined();
    for (const expression of ["d66", "2d6kh1", "3d6", "2d8"]) {
      expect(publicDicePair(prepare(expression))).toBeUndefined();
    }
    const fate = rollCustomDie("toybox", { id: "fate", name: "Fate", shape: 6, values: [-1, -1, 0, 0, 1, 1] }, 2);
    expect(publicDicePair(prepareDicePresentation(920, 920, fate))).toBeUndefined();
  });
  it("routes result metadata only to the explicit audience", () => {
    for (const audience of ["room", "roller", "roller-and-gms"] as const) {
      vi.clearAllMocks();
      presentDice(920, 920, rollDice("d20"), audience);
      expect(vi.mocked(broadcastRoom).mock.calls.length).toBe(audience === "room" ? 1 : 0);
      expect(vi.mocked(sendToRoomGms).mock.calls.length).toBe(audience === "roller-and-gms" ? 1 : 0);
      expect(vi.mocked(sendToRoomAccount).mock.calls.length).toBe(audience === "room" ? 0 : 1);
    }
  });
  it("keeps ordinary roll presentations available when the room's system package is missing", () => {
    db.exec(`INSERT INTO systems (id, name, origin, retired) VALUES ('missing-dice-system', 'Missing', 'installed', 1);
      INSERT INTO rooms (id, name, system, theme, created_by, dice_3d_enabled)
        VALUES (921, 'Legacy dice', 'missing-dice-system', 'used', 920, 1);`);
    const roll = rollDice("d6", () => 0.5);
    expect(presentDice(921, 920, roll, "room")[0]).toMatchObject({ roomId: 921, total: roll.total, dice: roll.dice });
  });
  it.each([
    ["paper", "play-v1"],
    ["jacaranda", "ciruela-v1"],
    ["chinese-cigarettes", "chinese-cigarettes-v1"],
    ["roanapur-1995", "roanapur-1995-v1"]
  ])("shares the %s textured set while filtering disabled system shapes out of the replay", (theme, texture) => {
    const original = systemContentFor("toybox");
    const { dice3d } = gameSystemSchema.parse({
      ...original.system,
      dice3d: { ...original.system.dice3d, version: 1, presentation: { shapes: "standard", customDice: false } }
    });
    const system = { ...original.system, dice3d };
    writeSystemBundle({ ...original, system }, () => registerSystem(system));
    try {
      db.prepare("UPDATE rooms SET dice_3d_theme=? WHERE id=920").run(theme);
      const six = rollDice("d6", () => 0.5);
      const seven = rollDice("d7", () => 0.5);
      const custom = rollCustomDie(
        "toybox",
        { id: "fate", name: "Fate", shape: 6, values: [-1, -1, 0, 0, 1, 1] },
        1,
        () => 0
      );
      expect(presentDice(920, 920, seven, "room")).toEqual([]);
      expect(presentDice(920, 920, custom, "roller")).toEqual([]);
      const frame = Array.from({ length: 14 }, (_, index) => index);
      const [animation] = presentDice(
        920,
        920,
        {
          ...six,
          dice: [seven.dice[0], six.dice[0]],
          physics: { width: 100, height: 100, radius: 10, stepMs: 16, frames: [frame] }
        },
        "room"
      );
      expect(animation.dice).toEqual(six.dice);
      expect(animation.physics?.frames).toEqual([frame.slice(7)]);
      expect(animation.appearance.texture).toBe(texture);
      expect(dicePreferencesSchema.safeParse({ ...DEFAULT_DICE_PREFERENCES, theme }).success).toBe(true);
    } finally {
      writeSystemBundle(original, () => registerSystem(original.system));
    }
  });

  it("continues a textured matching roll with the same dice fixed in the same tray", async () => {
    db.exec("UPDATE rooms SET dice_3d_enabled=1, dice_3d_theme='chinese-cigarettes' WHERE id=920");
    const draws = [0.4, 0.1, 0.4];
    const prior = rollDice("3d6", () => draws.shift()!);
    const pose = (x: number) => [x, 0, 0.31754, 0, 0, 0, 1];
    const priorFrame = [...pose(-3), ...pose(0), ...pose(3)];
    const physics = { width: 13, height: 9, radius: 0.55, stepMs: 1000 / 30, frames: [priorFrame] };
    const [initial] = presentDice(920, 920, { ...prior, physics }, "room");
    const continuation = keepDiceOnTray(initial, evaluateMatchingPool(prior.rolls))!;
    expect(continuation.fixed.dice.map(({ die }) => die.value)).toEqual([3, 3]);

    const reroll = await withPhysicalDice(() => rollDice("1d6"), continuation.fixed);
    const [animation] = presentDice(920, 920, reroll, "room", "Re-roll", continuation);
    expect(reroll.rolls).toHaveLength(1);
    expect(animation.continues).toBe(initial.id);
    expect(animation.appearance.texture).toBe("chinese-cigarettes-v1");
    expect(animation.dice.map(({ value }) => value)).toEqual([3, 3, reroll.rolls[0]]);
    expect(animation.physics).toMatchObject({ width: 13, height: 9, radius: 0.55 });
    const frames = animation.physics!.frames;
    expect(
      frames.every((frame) => frame.slice(0, 14).every((value, i) => value === [...pose(-3), ...pose(3)][i]))
    ).toBe(true);
    expect(frames[0].slice(14)).not.toEqual(frames.at(-1)!.slice(14));
  });
});
