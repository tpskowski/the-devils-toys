import { describe, expect, it } from "vitest";
import { mercurialActions, resolveMercurial, type MercurialState } from "@devils-toys/shared";

function resolve(score: number, faces: number[], state: MercurialState = {}) {
  const dice: string[] = [];
  const result = resolveMercurial(
    score,
    0,
    "(1) flame; (2) lightning; (3) frost; (4) ash.",
    3,
    {},
    state,
    0,
    "1d6",
    (expr) => {
      dice.push(expr);
      const face = faces.shift();
      if (face === undefined) throw Error("Unexpected roll " + expr);
      return face;
    }
  );
  expect(faces).toEqual([]);
  return { dice, result };
}

describe("mercurial effect rolls", () => {
  it("rolls only the weather duration selected by the weather die", () => {
    expect(resolve(90, [6, 13]).dice).toEqual(["1d7", "1d20"]);
  });
  it("keeps Energy Burst's learned type and rolls fresh damage", () => {
    const first = resolve(84, [3, 2]);
    expect(first.result.next.burst).toBe(3);
    expect(resolve(84, [4], first.result.next).dice).toEqual(["1d4"]);
    expect(resolve(84, [3, 1], { burst: 6 }).dice).toEqual(["1d4", "1d4"]);
  });
  it("scales healing by spell level and gates visitors behind their chance roll", () => {
    expect(resolve(91, [11]).dice).toEqual(["3d6"]);
    expect(resolve(17, [99]).dice).toEqual(["1d100"]);
    expect(resolve(17, [2, 3]).dice).toEqual(["1d100", "1d7"]);
  });
  it("keeps static effects and learning-table instructions out of casting rolls", () => {
    for (const score of [41, 50, 60, 96, 98, 99, 100]) expect(mercurialActions(score)).toEqual([]);
  });
});
