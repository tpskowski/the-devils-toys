import { STANDARD_DICE, standardDieShape, type PresentedDie, type StandardDie } from "@devils-toys/shared";
import { simulateDice } from "@devils-toys/shared/dice-physics";

export function rollAppearanceDice(random = Math.random, definitions: readonly StandardDie[] = STANDARD_DICE) {
  const dice = definitions.map((definition, group): PresentedDie => {
    const tens = definition === "d00";
    const shape = standardDieShape(definition);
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

  if (!dice.length) return { dice };
  try {
    const { faces, replay } = simulateDice(dice, random);
    return { dice: results(faces), physics: replay };
  } catch {
    // A cocked or unavailable physics preview still has local sample results.
    return { dice: results(dice.map(({ shape }) => Math.floor(random() * shape))) };
  }
}
