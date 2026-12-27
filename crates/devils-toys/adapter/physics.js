import { simulateDice } from "@devils-toys/shared/dice-physics";
globalThis.simulate = (data) =>
  JSON.stringify(simulateDice(data.dice, () => native("random", 2 ** 32) / 2 ** 32, data.fixed));
