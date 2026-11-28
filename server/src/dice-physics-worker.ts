import { parentPort } from "node:worker_threads";
import { randomInt } from "node:crypto";
import { simulateDice } from "@devils-toys/shared/dice-physics";
import type { FixedDice, PresentedDie } from "@devils-toys/shared";

parentPort!.on("message", ({ dice, fixed }: { dice: PresentedDie[]; fixed?: FixedDice }) => {
  try {
    parentPort!.postMessage({ result: simulateDice(dice, () => randomInt(2 ** 32) / 2 ** 32, fixed) });
  } catch (error) {
    parentPort!.postMessage({ error: (error as Error).message });
  }
});
