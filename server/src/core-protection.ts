import {
  applyCoreProtection,
  assessCoreDifficulty,
  coreCounterattackValue,
  coreRequirementCost,
  type CoreProtectionOption,
  type CoreProtectionStatus,
  type MatchingPoolResult
} from "@devils-toys/shared";
import { currentCoreProtectionTurn, type CoreEncounterAttack } from "./core-combat.js";

export interface ProtectionRoll {
  expires: number;
  private: boolean;
  attack?: CoreEncounterAttack;
  gritHero?: { id: number; name: string };
  result: MatchingPoolResult;
  protectionRequest?: string;
  protectionReceived?: number;
}

export function protectionAssessment(roll: ProtectionRoll) {
  const difficulty = roll.attack?.reactionDifficulty;
  if (difficulty) return assessCoreDifficulty(roll.result, difficulty);
}

export function protectionOpen(roomId: number, accountId: number, roll: ProtectionRoll) {
  return Boolean(
    !roll.private && roll.gritHero && roll.attack && currentCoreProtectionTurn(roomId, accountId, roll.attack)
  );
}

function targetsFor(
  roomId: number,
  accountId: number,
  roll: ProtectionRoll,
  rolls: ReadonlyMap<string, ProtectionRoll>,
  budget: number
) {
  if (!budget || !protectionOpen(roomId, accountId, roll)) return [];
  const prefix = `${roomId}:`;
  return [...rolls].flatMap(([key, other]) => {
    if (
      !key.startsWith(prefix) ||
      other === roll ||
      !other.protectionRequest ||
      !other.gritHero ||
      other.expires <= Date.now() ||
      other.attack?.encounterId !== roll.attack?.encounterId ||
      other.attack?.reactionRound !== roll.attack?.reactionRound ||
      !protectionOpen(roomId, Number(key.slice(prefix.length)), other)
    )
      return [];
    const base = protectionAssessment(other);
    if (!base) return [];
    const cost = coreRequirementCost(base.difficulty);
    const unmet = base.required - base.met - (other.protectionReceived ?? 0);
    if (unmet <= 0 || cost > budget) return [];
    const option: CoreProtectionOption = { id: other.protectionRequest, name: other.gritHero.name, cost, unmet };
    return [{ option, key }];
  });
}

export function coreProtectionStatus(
  roomId: number,
  accountId: number,
  roll: ProtectionRoll,
  rolls: ReadonlyMap<string, ProtectionRoll>
): CoreProtectionStatus {
  const base = protectionAssessment(roll);
  const received = roll.protectionReceived ?? 0;
  return {
    open: protectionOpen(roomId, accountId, roll),
    requested: Boolean(roll.protectionRequest),
    received,
    unmet: base ? base.required - applyCoreProtection(base, received).met : 0,
    targets: base
      ? targetsFor(roomId, accountId, roll, rolls, coreCounterattackValue(base)).map(({ option }) => option)
      : []
  };
}

export class CoreProtectionError extends Error {}

export function planCoreProtection(
  roomId: number,
  accountId: number,
  roll: ProtectionRoll,
  rolls: ReadonlyMap<string, ProtectionRoll>,
  requested: { id: string; count: number }[]
) {
  const base = protectionAssessment(roll);
  const budget = base ? coreCounterattackValue(base) : 0;
  const choices = targetsFor(roomId, accountId, roll, rolls, budget);
  let cost = 0;
  const seen = new Set<string>();
  const grants = requested.map(({ id, count }) => {
    const target = choices.find(({ option }) => option.id === id);
    if (!target || seen.has(id) || count > target.option.unmet)
      throw new CoreProtectionError("That Hero’s protection request changed. Review the current choices.");
    cost += target.option.cost * count;
    seen.add(id);
    return { ...target, count };
  });
  if (cost > budget)
    throw new CoreProtectionError("This Reaction Roll has too few qualifying successes for that protection.");
  return { grants, cost };
}
