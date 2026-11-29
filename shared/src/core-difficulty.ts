import type { MatchingPoolResult } from "./index.js";

export const CORE_DIFFICULTIES = [
  "basic",
  "double-basic",
  "critical",
  "double-critical",
  "extreme",
  "double-extreme",
  "impossible"
] as const;
export type CoreDifficulty = (typeof CORE_DIFFICULTIES)[number];

const levels = ["Basic", "Critical", "Extreme", "Impossible"] as const;
const values = [1, 3, 9, 27] as const;
const difficulties = {
  basic: [0, 1],
  "double-basic": [0, 2],
  critical: [1, 1],
  "double-critical": [1, 2],
  extreme: [2, 1],
  "double-extreme": [2, 2],
  impossible: [3, 1]
} as const satisfies Record<CoreDifficulty, readonly [number, number]>;

export function coreSuccessValue(result: MatchingPoolResult) {
  return result.successes.reduce((total, { count }) => total + (values[count - 2] ?? 0), 0);
}

export function coreDifficultyCost(difficulty: CoreDifficulty) {
  const [level, required] = difficulties[difficulty];
  return values[level] * required;
}

export function coreDifficultySets(difficulty: CoreDifficulty) {
  const [level, required] = difficulties[difficulty];
  return { dice: level + 2, sets: required };
}

export function coreRequirementCost(difficulty: CoreDifficulty) {
  return values[difficulties[difficulty][0]];
}

export function coreDifficultyLabel(difficulty: CoreDifficulty) {
  const [level, required] = difficulties[difficulty];
  return required === 2 ? `2 ${levels[level]}` : levels[level];
}

export function coreSuccessValueLabel(value: number) {
  const levelsLeft: string[] = [];
  for (let index = levels.length - 1; index >= 0; index--) {
    const count = Math.floor(value / values[index]);
    if (count) levelsLeft.push(count > 1 ? `${count} ${levels[index]}` : levels[index]);
    value %= values[index];
  }
  return levelsLeft;
}

export function assessCoreDifficulty(result: MatchingPoolResult, difficulty: CoreDifficulty) {
  const [level, required] = difficulties[difficulty];
  const jackpot = result.successes.some(({ count }) => count >= 6);
  let available = coreSuccessValue(result);
  const cost = values[level];
  const met = jackpot ? required : Math.min(required, Math.floor(available / cost));
  if (!jackpot) available -= met * cost;
  const label = jackpot
    ? "Jackpot!"
    : met === required
      ? "Difficulty met"
      : met
        ? `Partial (${met} of ${required})`
        : "Difficulty unmet";
  return {
    difficulty,
    label,
    met,
    required,
    remaining: coreSuccessValueLabel(available),
    remainingValue: available,
    jackpot
  };
}

export type CoreDifficultyAssessment = ReturnType<typeof assessCoreDifficulty>;

export function applyCoreProtection(assessment: CoreDifficultyAssessment, granted: number): CoreDifficultyAssessment {
  if (!granted || assessment.jackpot) return assessment;
  const met = Math.min(assessment.required, assessment.met + granted);
  return {
    ...assessment,
    met,
    label: met === assessment.required ? "Difficulty met" : `Partial (${met} of ${assessment.required})`
  };
}

export function assessCoreDanger(assessment: CoreDifficultyAssessment) {
  const unmet = assessment.required - assessment.met;
  if (!unmet) return { grit: 0, maxDamageControl: 0 } as const;
  if (assessment.difficulty === "impossible") return { grit: "all-remaining", maxDamageControl: 0 } as const;
  const [level] = difficulties[assessment.difficulty];
  const grit = unmet * values[level];
  return { grit, maxDamageControl: Math.min(grit, assessment.remainingValue) };
}
