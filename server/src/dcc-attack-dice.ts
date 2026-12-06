import { rollDice, type DiceResult } from "./dice.js";
import { physicalResult } from "./dice-physics.js";

/** The first face is always the action die. All remaining faces and the flat deed bonus belong to the deed. */
export function rollDccAttackDice(sides: number, deed: string): DiceResult {
  const action = "1d" + sides;
  if (!deed) return rollDice(action);

  function pool(actionRandom?: () => number, deedRandom?: () => number): DiceResult {
    const hit = rollDice(action, actionRandom);
    const extra = rollDice(deed, deedRandom);
    const rolls = [...hit.rolls, ...extra.rolls];
    return {
      expression: hit.expression + " + " + extra.expression,
      dice: [...hit.dice, ...extra.dice.map((die) => ({ ...die, group: die.group + 1 }))],
      rolls,
      keptRolls: rolls,
      droppedRolls: [],
      modifier: extra.modifier,
      total: hit.total + extra.total,
      detail: hit.detail + " + " + extra.detail
    };
  }
  const result = physicalResult(
    "dcc-attack:" + action + ":" + deed,
    () =>
      pool(
        () => 0,
        () => 0
      ),
    (faces) => {
      const deedSides = rollDice(deed, () => 0).dice[0].shape;
      let next = 1;
      return pool(
        () => (faces[0] + 0.5) / sides,
        () => (faces[next++] + 0.5) / deedSides
      );
    }
  );
  return result ?? pool();
}
