import { describe, expect, it } from "vitest";
import type { GameSystem } from "@devils-toys/shared";
import {
  assessCoreDanger,
  assessCoreDifficulty,
  coreAttackGrit,
  coreCounterattackValue,
  coreGritLoss,
  coreHeroPool,
  coreRollOptions,
  coreStatblockDifficulty
} from "@devils-toys/shared";

/**
 * Save configurations, written out rather than borrowed from a system.
 *
 * These used to be `cairn.dice`, `monolith.dice`, and `cwn.dice`, read from the
 * systems compiled into this repository. No system is, so each case now states
 * the configuration it is testing — which is what a test of `evaluateSave`
 * should have done anyway: the interesting thing is the shape, not whose it is.
 */
const rollUnder: GameSystem["dice"] = {
  save: {
    sides: 20,
    success: "equal-or-under",
    automaticSuccess: 1,
    automaticFailure: 20,
    types: [],
    outcomes: { normal: { success: "Success", failure: "Failure" } }
  }
};

const rollOver: GameSystem["dice"] = {
  save: {
    sides: 20,
    success: "equal-or-over",
    automaticSuccess: 20,
    automaticFailure: 1,
    types: [],
    outcomes: { normal: { success: "Success", failure: "Failure" } }
  }
};

/** Roll-under, and with advantage and disadvantage naming their own outcomes. */
const withQualifiedOutcomes: GameSystem["dice"] = {
  save: {
    ...rollUnder.save!,
    outcomes: {
      normal: { success: "Success", failure: "Failure" },
      advantage: { success: "Enhanced success", failure: "Reduced failure" },
      disadvantage: { success: "Mixed success", failure: "Disastrous failure" }
    }
  }
};
import {
  evaluateCheck,
  evaluateTieredCheck,
  evaluateMatchingPool,
  evaluateSave,
  keepMatchedDice,
  matchingRollMoves,
  parseRollCommand,
  prepareCheckExpression,
  resolveMatchingRoll,
  rollDice,
  opposedWinner
} from "./dice.js";
import { advanceRating } from "./dice.js";

it("improves a rating only on a higher face and rewards crossing the cap once", () => {
  expect(advanceRating(16, 17, 18)).toEqual({ after: 17, earned: false });
  expect(advanceRating(17, 17, 18)).toEqual({ after: 17, earned: false });
  expect(advanceRating(18, 17, 18)).toEqual({ after: 18, earned: true });
  expect(advanceRating(20, 18, 18)).toEqual({ after: 18, earned: false });
});

describe("opposed checks", () => {
  it.each([
    [8, 8, true, true, "first", "reroll"],
    [8, 7, true, true, "second", "second"],
    [7, 8, true, true, "first", "first"],
    [14, 13, false, false, "second", "reroll"],
    [2, 18, false, true, "second", "second"],
    [18, 2, true, false, "first", "first"]
  ] as const)("resolves kept faces %i and %i", (a, b, passedA, passedB, active, open) => {
    const first = { total: a, passed: passedA },
      second = { total: b, passed: passedB };
    expect(opposedWinner(first, second, "active", "lower")).toBe(active);
    expect(opposedWinner(first, second, "open", "lower")).toBe(open);
  });
});

describe("evaluateMatchingPool", () => {
  it("counts separate success sets and counts ones even when they match", () => {
    expect(evaluateMatchingPool([4, 1, 4, 6, 4, 1, 3])).toEqual({
      successes: [
        { face: 4, count: 3, level: "Critical" },
        { face: 1, count: 2, level: "Basic" }
      ],
      label: "Critical + Basic",
      snakeEyes: 2
    });
  });

  it("reports a single Jackpot for seven matching dice", () => {
    expect(evaluateMatchingPool([2, 2, 2, 2, 2, 2, 2])).toEqual({
      successes: [{ face: 2, count: 7, level: "Jackpot!" }],
      label: "Jackpot!",
      snakeEyes: 0
    });
  });

  it("reports no success when all faces differ", () => {
    expect(evaluateMatchingPool([2, 1, 3])).toEqual({ successes: [], label: "No success", snakeEyes: 1 });
  });
});

describe("matching pool follow-ups", () => {
  it("keeps matching dice and allows All In only after an improvement", () => {
    const initial = [2, 3, 2, 5, 6];
    const prior = evaluateMatchingPool(initial);
    expect(keepMatchedDice(initial, prior)).toEqual([2, 2]);
    expect(matchingRollMoves(initial, prior)).toEqual(["reroll", "free-reroll"]);
    const pool = [2, 2, 2, 5, 6];
    const upgraded = resolveMatchingRoll(prior, pool, "reroll", 2);
    expect(upgraded).toMatchObject({ label: "Critical", improved: true });
    expect(matchingRollMoves(pool, upgraded, "reroll", upgraded.improved)).toEqual(["all-in"]);
    expect(resolveMatchingRoll(upgraded, [2, 2, 2, 1, 1], "all-in")).toMatchObject({
      label: "Critical + Basic",
      improved: true,
      snakeEyes: 2
    });
    const failed = resolveMatchingRoll(upgraded, [2, 2, 2, 1, 6], "all-in");
    expect(failed).toMatchObject({ label: "No success", improved: false, snakeEyes: 1 });
    expect(matchingRollMoves(pool, failed, "all-in", failed.improved)).toEqual([]);
  });

  it("loses exactly the chosen success even when it contains Gamble dice", () => {
    const initial = evaluateMatchingPool([1, 1, 4, 4, 4, 6]);
    const pool = [1, 1, 4, 4, 4, 2];
    const failed = resolveMatchingRoll(initial, pool, "reroll", 1);
    expect(failed).toMatchObject({ label: "Critical", improved: false, lostFace: 1, snakeEyes: 2 });
    expect(matchingRollMoves(pool, failed, "reroll", failed.improved)).toEqual([]);
  });

  it("allows a Free Re-roll from no successes and preserves existing successes", () => {
    const initial = [1, 2, 3];
    const prior = evaluateMatchingPool(initial);
    expect(matchingRollMoves(initial, prior)).toEqual(["free-reroll"]);
    expect(resolveMatchingRoll(prior, [4, 4, 2], "free-reroll")).toMatchObject({ label: "Basic", improved: true });
    expect(resolveMatchingRoll(evaluateMatchingPool([4, 4, 6]), [4, 4, 3], "free-reroll")).toMatchObject({
      label: "Basic",
      improved: false
    });
    expect(matchingRollMoves([4, 4], evaluateMatchingPool([4, 4]))).toEqual([]);
  });

  it("does not offer a reroll when every die is in a match", () => {
    const initial = [2, 3, 6, 6, 2, 6, 2, 3];
    const prior = evaluateMatchingPool(initial);
    expect(keepMatchedDice(initial, prior)).toEqual(initial);
    expect(matchingRollMoves(initial, prior)).toEqual([]);
  });
});

describe("Core Hero pool", () => {
  const definition = {
    lists: [],
    layout: {
      kind: "folio",
      title: "Outgunned",
      identity: "identity",
      stats: ["brawn", "smooth"],
      main: [],
      aside: []
    },
    sections: [
      {
        id: "brawn",
        label: "Brawn",
        fields: [
          { key: "brawn", label: "Brawn", kind: "number", defaultValue: 2 },
          { key: "fight", label: "Fight", kind: "number", defaultValue: 1 }
        ]
      },
      {
        id: "smooth",
        label: "Smooth",
        fields: [
          { key: "smooth", label: "Smooth", kind: "number", defaultValue: 2 },
          { key: "speech", label: "Speech", kind: "number", defaultValue: 1 }
        ]
      }
    ]
  } satisfies GameSystem["characterSheet"];

  it("combines any Attribute and Skill and uses saved scores with fallback defaults", () => {
    const options = coreRollOptions(definition, { speech: "3", hurt: true, tired: true, broken: true });
    const hero = { id: 11, name: "Test Hero", ...options };
    expect(coreHeroPool(hero, "brawn", "speech", 1, true)).toMatchObject({
      count: 5,
      raw: 5,
      penalties: ["Hurt", "Broken"]
    });
    expect(coreHeroPool(hero, "smooth", "fight", 0, false)).toMatchObject({ count: 2, raw: 2, penalties: ["Broken"] });
    expect(coreHeroPool(hero, "fight", "smooth", 0, false)).toBeUndefined();
  });

  it("applies the matching Condition and clamps the final pool at both limits", () => {
    const options = coreRollOptions(definition, { "like-a-fool": true, broken: true });
    const hero = { id: 11, name: "Test Hero", ...options };
    expect(coreHeroPool(hero, "smooth", "speech", -1, false)).toMatchObject({
      count: 2,
      raw: 0,
      penalties: ["Like a Fool", "Broken"]
    });
    expect(coreHeroPool(hero, "brawn", "fight", 8, false)).toMatchObject({ count: 9, raw: 10, penalties: ["Broken"] });
  });

  it("adds purchased dice and removes the Distracted penalty on the clearing Focus roll", () => {
    const hero = {
      id: 11,
      name: "Test Hero",
      broken: true,
      attributes: [{ key: "focus", label: "Focus", score: 3, condition: "Distracted" }],
      skills: [{ key: "fight", label: "Fight", score: 2 }]
    };
    expect(coreHeroPool(hero, "focus", "fight", 0, false, 2, true)).toMatchObject({ count: 6, penalties: ["Broken"] });
    expect(coreHeroPool(hero, "focus", "fight", 0, false, 2)).toMatchObject({
      count: 5,
      penalties: ["Distracted", "Broken"]
    });
  });
});

describe("Core difficulty", () => {
  it("combines three smaller successes or splits a larger one with a remainder", () => {
    const basicSets = evaluateMatchingPool([1, 1, 2, 2, 3, 3]);
    expect(assessCoreDifficulty(basicSets, "critical")).toMatchObject({ met: 1, required: 1, remaining: [] });
    expect(basicSets.label).toBe("Basic + Basic + Basic");
    const extreme = evaluateMatchingPool([4, 4, 4, 4]);
    expect(assessCoreDifficulty(extreme, "double-critical")).toMatchObject({
      met: 2,
      required: 2,
      remaining: ["Critical"]
    });
  });

  it("reports full, partial and unmet outcomes for double difficulty", () => {
    const oneCritical = evaluateMatchingPool([2, 2, 2, 1, 1]);
    expect(assessCoreDifficulty(oneCritical, "double-critical")).toMatchObject({
      met: 1,
      required: 2,
      remaining: ["Basic"]
    });
    expect(assessCoreDifficulty(oneCritical, "double-extreme")).toMatchObject({
      met: 0,
      required: 2,
      remaining: ["Critical", "Basic"]
    });
    expect(assessCoreDifficulty(oneCritical, "double-basic")).toMatchObject({
      met: 2,
      required: 2,
      remaining: ["2 Basic"]
    });
  });

  it("treats Jackpot as its own result and keeps separate successes available", () => {
    const jackpot = evaluateMatchingPool([1, 1, 1, 1, 1, 1, 2, 2]);
    expect(assessCoreDifficulty(jackpot, "impossible")).toMatchObject({
      jackpot: true,
      label: "Jackpot!",
      met: 1,
      required: 1,
      remaining: ["Basic"]
    });
  });
});

describe("Core Grit loss", () => {
  it("marks the Bad Box without choosing a Condition", () => {
    expect(coreGritLoss(6, 2, 3)).toMatchObject({
      after: 9,
      crossedBadBox: true,
      crossedHotBox: false,
      adrenalineGained: 0
    });
  });

  it("caps Grit loss, awards capped Hot Box Adrenaline, and stops overflow", () => {
    expect(coreGritLoss(7, 5, 9)).toMatchObject({
      after: 12,
      crossedBadBox: true,
      crossedHotBox: true,
      adrenalineAfter: 6,
      adrenalineGained: 1,
      rouletteRequired: false
    });
    expect(coreGritLoss(11, 2, 1)).toMatchObject({ after: 12, adrenalineAfter: 4, rouletteRequired: false });
  });

  it("requires Roulette only when a new loss arrives on a full track", () => {
    expect(coreGritLoss(12, 2, 1)).toMatchObject({
      after: 12,
      crossedHotBox: false,
      adrenalineGained: 0,
      rouletteRequired: true
    });
    expect(coreGritLoss(12, 2, 0).rouletteRequired).toBe(false);
  });
});

describe("Core Dangerous Rolls", () => {
  it("prices only unmet requirements and leaves smaller successes for Damage Control", () => {
    const losses = assessCoreDanger(assessCoreDifficulty(evaluateMatchingPool([1, 1, 2, 2, 2]), "double-critical"));
    expect(losses).toEqual({ grit: 3, maxDamageControl: 1 });
    expect(assessCoreDanger(assessCoreDifficulty(evaluateMatchingPool([1, 1, 4, 4]), "extreme"))).toEqual({
      grit: 9,
      maxDamageControl: 2
    });
    expect(assessCoreDanger(assessCoreDifficulty(evaluateMatchingPool([1, 1, 1, 2, 2, 2]), "double-critical"))).toEqual(
      { grit: 0, maxDamageControl: 0 }
    );
  });

  it("uses all remaining Grit on an Impossible failure without Damage Control", () => {
    const four = evaluateMatchingPool([1, 1, 1, 1]);
    expect(assessCoreDanger(assessCoreDifficulty(four, "impossible"))).toEqual({
      grit: "all-remaining",
      maxDamageControl: 0
    });
    expect(assessCoreDanger(assessCoreDifficulty(four, "double-extreme"))).toEqual({ grit: 9, maxDamageControl: 0 });
    const jackpot = evaluateMatchingPool([1, 1, 1, 1, 1, 1]);
    expect(assessCoreDanger(assessCoreDifficulty(jackpot, "impossible"))).toEqual({ grit: 0, maxDamageControl: 0 });
  });
});

describe("Core encounter attacks", () => {
  it("reserves the successes needed for defense before counting counterattack hits", () => {
    const result = evaluateMatchingPool([2, 2, 2, 3, 3, 3]);
    const surplus = coreCounterattackValue(assessCoreDifficulty(result, "critical"));
    expect(surplus).toBe(3);
    expect(coreAttackGrit(result, "critical", 9, 6, 6, [], false, surplus)).toMatchObject({ hits: 1, after: 5 });
    expect(coreAttackGrit(result, "basic", 2, 6, 6, [], false, surplus)).toMatchObject({ hits: 2, after: 4 });
  });

  it("offers no automatic counterattack after partial defense or a Jackpot", () => {
    const partial = assessCoreDifficulty(evaluateMatchingPool([2, 2, 2, 3, 3]), "double-critical");
    expect(partial).toMatchObject({ met: 1, required: 2, remainingValue: 1 });
    expect(coreCounterattackValue(partial)).toBe(0);
    const jackpot = assessCoreDifficulty(evaluateMatchingPool([2, 2, 2, 2, 2, 2]), "basic");
    expect(coreCounterattackValue(jackpot)).toBe(0);
  });

  it("spends appropriate successes, including conversions, up to the selected limit", () => {
    const result = evaluateMatchingPool([3, 3, 3, 1, 1]);
    expect(coreAttackGrit(result, "basic", 27, 6, 6, [], false)).toMatchObject({ hits: 4, after: 2 });
    expect(coreAttackGrit(result, "basic", 1, 6, 6, [], false)).toMatchObject({ hits: 1, after: 5 });
    expect(coreAttackGrit(result, "critical", 27, 6, 6, [], false)).toMatchObject({ hits: 1, after: 5 });
    expect(coreStatblockDifficulty(" 2   Critical ")).toBe("double-critical");
  });

  it("awards crossed Hot Boxes once and stops Hard to Kill at the first box", () => {
    const result = evaluateMatchingPool([4, 4, 4, 4]);
    expect(coreAttackGrit(result, "basic", 27, 8, 9, [3, 3, 6], false)).toMatchObject({ after: 0, adrenaline: 2 });
    expect(coreAttackGrit(result, "basic", 27, 8, 9, [3, 3, 6], true)).toMatchObject({ after: 6, adrenaline: 1 });
    expect(coreAttackGrit(result, "basic", 27, 6, 9, [3, 6], true)).toMatchObject({ after: 3, adrenaline: 1 });
  });

  it("adds Combo Grit only after a hit and stops at a Hard to Kill Hot Box", () => {
    const result = evaluateMatchingPool([2, 2, 3, 4]);
    expect(coreAttackGrit(result, "basic", 1, 6, 6, [2], false, undefined, 2)).toMatchObject({
      hits: 1,
      after: 3,
      adrenaline: 1
    });
    expect(coreAttackGrit(result, "critical", 1, 6, 6, [2], false, undefined, 2)).toMatchObject({
      hits: 0,
      after: 6,
      adrenaline: 0
    });
    expect(coreAttackGrit(result, "basic", 1, 6, 6, [2, 3], true, undefined, 2)).toMatchObject({
      hits: 1,
      after: 4,
      adrenaline: 1
    });
  });

  it("leaves a Jackpot outcome for the player and Director", () => {
    const jackpot = evaluateMatchingPool([2, 2, 2, 2, 2, 2]);
    expect(coreAttackGrit(jackpot, "basic", 27, 5, 5, [1], false)).toEqual({
      jackpot: true,
      hits: 0,
      after: 5,
      adrenaline: 0
    });
  });
});

it("refuses saving throws for a system offering only free dice", () => {
  expect(() => evaluateSave(10, 12, "normal", { defaultSides: 6 })).toThrow(/does not define saving throws/);
});

function sequence(...values: number[]) {
  let index = 0;
  return () => values[index++] ?? 0;
}

describe("dice expressions", () => {
  it("parses both roll commands", () => {
    expect(parseRollCommand("/r d20")).toBe("d20");
    expect(parseRollCommand("/roll 2d6kh1+1")).toBe("2d6kh1+1");
  });

  it("rolls deterministic dice with modifiers", () => {
    expect(rollDice("2d6+1", () => 0).total).toBe(3);
  });

  it("rolls a d30 across its full range", () => {
    expect(rollDice("d30", () => 0).total).toBe(1);
    expect(rollDice("d30", () => 0.999)).toMatchObject({ expression: "1d30", total: 30, rolls: [30] });
  });

  /**
   * A plain die, unlike d44 and d66, which are two dice read as tens and ones.
   * The regexes that accept it are built from SUPPORTED_DIE_SIDES rather than
   * spelling the list out, so this covers the roller and the alternation both.
   */
  it("rolls a d5 across its full range", () => {
    expect(rollDice("d5", () => 0)).toMatchObject({ expression: "1d5", total: 1, rolls: [1] });
    expect(rollDice("d5", () => 0.999)).toMatchObject({ expression: "1d5", total: 5, rolls: [5] });
    expect(rollDice("3d5kh1+1", sequence(0, 0.5, 0.999)).total).toBe(6);
  });

  it("still refuses a die it does not have", () => {
    expect(() => rollDice("d9")).toThrow(/dice expression/);
    expect(() => rollDice("d50")).toThrow(/dice expression/);
  });

  it("rolls d44 and d66 as separate tens and ones dice", () => {
    const d44 = rollDice("d44", sequence(0, 0.99));
    expect(d44).toMatchObject({
      expression: "1d44",
      total: 14,
      rolls: [14],
      keptRolls: [14],
      detail: "[1, 4] → 14"
    });

    const d66 = rollDice("d66+2", sequence(0.99, 0));
    expect(d66).toMatchObject({
      expression: "1d66+2",
      total: 63,
      rolls: [61],
      keptRolls: [61],
      modifier: 2
    });
    expect(d66.detail).toContain("[6, 1] → 61");
  });

  it("treats each d44 or d66 pair as one die for counts and selectors", () => {
    const result = rollDice("2d44kh1", sequence(0, 0, 0.99, 0.99));
    expect(result.rolls).toEqual([11, 44]);
    expect(result.keptRolls).toEqual([44]);
    expect(result.droppedRolls).toEqual([11]);
    expect(result.total).toBe(44);
  });

  it("keeps or drops dice before applying the modifier", () => {
    const highest = rollDice("3d6kh1+2", sequence(0, 0.5, 0.99));
    expect(highest.total).toBe(8);
    expect(highest.keptRolls).toEqual([6]);
    expect(highest.droppedRolls).toEqual([1, 4]);

    expect(rollDice("3d6dl1", sequence(0, 0.5, 0.99)).total).toBe(10);
    expect(rollDice("2d6dh1", sequence(0, 0.99)).total).toBe(1);
  });

  it("rejects unsupported dice and invalid selectors", () => {
    expect(() => rollDice("1d2")).toThrow();
    expect(() => rollDice("2d6kh3")).toThrow();
    expect(() => rollDice("2d6dl2")).toThrow();
  });
});

describe("three 2d6 outcomes", () => {
  const check: NonNullable<GameSystem["dice"]["skillCheck"]> = {
    dice: "2d6",
    success: "equal-or-over",
    defaultDifficulty: 7,
    label: "Move",
    tiers: { miss: "Miss", weakHit: "Weak Hit", strongHit: "Strong Hit", strongHitAt: 10 }
  };
  it.each([
    ["2d6-3", 5, 4, 6, "Miss"],
    ["2d6-1", 4, 4, 7, "Weak Hit"],
    ["2d6", 5, 4, 9, "Weak Hit"],
    ["2d6+4", 3, 3, 10, "Strong Hit"]
  ] as const)("uses the modified total of %s for the boundary at %i + %i", (expression, a, b, total, label) => {
    const roll = rollDice(expression, sequence((a - 0.5) / 6, (b - 0.5) / 6));
    expect(roll.total).toBe(total);
    expect(evaluateTieredCheck(roll, check)).toMatchObject({ label, passed: total >= 7, difficulty: 7 });
  });
  it("reads both thresholds and the label from the system", () => {
    expect(
      evaluateTieredCheck(
        { expression: "2d6", total: 6 },
        {
          ...check,
          defaultDifficulty: 6,
          tiers: { miss: "No", weakHit: "Maybe", strongHit: "Yes", strongHitAt: 8 }
        }
      )?.label
    ).toBe("Maybe");
  });
  it.each([
    ["2d6-4", 4, 6, "2d6-3", -3, 7, "Weak Hit"],
    [" 02D6 + 5 ", 4, 1, "2d6+4", 4, 9, "Weak Hit"]
  ] as const)("caps %s before computing the result and the log", (input, a, b, expression, modifier, total, label) => {
    const limited = { ...check, tiers: { ...check.tiers!, modifierLimits: { min: -3, max: 4 } } };
    for (const difficulty of [undefined, 7]) {
      const effective = prepareCheckExpression(input, limited, difficulty);
      const roll = rollDice(effective, sequence((a - 0.5) / 6, (b - 0.5) / 6));
      expect(roll).toMatchObject({ expression, modifier, total, rolls: [a, b] });
      expect(roll.detail).toBe(`[${a}, ${b}] ${modifier < 0 ? "−" : "+"} ${Math.abs(modifier)}`);
      expect(evaluateTieredCheck(roll, limited)?.label).toBe(label);
    }
  });
  it("only limits declared sums and refuses incompatible preset requests before rolling", () => {
    const limited = { ...check, tiers: { ...check.tiers!, modifierLimits: { min: -1, max: 2 } } };
    expect(prepareCheckExpression("2d6+5", limited)).toBe("2d6+2");
    expect(prepareCheckExpression("2d6+5", check)).toBe("2d6+5");
    expect(prepareCheckExpression("2d6+5")).toBe("2d6+5");
    for (const input of ["1d6-9", "2d6kh1+5", "d66+5", "2d8+7"]) {
      expect(prepareCheckExpression(input, limited)).toBe(input);
      expect(() => prepareCheckExpression(input, limited, 7)).toThrow(/fixed thresholds/);
    }
    expect(() => prepareCheckExpression("2d6", limited, 8)).toThrow(/fixed thresholds/);
  });
  it("leaves ordinary checks, selectors, separate dice and unrelated rolls alone", () => {
    const roll = rollDice("2d6", () => 0.5);
    expect(evaluateTieredCheck(roll, { ...check, tiers: undefined })).toBeUndefined();
    expect(evaluateTieredCheck({ ...roll, separateValues: roll.rolls }, check)).toBeUndefined();
    for (const expression of ["1d6", "d66", "2d6kh1", "3d6", "2d8"]) {
      expect(
        evaluateTieredCheck(
          rollDice(expression, () => 0.5),
          check
        )
      ).toBeUndefined();
    }
  });
});

describe("system saves", () => {
  it("labels the kept automatic face, including when a discarded die shows the opposite extreme", () => {
    const rules = { save: { ...rollUnder.save!, automaticLabels: { success: "Best", failure: "Worst" } } };
    for (const [selector, expected] of [
      ["kl1", "Best"],
      ["kh1", "Worst"]
    ] as const) {
      const faces = [0, 0.99, 0.5];
      const result = rollDice(`3d20${selector}`, () => faces.shift()!);
      expect(evaluateSave(result.total, 20, "normal", rules).label).toBe(expected);
    }
    expect(evaluateSave(12, 12, "normal", rules).label).toBe("Success");
    expect(evaluateSave(13, 12, "normal", rules).label).toBe("Failure");
  });
  it("applies roll-under saves and automatic 1/20 outcomes", () => {
    expect(evaluateSave(12, 12, "normal", rollUnder).passed).toBe(true);
    expect(evaluateSave(1, 1, "normal", rollUnder).passed).toBe(true);
    expect(evaluateSave(20, 20, "normal", rollUnder).passed).toBe(false);
  });

  it("uses ADV and DIS to change outcome quality without changing the roll", () => {
    expect(evaluateSave(8, 10, "advantage", withQualifiedOutcomes)).toMatchObject({
      passed: true,
      label: "Enhanced success"
    });
    expect(evaluateSave(18, 10, "advantage", withQualifiedOutcomes)).toMatchObject({
      passed: false,
      label: "Reduced failure"
    });
    expect(evaluateSave(8, 10, "disadvantage", withQualifiedOutcomes)).toMatchObject({
      passed: true,
      label: "Mixed success"
    });
    expect(evaluateSave(18, 10, "disadvantage", withQualifiedOutcomes)).toMatchObject({
      passed: false,
      label: "Disastrous failure"
    });
  });

  it("applies roll-over saves, where the natural outcomes invert", () => {
    expect(evaluateSave(12, 12, "normal", rollOver).passed).toBe(true);
    expect(evaluateSave(11, 12, "normal", rollOver).passed).toBe(false);
    expect(evaluateSave(20, 20, "normal", rollOver).passed).toBe(true);
    expect(evaluateSave(1, 1, "normal", rollOver).passed).toBe(false);
  });

  it("evaluates skill checks against their difficulty", () => {
    expect(evaluateCheck(8, 8)).toMatchObject({ passed: true, label: "Success" });
    expect(evaluateCheck(7, 8)).toMatchObject({ passed: false, label: "Failure" });
  });
});
