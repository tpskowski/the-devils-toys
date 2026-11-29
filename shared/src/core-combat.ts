import {
  coreDifficultyCost,
  coreDifficultyLabel,
  CORE_DIFFICULTIES,
  coreSuccessValue,
  type CoreDifficulty
} from "./core-difficulty.js";
import type { MatchingPoolResult } from "./index.js";

export interface CoreAttackTarget {
  id: number;
  name: string;
  attackDifficulty?: CoreDifficulty;
  attackDice?: { ranged: number; melee: number };
}

export function coreTargetDiceModifier(target: CoreAttackTarget, ranged: boolean, explosive: boolean) {
  if (!target.attackDice || explosive) return 0;
  return ranged ? target.attackDice.ranged : target.attackDice.melee;
}

export const CORE_COVER_LEVELS = ["none", "partial", "total"] as const;
export type CoreCoverLevel = (typeof CORE_COVER_LEVELS)[number];
export const CORE_COVER_LABELS: Record<CoreCoverLevel, string> = {
  none: "No cover",
  partial: "Partial Cover",
  total: "Total Cover"
};

export function coreCoverMoveCost(level: CoreCoverLevel, recipients: number) {
  return recipients === 2 ? 9 : level === "total" ? 3 : 1;
}

export function coreCoverModifier(level: CoreCoverLevel, reaction: boolean) {
  return level === "total" ? (reaction ? 0 : -3) : level === "partial" ? (reaction ? 1 : -1) : 0;
}

export interface CoreCoverOptions {
  level: CoreCoverLevel;
  actionTurn?: number;
  quickAvailable: boolean;
  fullAvailable: boolean;
  fullSpent: boolean;
  allies: { id: number; name: string; level: CoreCoverLevel }[];
}

export interface CoreProtectionOption {
  id: string;
  name: string;
  cost: number;
  unmet: number;
}

export interface CoreProtectionStatus {
  open: boolean;
  requested: boolean;
  received: number;
  unmet: number;
  targets: CoreProtectionOption[];
}

export function coreStatblockDifficulty(value: unknown) {
  if (typeof value !== "string") return;
  const label = value.trim().replace(/\s+/g, " ").toLowerCase();
  return CORE_DIFFICULTIES.find((difficulty) => coreDifficultyLabel(difficulty).toLowerCase() === label);
}

export function coreAttackGrit(
  result: MatchingPoolResult,
  defense: CoreDifficulty,
  hitLimit: number,
  current: number,
  maximum: number,
  hotBoxes: number[],
  hardToKill: boolean,
  successValue = coreSuccessValue(result),
  combo = 0
) {
  const jackpot = result.successes.some(({ count }) => count >= 6);
  const hits = jackpot ? 0 : Math.min(hitLimit, Math.floor(successValue / coreDifficultyCost(defense)));
  const before = maximum - current;
  const after = Math.min(maximum, before + hits + (hits ? combo : 0));
  const crossed = [...new Set(hotBoxes)].sort((a, b) => a - b).filter((box) => box > before && box <= after);
  const marked = hardToKill && crossed.length ? crossed[0] : after;
  return {
    hits,
    jackpot,
    after: maximum - marked,
    adrenaline: hardToKill ? Math.min(1, crossed.length) : crossed.length
  };
}

export function coreCounterattackValue(assessment: {
  met: number;
  required: number;
  remainingValue: number;
  jackpot: boolean;
}) {
  return !assessment.jackpot && assessment.met === assessment.required ? assessment.remainingValue : 0;
}
