import { simulateDice } from "@devils-toys/shared/dice-physics";
globalThis.simulate = ({ dice, fixed, seed }) => {
  // Seeded only by the local replay test command. Live throws use the OS.
  const draw =
    seed == null
      ? () => native("random", 2 ** 32) / 2 ** 32
      : () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  return JSON.stringify(simulateDice(dice, draw, fixed ?? undefined));
};
