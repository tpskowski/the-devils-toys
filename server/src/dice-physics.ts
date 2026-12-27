import { AsyncLocalStorage } from "node:async_hooks";
import type { FixedDice, PresentedDie } from "@devils-toys/shared";
import type { DiceResult } from "./dice.js";

import { simulate } from "./dice-worker.js";
export { DicePhysicsError } from "./dice-worker.js";

interface RollContext {
  rolls: { key: string; result: DiceResult }[];
  cursor: number;
  choices: number[];
  choiceCursor: number;
}
const context = new AsyncLocalStorage<RollContext>();
export class PendingPhysics extends Error {
  constructor(
    readonly key: string,
    readonly dice: PresentedDie[],
    readonly complete: (faces: number[]) => DiceResult
  ) {
    super("Preparing physical dice");
  }
}
export function physicalRandom(draw: () => number) {
  const current = context.getStore();
  if (!current) return draw();
  const index = current.choiceCursor++;
  return current.choices[index] ?? (current.choices[index] = draw());
}
export function physicalResult(
  key: string,
  prepare: () => DiceResult,
  complete: (faces: number[]) => DiceResult
): DiceResult | undefined {
  const current = context.getStore();
  if (!current) return;
  const cached = current.rolls[current.cursor++];
  if (cached) {
    if (cached.key !== key) throw new Error("The roll changed while its dice were being prepared. Please try again.");
    return cached.result;
  }
  throw new PendingPhysics(key, prepare().dice, complete);
}

/**
 * Prepare dice for synchronous rules evaluation without performing writes twice.
 * action must do all rolling before any write. PendingPhysics escapes before a
 * result exists; previously prepared rolls and non-dice choices replay unchanged.
 */
export async function withPhysicalDice<T>(action: () => T, fixed?: FixedDice): Promise<T> {
  const state: RollContext = { rolls: [], cursor: 0, choices: [], choiceCursor: 0 };
  for (;;) {
    state.cursor = 0;
    state.choiceCursor = 0;
    try {
      return context.run(state, action);
    } catch (error) {
      if (!(error instanceof PendingPhysics)) throw error;
      const simulation = await simulate(error.dice, fixed);
      // Build mechanics outside the context so this does not request another throw.
      const result = error.complete(simulation.faces);
      Object.defineProperty(result, "physics", { value: simulation.replay, enumerable: false });
      state.rolls.push({ key: error.key, result });
    }
  }
}
