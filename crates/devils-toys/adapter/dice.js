// Only the legacy synchronous character/Core evaluators need this adapter.
// Acquire exactly the draws requested by a fixture or a chained action.
// Production evaluation and face mapping both run in devils-rules.
import { physicalRandom, physicalResult } from "../../../server/src/dice-physics.js";
export const diceRandom = () => physicalRandom(() => native("random", 2 ** 32) / 2 ** 32);

export function rollDice(input, random) {
  if (!random || random === diceRandom) {
    const physical = physicalResult(
      "standard:" + input,
      () => native("dice.prepare", [input]),
      (faces) => native("dice.faces", [input, faces])
    );
    if (physical) return physical;
  }
  if (!random) return native("dice.random", [input]);
  const draws = Array.from({ length: native("dice.count", [input]) }, () => random());
  return native("dice.roll", [input, draws]);
}
export function rollCustomDie(system, die, count = 1, random) {
  const args = [system, die, count];
  if (!random) {
    const physical = physicalResult(
      "custom:" + system + ":" + die.id + ":" + count,
      () => native("dice.customTemplate", args),
      (faces) => native("dice.customFaces", [...args, faces])
    );
    return physical ?? native("dice.randomCustom", args);
  }
  if (!Number.isInteger(count) || count < 1 || count > 20) throw Error("Roll between 1 and 20 dice.");
  return native("dice.custom", [...args, Array.from({ length: count }, () => random())]);
}
export function applyFreeRollResult(roll, mode) {
  Object.assign(roll, native("dice.free", [roll, mode]));
}
export const evaluateMatchingPool = (...args) => native("dice.match", args);
export const keepMatchedDice = (...args) => native("dice.keep", args);
export const matchingRollMoves = (...args) => native("dice.moves", args);
export const resolveMatchingRoll = (...args) => native("dice.resolve", args);
export const evaluateSave = (...args) => native("dice.save", args);
export const evaluateCheck = (...args) => native("dice.check", args);
export const advanceRating = (...args) => native("dice.advance", args);
export const opposedWinner = (...args) => native("dice.opposed", args);
export const parseRollCommand = (body) => native("dice.command", [body]) ?? undefined;
