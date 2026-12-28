import { randomInt } from "node:crypto";
import { DIE_SIDES_PATTERN, limitDiceModifier } from "@devils-toys/shared";
import type {
  DiceResultRule,
  ResultMode,
  CustomDie,
  DiceRules,
  DiceShape,
  MatchingPoolResult,
  MatchingRollMove,
  PresentedDie,
  SavePosition
} from "@devils-toys/shared";
import type { DicePhysicsReplay } from "@devils-toys/shared";
import { physicalRandom, physicalResult } from "./dice-physics.js";

/** 32 unbiased random bits, also usable by creation's non-dice choices. */
export const diceRandom = () => physicalRandom(() => randomInt(0, 2 ** 32) / 2 ** 32);

export interface DiceResult {
  separateValues?: number[];
  expression: string;
  total: number;
  rolls: number[];
  keptRolls: number[];
  droppedRolls: number[];
  modifier: number;
  detail: string;
  dice: PresentedDie[];
  outcome?: SaveOutcome | ReturnType<typeof evaluateCheck> | ReturnType<typeof resolveDiceResult>;
  /** Live-only replay, deliberately non-enumerable when present. */
  physics?: DicePhysicsReplay;
}

export interface SaveOutcome {
  passed: boolean;
  label: string;
  target: number;
  position: SavePosition;
}

const matchingSuccessLabels = ["Basic", "Critical", "Extreme", "Impossible", "Jackpot!"] as const;

export function evaluateMatchingPool(rolls: readonly number[]): MatchingPoolResult {
  const faces = new Map<number, number>();
  for (const die of rolls) faces.set(die, (faces.get(die) ?? 0) + 1);
  const successes = [...faces]
    .filter(([, count]) => count >= 2)
    .sort(([leftFace, leftCount], [rightFace, rightCount]) => rightCount - leftCount || leftFace - rightFace)
    .map(([face, count]) => ({ face, count, level: matchingSuccessLabels[Math.min(count, 6) - 2] }));
  return {
    successes,
    label: matchingLabel(successes),
    snakeEyes: faces.get(1) ?? 0
  };
}

function matchingLabel(successes: MatchingPoolResult["successes"]) {
  return successes.map(({ level }) => level).join(" + ") || "No success";
}

export function keepMatchedDice(pool: readonly number[], result: MatchingPoolResult) {
  return pool.filter((die) => result.successes.some(({ face }) => face === die));
}

export function matchingRollMoves(
  pool: number[],
  result: MatchingPoolResult,
  move?: MatchingRollMove,
  improved?: boolean
): MatchingRollMove[] {
  if (keepMatchedDice(pool, result).length === pool.length) return [];
  if (!move) return result.successes.length ? ["reroll", "free-reroll"] : ["free-reroll"];
  return move !== "all-in" && improved ? ["all-in"] : [];
}

export function resolveMatchingRoll(
  prior: MatchingPoolResult,
  pool: number[],
  move: MatchingRollMove,
  riskFace?: number
) {
  const result = evaluateMatchingPool(pool);
  const improved = result.successes.some(
    ({ face, level }) => prior.successes.find((success) => success.face === face)?.level !== level
  );
  if (!improved && move === "all-in") result.successes = [];
  if (!improved && move === "reroll") result.successes = result.successes.filter(({ face }) => face !== riskFace);
  return {
    ...result,
    label: matchingLabel(result.successes),
    improved,
    lostFace: !improved && move === "reroll" ? riskFace : undefined
  };
}

function selectedIndexes(rolls: number[], selector?: string, selectorCount = 1) {
  const indexed = rolls.map((value, index) => ({ value, index }));
  if (!selector) return new Set(indexed.map(({ index }) => index));

  const ascending = selector.endsWith("l");
  const ranked = [...indexed].sort((left, right) => {
    const difference = ascending ? left.value - right.value : right.value - left.value;
    return difference || left.index - right.index;
  });
  const affected = new Set(ranked.slice(0, selectorCount).map(({ index }) => index));
  if (selector.startsWith("k")) return affected;
  return new Set(indexed.filter(({ index }) => !affected.has(index)).map(({ index }) => index));
}

const standardDicePattern = new RegExp(
  `^(\\d{0,2})d(${DIE_SIDES_PATTERN})(?:(kh|kl|dh|dl)(\\d{0,2}))?([+-]\\d{1,3})?$`
);

function normalizeExpression(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/d%(?!10)/, "d100")
    .replace(/d00$/, "d%10");
}

/** Apply system limits before physics, totals and the transcript are generated.
 * A free roll of other dice is independent of the preset. */
export function prepareCheckExpression(input: string, check?: DiceRules["skillCheck"], difficulty?: number) {
  if (!check?.tiers && !check?.results) return input;
  const match = standardDicePattern.exec(normalizeExpression(input));
  const sum = match && !match[3] && `${Number(match[1] || 1)}d${match[2]}` === check.dice;
  if (difficulty !== undefined && (!sum || difficulty !== check.defaultDifficulty))
    throw new Error("Use the system's dice and fixed thresholds for this check.");
  const limits = check.modifierLimits ?? check.tiers?.modifierLimits;
  if (!sum || !limits) return input;
  const modifier = limitDiceModifier(Number(match[5] ?? 0), limits);
  return check.dice + (modifier > 0 ? `+${modifier}` : modifier || "");
}

export function rollDice(input: string, random?: () => number): DiceResult {
  if (!random || random === diceRandom) {
    const result = physicalResult(
      `standard:${input}`,
      () => rollDice(input, () => 0),
      (faces) => {
        const template = rollDice(input, () => 0);
        const percentile = /^\d+d100(?:\D|$)/.test(template.expression);
        const draws = percentile
          ? Array.from(
              { length: faces.length / 2 },
              (_, i) => ((faces[i * 2] * 10 + faces[i * 2 + 1] || 100) - 0.5) / 100
            )
          : faces.map((face, i) => (face + 0.5) / template.dice[i].shape);
        let index = 0;
        return rollDice(input, () => draws[index++]);
      }
    );
    if (result) return result;
  }
  const expression = normalizeExpression(input);
  const tens = /^(\d{0,2})d%10$/.exec(expression);
  if (tens) {
    const rolled = rollDice(`${tens[1]}d10`, random);
    const rolls = rolled.rolls.map((value) => (value - 1) * 10);
    return {
      ...rolled,
      expression: `${rolls.length}d%10`,
      rolls,
      keptRolls: rolls,
      total: rolls.reduce((a, b) => a + b, 0),
      detail: `[${rolls.map((v) => String(v).padStart(2, "0")).join(", ")}]`,
      dice: rolled.dice.map((die, i) => ({
        ...die,
        definition: "d%10",
        value: rolls[i],
        face: rolls[i] / 10,
        role: "tens",
        labels: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
      }))
    };
  }
  const match = standardDicePattern.exec(expression);
  if (!match) throw new Error("Use a dice expression like 2d6+1 or 2d20kl1.");

  const count = Number(match[1] || 1);
  const sides = Number(match[2]);
  const selector = match[3];
  const selectorCount = Number(match[4] || 1);
  const modifier = Number(match[5] || 0);
  if (count < 1 || count > 20) throw new Error("Roll between 1 and 20 dice.");
  if (selector && (selectorCount < 1 || selectorCount > count))
    throw new Error("Keep or drop between 1 and the number of dice rolled.");
  if (selector?.startsWith("d") && selectorCount === count) throw new Error("A drop must leave at least one die.");

  const compoundSides = sides === 44 ? 4 : sides === 66 ? 6 : undefined;
  const componentRolls: number[][] = [];
  const draw = (sides: number) => (random ? Math.floor(random() * sides) + 1 : randomInt(1, sides + 1));
  const rolls = Array.from({ length: count }, () => {
    if (!compoundSides) return draw(sides);
    const digits = [draw(compoundSides), draw(compoundSides)];
    componentRolls.push(digits);
    return digits[0] * 10 + digits[1];
  });
  const keptIndexes = selectedIndexes(rolls, selector, selectorCount);
  const keptRolls = rolls.filter((_roll, index) => keptIndexes.has(index));
  const droppedRolls = rolls.filter((_roll, index) => !keptIndexes.has(index));
  const total = keptRolls.reduce((sum, roll) => sum + roll, 0) + modifier;
  const modifierText = modifier ? ` ${modifier > 0 ? "+" : "−"} ${Math.abs(modifier)}` : "";
  const rollDetail = compoundSides
    ? componentRolls.map(([tens, ones], index) => `[${tens}, ${ones}] → ${rolls[index]}`).join(", ")
    : `[${rolls.join(", ")}]`;
  const detail = droppedRolls.length
    ? `${compoundSides ? `${rollDetail} · ` : ""}kept [${keptRolls.join(", ")}] · dropped [${droppedRolls.join(", ")}]${modifierText}`
    : `${rollDetail}${modifierText}`;

  return {
    expression: `${count}d${sides}${selector ? `${selector}${selectorCount}` : ""}${match[5] ?? ""}`,
    total,
    rolls,
    keptRolls,
    droppedRolls,
    modifier,
    detail,
    dice: rolls.flatMap((value, group): PresentedDie[] => {
      const common = { kept: keptIndexes.has(group), group };
      if (compoundSides)
        return componentRolls[group].map((v, i) => ({
          ...common,
          definition: `d${compoundSides}`,
          shape: compoundSides,
          face: v - 1,
          value: v,
          role: i ? "units" : "tens"
        }));
      if (sides === 100)
        return [
          {
            ...common,
            definition: "d%10",
            shape: 10,
            face: Math.floor((value % 100) / 10),
            value: Math.floor((value % 100) / 10) * 10,
            role: "tens",
            labels: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]
          },
          {
            ...common,
            definition: "d%1",
            shape: 10,
            face: value % 10,
            value: value % 10,
            role: "units",
            labels: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
          }
        ];
      return [{ ...common, definition: `d${sides}`, shape: sides as DiceShape, face: value - 1, value }];
    })
  };
}

export function rollCustomDie(systemId: string, die: CustomDie, count = 1, random?: () => number): DiceResult {
  if (!random) {
    const result = physicalResult(
      `custom:${systemId}:${die.id}:${count}`,
      () => rollCustomDie(systemId, die, count, () => 0),
      (faces) => {
        let index = 0;
        return rollCustomDie(systemId, die, count, () => (faces[index++] + 0.5) / die.values.length);
      }
    );
    if (result) return result;
  }
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error("Roll between 1 and 20 dice.");
  const dice: PresentedDie[] = Array.from({ length: count }, (_, group) => {
    const face = random ? Math.floor(random() * die.values.length) : randomInt(die.values.length);
    return {
      definition: `${systemId}:${die.id}`,
      shape: die.shape ?? 6,
      face,
      value: die.values[face],
      kept: true,
      group,
      labels: die.values,
      custom: die
    };
  });
  const rolls = dice.map((die) => die.value);
  return {
    expression: `${count} × ${die.name}`,
    rolls,
    keptRolls: rolls,
    droppedRolls: [],
    modifier: 0,
    total: rolls.reduce((a, b) => a + b, 0),
    detail: `[${rolls.join(", ")}]`,
    dice
  };
}

export function applyFreeRollResult(roll: DiceResult, mode: "separate" | "kh1" | "kl1" | "dh1" | "dl1") {
  if (mode === "separate") {
    roll.separateValues = roll.rolls.map((value) => value + roll.modifier);
    if (roll.modifier) roll.detail += " on each die";
    return;
  }

  // Standard dice already accept keep/drop in their expression. Named system dice use the same ranking.
  if (mode.startsWith("d") && roll.rolls.length < 2) throw new Error("A drop must leave at least one die.");
  const kept = selectedIndexes(roll.rolls, mode, 1);
  roll.keptRolls = roll.rolls.filter((_, i) => kept.has(i));
  roll.droppedRolls = roll.rolls.filter((_, i) => !kept.has(i));
  for (const die of roll.dice) die.kept = kept.has(die.group);
  roll.total = roll.keptRolls.reduce((sum, value) => sum + value, roll.modifier);
  roll.detail = `kept [${roll.keptRolls.join(", ")}] · dropped [${roll.droppedRolls.join(", ")}]`;
}

export function evaluateSave(
  roll: number,
  target: number,
  position: SavePosition,
  rules: DiceRules,
  sheet?: Record<string, unknown>
): SaveOutcome & { style?: DiceResultRule["style"]; tier?: string } {
  if (!rules.save) throw new Error("This system does not define saving throws.");
  if (!Number.isInteger(target) || target < 1 || target > rules.save.sides)
    throw new Error(`Save targets must be between 1 and ${rules.save.sides}.`);
  if (!Number.isInteger(roll) || roll < 1 || roll > rules.save.sides) throw new Error("Invalid save roll.");

  const passed =
    roll === rules.save.automaticSuccess ||
    (roll !== rules.save.automaticFailure &&
      (rules.save.success === "equal-or-under" ? roll <= target : roll >= target));
  const labels = rules.save.outcomes[position] ?? rules.save.outcomes.normal;
  const automatic = rules.save.automaticLabels;
  let label = passed ? labels.success : labels.failure;
  if (automatic && roll === rules.save.automaticSuccess) label = automatic.success;
  else if (automatic && roll === rules.save.automaticFailure) label = automatic.failure;
  const special = matchResult(
    rules.results?.filter(
      (r) => r.modes.includes("save") && r.sides === rules.save?.sides && (!r.count || r.count === 1)
    ) ?? [],
    { expression: "1d" + rules.save.sides, total: roll, keptRolls: [roll] },
    sheet
  );
  if (special) return { ...special, passed: special.passed ?? passed, target, position };
  return { passed, label, target, position };
}

export function evaluateCheck(total: number, difficulty: number) {
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 30)
    throw new Error("Check difficulties must be between 1 and 30.");
  return { passed: total >= difficulty, label: total >= difficulty ? "Success" : "Failure", difficulty };
}

export function advanceRating(face: number, before: number, maximum: number) {
  const after = face > before ? Math.min(maximum, before + 1) : before;
  return { after, earned: after === maximum && after > before };
}

export function opposedWinner(
  first: { total: number; passed: boolean },
  second: { total: number; passed: boolean },
  mode: "active" | "open",
  best: "lower" | "higher"
): "first" | "second" | "reroll" {
  if (!first.passed) return mode === "open" && !second.passed ? "reroll" : "second";
  if (!second.passed) return "first";
  if (first.total === second.total) return mode === "open" ? "reroll" : "first";
  const firstWins = best === "lower" ? first.total < second.total : first.total > second.total;
  return firstWins ? "first" : "second";
}

type ResultInput = Pick<DiceResult, "total" | "expression" | "separateValues"> & Partial<Pick<DiceResult, "keptRolls">>;
export function matchResult(rules: readonly DiceResultRule[], roll: ResultInput, sheet: Record<string, unknown> = {}) {
  let winner: DiceResultRule | undefined;
  for (const rule of rules) {
    if (winner && (rule.priority ?? 0) <= (winner.priority ?? 0)) continue;
    const values = rule.source === "natural" ? (roll.keptRolls ?? []) : roll.separateValues ? [] : [roll.total];
    const raw = rule.equalsField ? sheet[rule.equalsField] : rule.equals;
    if (rule.equalsField && typeof raw !== "number" && (typeof raw !== "string" || !raw.trim())) continue;
    if (
      values.some(
        (v) => (raw === undefined || v === Number(raw)) && v >= (rule.min ?? -Infinity) && v <= (rule.max ?? Infinity)
      )
    )
      winner = rule;
  }
  if (!winner) return;
  return { tier: winner.id, label: winner.label, passed: winner.passed, style: winner.style };
}

export function evaluateTieredCheck(
  roll: ResultInput,
  check?: DiceRules["skillCheck"],
  sheet?: Record<string, unknown>
) {
  if (!check || roll.separateValues || roll.expression.replace(/[+-]\d+$/, "") !== check.dice) return;
  const { defaultDifficulty: difficulty, tiers } = check;
  const rules: DiceResultRule[] | undefined =
    check.results ??
    (tiers
      ? [
          { id: "miss", source: "total", max: difficulty - 1, label: tiers.miss },
          { id: "weakHit", source: "total", max: tiers.strongHitAt - 1, label: tiers.weakHit },
          { id: "strongHit", source: "total", label: tiers.strongHit }
        ]
      : undefined);
  if (!rules) return;
  const result = matchResult(rules, roll, sheet);
  if (result) return { ...result, passed: result.passed ?? roll.total >= difficulty, difficulty };
}

/** Explicit cross-mode rules override preset defaults. A natural is always a kept, unmodified face. */
export function resolveDiceResult(
  roll: ResultInput,
  dice: DiceRules,
  mode: ResultMode,
  sheet?: Record<string, unknown>
) {
  const match = /^(\d*)d(\d+)/.exec(roll.expression);
  if (!match) return;
  const rules =
    dice.results?.filter(
      (r) => r.modes.includes(mode) && r.sides === Number(match[2]) && (!r.count || r.count === Number(match[1] || 1))
    ) ?? [];
  const result = matchResult(rules, roll, sheet);
  const preset =
    mode === "free" || mode === "skill" || mode === "sheet"
      ? evaluateTieredCheck(roll, dice.skillCheck, sheet)
      : undefined;
  if (!result) return preset;
  return { ...result, passed: result.passed ?? preset?.passed, difficulty: preset?.difficulty };
}

export function parseRollCommand(body: string): string | undefined {
  const match = /^\/(?:r|roll)\s+(.+)$/i.exec(body.trim());
  return match?.[1];
}
