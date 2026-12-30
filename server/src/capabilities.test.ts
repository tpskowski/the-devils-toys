import { describe, expect, it } from "vitest";
import { generateName, validateNames, type DiceRules } from "@devils-toys/shared";
import { evaluateSave, matchResult, resolveDiceResult, rollDice, prepareCheckExpression } from "./dice.js";
import { gameSystemSchema } from "./system-schema.js";

describe("configurable results", () => {
  const dice: DiceRules = {
    results: [
      { id: "high", source: "total", min: 15, sides: 20, modes: ["free", "skill"], label: "Hit" },
      {
        id: "perfect",
        source: "natural",
        equals: 20,
        sides: 20,
        modes: ["free", "skill", "save"],
        label: "Critical",
        priority: 10,
        style: "crit",
        passed: true
      },
      {
        id: "match",
        source: "natural",
        equalsField: "number",
        sides: 6,
        modes: ["free", "separate", "sheet"],
        style: "crit",
        label: "Match"
      }
    ]
  };
  it("gives natural faces priority over modified totals and ignores dropped faces", () => {
    expect(
      resolveDiceResult(
        rollDice("d20+1", () => 0.99),
        dice,
        "free"
      )?.tier
    ).toBe("perfect");
    expect(
      resolveDiceResult(
        rollDice("d20+19", () => 0),
        dice,
        "skill"
      )?.tier
    ).toBe("high");
    const values = [0.999, 0.01];
    expect(
      resolveDiceResult(
        rollDice("2d20kl1", () => values.shift()!),
        dice,
        "free"
      )
    ).toBeUndefined();
  });
  it("uses the same rules on a save", () => {
    const save = {
      sides: 20,
      success: "equal-or-under",
      automaticSuccess: 1,
      automaticFailure: 20,
      outcomes: { normal: { success: "Yes", failure: "No" } },
      types: []
    } as const;
    expect(evaluateSave(20, 5, "normal", { ...dice, save })).toMatchObject({ label: "Critical", passed: true });
  });
  it("requires the matching character value for single and separate faces", () => {
    const roll = rollDice("1d6", () => 0.51);
    for (const mode of ["free", "sheet", "separate"] as const) {
      expect(resolveDiceResult(roll, dice, mode, { number: "4" })?.label).toBe("Match");
      expect(resolveDiceResult(roll, dice, mode, { number: 3 })).toBeUndefined();
      expect(resolveDiceResult(roll, dice, mode)).toBeUndefined();
    }
    expect(
      matchResult([{ id: "total", label: "Sum", source: "total" }], { ...roll, separateValues: [4] })
    ).toBeUndefined();
  });
  it("supports four total bands, custom dice and bounded modifiers", () => {
    const skillCheck: NonNullable<DiceRules["skillCheck"]> = {
      dice: "1d12",
      label: "Trial",
      defaultDifficulty: 5,
      success: "equal-or-over",
      modifierLimits: { min: -1, max: 1 },
      results: [
        { id: "one", source: "total", max: 2, label: "Disaster" },
        { id: "two", source: "total", min: 3, max: 4, label: "Miss" },
        { id: "three", source: "total", min: 5, max: 9, label: "Hit" },
        { id: "four", source: "total", min: 10, label: "Perfect" }
      ]
    };
    expect(prepareCheckExpression("d12+5", skillCheck)).toBe("1d12+1");
    expect(
      [2, 3, 5, 10].map((total) => resolveDiceResult({ total, expression: "1d12" }, { skillCheck }, "skill")?.tier)
    ).toEqual(["one", "two", "three", "four"]);
    const schema = gameSystemSchema.shape.dice;
    expect(schema.safeParse({ skillCheck }).success).toBe(true);
    skillCheck.results![1].min = 4;
    expect(schema.safeParse({ skillCheck }).success).toBe(false);
  });
});

describe("names", () => {
  const pools = [
    { id: "title", values: ["Captain"] },
    { id: "name", values: ["Ash", "Sky"] },
    { id: "name", values: ["Leaf"], when: { field: "origin", equals: "forest" } }
  ];
  it("supports single names, literal punctuation, alternate templates and conditional pools", () => {
    const config = { templates: ["{title} {name} of Dawn", "{name}"], pools };
    expect(generateName(config, { origin: "forest" }, "", () => 0)).toBe("Captain Leaf of Dawn");
    expect(generateName(config, {}, "", () => 0.99)).toBe("Sky");
    expect(generateName({ templates: ["{name}"], pools }, {}, "Ash", () => 0)).toBe("Sky");
    expect(() => validateNames({ templates: ["{missing}"], pools }, new Set(["origin"]))).toThrow(/Unknown name pool/);
    expect(() => validateNames(config, new Set())).toThrow(/Unknown name condition/);
  });
});
