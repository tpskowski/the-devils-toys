import { rollDice, type DiceResult } from "./dice.js";
import { withRoomDice } from "./dice-3d.js";

export async function throwMercurialDice(room: number, account: number, pending: Map<string, number>) {
  const values = new Map<string, number>();
  const rolls: DiceResult[] = [];
  for (const sides of new Set(pending.values())) {
    const keys = [...pending].filter(([, size]) => size === sides).map(([key]) => key);
    for (let start = 0; start < keys.length; start += 20) {
      const batch = keys.slice(start, start + 20);
      const roll = await withRoomDice(room, account, () => rollDice(batch.length + "d" + sides));
      roll.separateValues = roll.rolls;
      rolls.push(roll);
      batch.forEach((key, i) => values.set(key, roll.rolls[i]));
    }
  }
  return { values, rolls };
}
