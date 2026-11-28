import { STANDARD_DICE, type DiceShape, type PresentedDie } from "@devils-toys/shared";
import { simulateDice } from "@devils-toys/shared/dice-physics";

export function rollAppearanceDice(random = Math.random) {
  const dice = STANDARD_DICE.map((definition, group): PresentedDie => {
    const tens = definition === "d00";
    const shape = tens ? 10 : (Number(definition.slice(1)) as DiceShape);
    return {
      definition,
      shape,
      face: 0,
      value: tens ? 0 : 1,
      kept: true,
      group,
      ...(tens ? { role: "tens", labels: Array.from({ length: 10 }, (_, index) => index * 10) } : {})
    };
  });
  const results = (faces: number[]) =>
    dice.map((die, index) => ({ ...die, face: faces[index], value: die.labels?.[faces[index]] ?? faces[index] + 1 }));

  try {
    const { faces, replay } = simulateDice(dice, random);
    return { dice: results(faces), physics: replay };
  } catch {
    // A cocked or unavailable physics preview still has local sample results.
    return { dice: results(dice.map(({ shape }) => Math.floor(random() * shape))) };
  }
}
