import { describe, expect, it } from "vitest";
import {
  type DccCombatRules,
  pairedOutcome,
  pairedAttackRule,
  lightweightWeapon,
  attackHandDice,
  shiftAttackDie,
  attackOutcome,
  combatAugur,
  combatTableEntry,
  weaponProfile
} from "./dcc-attack.js";

import { canMarkDccMiss } from "./dcc-attack.js";
const rules: DccCombatRules = {
  dice: [3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 30],
  baseDie: 20,
  fumbleFace: 1,
  untrainedFromLevel: 1,
  weaponFamilies: {},
  backstabWeapons: { dagger: "1d10", blackjack: "2d6", blowgun: "1d5", garrote: "3d4" },
  backstabClasses: ["rogue"],
  backstabCritical: true,
  missileWeapons: ["launcher"],
  closeStrengthWeapons: ["needle"],
  ammunition: ["pellets"],
  classWeapons: {},
  augurEffects: { "First tool": "startingWeapon", "Lucky strike": "critical", "Dropped charm": "fumble" },
  fumbleTable: "Mishaps",
  tables: {
    Mishaps: [
      { max: 0, text: "Low" },
      { min: 1, text: "High" }
    ],
    Example: [
      { min: 8, max: 12, text: "Middle" },
      { min: 13, text: "Critical" }
    ]
  }
};

it("allows manual misses only for pending damage without AC, including older chat entries", () => {
  const pending = { label: "Knife", actions: { damage: { expression: "1d4", modifier: 0 } } };
  const detail = "1d20 [8] · melee +1";
  const body = "Knife attack → 9";
  expect(canMarkDccMiss({ ...pending, targetAc: null, outcome: "" }, detail, body)).toBe(true);
  expect(canMarkDccMiss({ ...pending, targetAc: 0 }, detail, body)).toBe(false);
  expect(canMarkDccMiss(pending, detail, body)).toBe(true);
  expect(canMarkDccMiss(pending, detail + " · AC -1", body)).toBe(false);
  expect(canMarkDccMiss({ label: "Knife", actions: {}, targetAc: null }, detail, body)).toBe(false);
  for (const sides of [20, 24, 30]) {
    const outcome = attackOutcome(sides, sides, sides + 1, undefined, undefined, rules);
    const autoBody = "Knife attack → " + (sides + 1) + " · " + outcome;
    const autoDetail = "1d" + sides + " [" + sides + "] · melee +1";
    expect(canMarkDccMiss({ ...pending, targetAc: null, outcome }, autoDetail, autoBody)).toBe(false);
    expect(canMarkDccMiss({ ...pending, targetAc: null }, autoDetail, autoBody)).toBe(false);
    expect(canMarkDccMiss(pending, autoDetail, autoBody)).toBe(false);
  }
  const threat = body + " · Critical threat";
  expect(canMarkDccMiss({ ...pending, targetAc: null, outcome: "Critical threat" }, detail, threat)).toBe(true);
  expect(canMarkDccMiss(pending, detail, threat)).toBe(true);
});

describe("Two-weapon fighting", () => {
  const combat: DccCombatRules = {
    ...rules,
    twoWeaponFighting: {
      lightweightWeapons: ["dagger"],
      bands: [
        { minAgility: 0, primarySteps: -3, offhandSteps: -4, critical: "none" },
        { minAgility: 9, primarySteps: -2, offhandSteps: -3, critical: "none" },
        { minAgility: 12, primarySteps: -1, offhandSteps: -2, critical: "none" },
        { minAgility: 16, primarySteps: -1, offhandSteps: -1, critical: "maximum" },
        { minAgility: 18, primarySteps: 0, offhandSteps: -1, critical: "normal" }
      ]
    }
  };
  const band = (agility: number) => pairedAttackRule(combat, { class: "warrior", agility })!;
  it.each([
    [8, 12, 10],
    [9, 14, 12],
    [12, 16, 14],
    [16, 16, 16],
    [18, 20, 16]
  ])("sets both dice at Agility %i", (agi, p, o) => {
    const rule = band(agi);
    expect([rule.primarySteps, rule.offhandSteps].map((n) => shiftAttackDie(combat.dice, 20, n))).toEqual([p, o]);
  });
  it("preserves manual die steps when adding, switching or removing a second weapon", () => {
    const attack = (secondary?: number) =>
      attackHandDice(rules.dice, 20, -1, secondary ? { ...band(12), secondary } : undefined);
    expect(attack().sides).toBe(16);
    expect(attack(20)).toMatchObject({ sides: 14, offSides: 12 });
    expect(attack(16)).toMatchObject({ sides: 14, offSides: 10 });
    expect(attack().sides).toBe(16);
  });
  it("handles separate fumbles, conditional criticals and loss of expanded threat", () => {
    const result = (agility: number, face: number, primary: boolean, ac?: number) =>
      pairedOutcome(face, 7, primary, agility >= 18 && primary ? 20 : 16, face, ac, agility, band(agility), combat);
    expect(result(15, 16, true, 10)).toBe("Hit");
    expect(result(16, 16, true, 17)).toBe("Miss");
    expect(result(17, 16, true)).toBe("Critical threat");
    expect(result(16, 16, true, 16)).toBe("Critical hit");
    expect(result(16, 16, false, 10)).toBe("Hit");
    expect(result(18, 19, true, 10)).toBe("Hit");
    expect(result(18, 20, true, 30)).toBe("Critical hit");
    expect(result(18, 1, false)).toBe("Fumble");
  });
  it("allows custom lightweight overrides", () => {
    expect(lightweightWeapon(combat, "Dagger (1d4)")).toBe(true);
    expect(lightweightWeapon(combat, "Dagger", false)).toBe(false);
    expect(lightweightWeapon(combat, "Hooves", true)).toBe(true);
  });
});

describe("DCC attacks", () => {
  it.each([
    ["Knife (as dagger, 1d4/1d10)", "1d4", "1d10"],
    ["Blowgun (1d3/1d5)", "1d3", "1d5"],
    ["Blackjack (1d3/2d6)", "1d3", "2d6"],
    ["Garrote (1/3d4)", "1", "3d4"]
  ])("separates normal and backstab damage for %s", (line, damage, backstab) => {
    expect(weaponProfile(line, {}, [], "", rules)).toMatchObject({ damage, backstab });
  });
  it("resolves each hand against the other hand and the package's critical rule", () => {
    const pair = {
      agilityCutoff: 18,
      criticalFace: 16,
      primarySteps: -1,
      highAgilityPrimarySteps: 0,
      offhandSteps: -1
    };
    const result = (face: number, other: number, primary = true, agility = 16) =>
      pairedOutcome(face, other, primary, primary && agility >= 18 ? 20 : 16, face, 30, agility, pair, rules);
    expect(shiftAttackDie(rules.dice, 20, pair.primarySteps)).toBe(16);
    expect(result(16, 1)).toBe("Critical hit");
    expect(result(16, 1, false)).toBe("Critical hit");
    expect(result(1, 16)).toBe("Miss");
    expect(result(1, 1)).toBe("Fumble");
    expect(result(1, 1, false)).toBe("Miss");
    expect(result(16, 1, false, 18)).toBe("Miss");
    expect(result(20, 2, true, 18)).toBe("Critical hit");
  });
  it("applies a declared family to an acquired occupation weapon", () => {
    const configured = { ...rules, weaponFamilies: { "axe (any)": ["axe", "handaxe"] } };
    expect(weaponProfile("Cleaver (as axe, 1d6)", { level: 1 }, [], "Axe (any)", configured)).toMatchObject({
      sides: 20,
      trained: true
    });
  });
  it("resolves backstab criticals after checking fumbles and AC", () => {
    expect(attackOutcome(1, 20, 17, 12, undefined, rules, true)).toBe("Fumble");
    expect(attackOutcome(8, 20, 11, 12, undefined, rules, true)).toBe("Miss");
    expect(attackOutcome(8, 20, 12, 12, undefined, rules, true)).toBe("Critical hit");
    expect(attackOutcome(8, 20, 12, undefined, undefined, rules, true)).toBe("Critical threat");
    expect(attackOutcome(8, 20, 12, 12, undefined, rules, false)).toBe("Hit");
  });
  it("uses occupation aliases, level-zero training and the DCC die chain", () => {
    const weapon = "Razor (as dagger, 1d4/1d10) × 2";
    expect(weaponProfile(weapon, { level: 1, actionDice: "1d20+1d14" }, [], "Dagger", rules)).toMatchObject({
      sides: 20,
      damage: "1d4"
    });
    expect(weaponProfile(weapon, { level: 1 }, [], "Spear", rules).sides).toBe(16);
    expect(weaponProfile(weapon, { level: 0 }, [], "Spear", rules).sides).toBe(20);
  });
  it("applies the declared starting-weapon effect to the occupation weapon, including its annotated inventory label", () => {
    const sheet = {
      luckyRoll: "First tool: Attack and damage rolls",
      trainedWeapon: "Pitchfork (as spear)",
      birthAugurModifier: -2
    };
    expect(combatAugur(sheet, "Pitchfork (as spear, 1d8) \u00d7 2", [], rules).weapon).toBe(-2);
    expect(combatAugur(sheet, "Spear (1d8)", [], rules).weapon).toBe(0);
  });
  it("keeps the critical and fumble augurs separate from current Luck", () => {
    const sheet = { birthAugurModifier: 2, luckModifier: -1 };
    expect(combatAugur({ ...sheet, luckyRoll: "Lucky strike: Critical hit tables" }, "", [], rules)).toEqual({
      weapon: 0,
      critical: 2,
      fumble: 0
    });
    expect(combatAugur({ ...sheet, luckyRoll: "Dropped charm: Fumbles" }, "", [], rules)).toEqual({
      weapon: 0,
      critical: 0,
      fumble: -2
    });
  });
  it("defaults a missing or malformed threat range to a natural 20", () => {
    for (const threat of [undefined, "", " ", "invalid", "0-20"]) {
      expect(attackOutcome(2, 20, 18, 12, threat, rules)).toBe("Hit");
      expect(attackOutcome(19, 20, 20, undefined, threat, rules)).toBe("");
      expect(attackOutcome(20, 20, 20, undefined, threat, rules)).toBe("Critical hit");
    }
  });
  it("uses ordinary garrote damage and recognizes close-range Strength weapons", () => {
    expect(weaponProfile("Garrote (1/3d4)", {}, [], "", rules).damage).toBe("1");
    expect(weaponProfile("Needle", {}, [], "", rules).closeStrength).toBe(true);
    expect(weaponProfile("Launcher", {}, [], "", rules)).toMatchObject({ closeStrength: false, missile: true });
  });
  it("resolves threats using the natural die and optional AC", () => {
    expect(attackOutcome(1, 20, 30, 10, "19-20", rules)).toBe("Fumble");
    expect(attackOutcome(20, 20, 17, 30, "19-20", rules)).toBe("Critical hit");
    expect(attackOutcome(19, 20, 20, 21, "19-20", rules)).toBe("Miss");
    expect(attackOutcome(19, 20, 21, 21, "19-20", rules)).toBe("Critical hit");
    expect(attackOutcome(23, 24, 30, undefined, "19-20", rules)).toBe("Critical threat");
    expect(attackOutcome(16, 16, 20, 15, "19-20", rules)).toBe("Hit");
  });
  it("looks up Luck-adjusted results against the selected table's bounds", () => {
    expect(combatTableEntry(rules, "Mishaps", -2)?.text).toBe("Low");
    expect(combatTableEntry(rules, "Example", 12)?.text).toBe("Middle");
    expect(combatTableEntry(rules, "Example", 100)?.text).toBe("Critical");
    expect(combatTableEntry(rules, "Unknown", 1)).toBeUndefined();
  });
  it("uses the package's die chain, training threshold and critical policy", () => {
    const alternate = {
      ...rules,
      dice: [6, 10, 12],
      baseDie: 12,
      untrainedFromLevel: 0,
      backstabCritical: false,
      fumbleFace: 2
    };
    expect(weaponProfile("Launcher", {}, [], "", alternate)).toMatchObject({ sides: 10, trained: false });
    expect(attackOutcome(2, 12, 13, 10, undefined, alternate)).toBe("Fumble");
    expect(attackOutcome(7, 12, 13, 10, undefined, alternate, true)).toBe("Hit");
    expect(attackOutcome(12, 12, 12, 15, undefined, alternate)).toBe("Critical hit");
  });
});
