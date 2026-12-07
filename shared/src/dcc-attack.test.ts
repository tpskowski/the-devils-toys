import { describe, expect, it } from "vitest";
import { attackOutcome, closeRangeStrength, combatAugur, combatTableEntry, weaponProfile } from "./dcc-attack.js";

import { canMarkDccMiss } from "./dcc-attack.js";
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
    const outcome = attackOutcome(sides, sides, sides + 1, undefined, undefined);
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

describe("DCC attacks", () => {
  it.each([
    ["Knife (as dagger, 1d4/1d10)", "1d4", "1d10"],
    ["Blowgun (1d3/1d5)", "1d3", "1d5"],
    ["Blackjack (1d3/2d6)", "1d3", "2d6"],
    ["Garrote (1/3d4)", "1", "3d4"]
  ])("separates normal and backstab damage for %s", (line, damage, backstab) => {
    expect(weaponProfile(line, {}, [], "")).toMatchObject({ damage, backstab });
  });
  it("resolves backstab criticals after checking fumbles and AC", () => {
    expect(attackOutcome(1, 20, 17, 12, undefined, true)).toBe("Fumble");
    expect(attackOutcome(8, 20, 11, 12, undefined, true)).toBe("Miss");
    expect(attackOutcome(8, 20, 12, 12, undefined, true)).toBe("Critical hit");
    expect(attackOutcome(8, 20, 12, undefined, undefined, true)).toBe("Critical threat");
    expect(attackOutcome(8, 20, 12, 12, undefined, false)).toBe("Hit");
  });
  it("uses occupation aliases, level-zero training and the DCC die chain", () => {
    const weapon = "Razor (as dagger, 1d4/1d10) × 2";
    expect(weaponProfile(weapon, { level: 1, actionDice: "1d20+1d14" }, [], "Dagger")).toMatchObject({
      sides: 20,
      damage: "1d4"
    });
    expect(weaponProfile(weapon, { level: 1 }, [], "Spear").sides).toBe(16);
    expect(weaponProfile(weapon, { level: 0 }, [], "Spear").sides).toBe(20);
  });
  it("applies Pack hunter to the occupation weapon, including its annotated inventory label", () => {
    const sheet = {
      luckyRoll: "Pack hunter: Attack and damage rolls",
      trainedWeapon: "Pitchfork (as spear)",
      birthAugurModifier: -2
    };
    expect(combatAugur(sheet, "Pitchfork (as spear, 1d8) \u00d7 2", []).weapon).toBe(-2);
    expect(combatAugur(sheet, "Spear (1d8)", []).weapon).toBe(0);
  });
  it("keeps the critical and fumble augurs separate from current Luck", () => {
    const sheet = { birthAugurModifier: 2, luckModifier: -1 };
    expect(combatAugur({ ...sheet, luckyRoll: "Warrior\u2019s arm: Critical hit tables" }, "", [])).toEqual({
      weapon: 0,
      critical: 2,
      fumble: 0
    });
    expect(combatAugur({ ...sheet, luckyRoll: "The Broken Star: Fumbles" }, "", [])).toEqual({
      weapon: 0,
      critical: 0,
      fumble: -2
    });
  });
  it("defaults a missing or malformed threat range to a natural 20", () => {
    for (const threat of [undefined, "", " ", "invalid", "0-20"]) {
      expect(attackOutcome(2, 20, 18, 12, threat)).toBe("Hit");
      expect(attackOutcome(19, 20, 20, undefined, threat)).toBe("");
      expect(attackOutcome(20, 20, 20, undefined, threat)).toBe("Critical hit");
    }
  });
  it("uses ordinary garrote damage and recognizes close-range Strength weapons", () => {
    expect(weaponProfile("Garrote (1/3d4)", {}, [], "").damage).toBe("1");
    for (const name of ["Dagger", "Dart", "Handaxe", "Javelin", "Sling"]) expect(closeRangeStrength(name)).toBe(true);
    expect(closeRangeStrength("Longbow (1d6)")).toBe(false);
  });
  it("resolves threats using the natural die and optional AC", () => {
    expect(attackOutcome(1, 20, 30, 10, "19-20")).toBe("Fumble");
    expect(attackOutcome(20, 20, 17, 30, "19-20")).toBe("Critical hit");
    expect(attackOutcome(19, 20, 20, 21, "19-20")).toBe("Miss");
    expect(attackOutcome(19, 20, 21, 21, "19-20")).toBe("Critical hit");
    expect(attackOutcome(23, 24, 30, undefined, "19-20")).toBe("Critical threat");
    expect(attackOutcome(16, 16, 20, 15, "19-20")).toBe("Hit");
  });
  it("looks up Luck-adjusted results against the selected table's bounds", () => {
    const rows = "**Roll** Result\n\n**0 or less** Low\n\n**1** Middle\n\n**2+** High\n\n";
    const book =
      "#### Table 4-2: Fumbles\n\n" +
      rows +
      "### Combat\n\n" +
      rows.replace("High", "Critical") +
      "#### Crit Table I: Test";
    expect(combatTableEntry(book, "Fumbles", -2)).toBe("Low");
    expect(combatTableEntry(book, "I", 12)).toBe("Critical");
    expect(combatTableEntry(book, "V", 1)).toBeUndefined();
  });
});
