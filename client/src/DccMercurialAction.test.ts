import { expect, it } from "vitest";
import { mercurialActions, mercurialNeedsTarget, resolveMercurial, type EffectActions } from "@devils-toys/shared";
const actions: EffectActions = {
  12: [
    {
      label: "Contest",
      target: "Focus",
      steps: [
        { op: "save", label: "Focus", sides: 12, bonus: "target", value: 5, add: "rank" },
        { op: "roll", label: "Duration", sides: 4, count: "rank", when: ["passed", "eq", 0] },
        { op: "text", label: "Resisted", when: ["passed", "eq", 1] }
      ]
    }
  ]
};
it("uses the supplied roll table and skips unchosen branches", () => {
  expect(mercurialActions(12, actions)).toEqual(["Contest"]);
  expect(mercurialNeedsTarget(12, actions)).toBe(true);
  expect(mercurialActions(12, {})).toEqual([]);
  const run = (bonus: number) => {
    const dice: string[] = [];
    const result = resolveMercurial(
      12,
      0,
      "",
      2,
      {},
      {},
      bonus,
      "1d6",
      (formula) => {
        dice.push(formula);
        return 6;
      },
      actions
    );
    return { dice, lines: result.lines };
  };
  expect(run(1).lines).toContain("Resisted");
  expect(run(1).dice).toEqual(["1d12"]);
  expect(run(0).dice).toEqual(["1d12", "2d4"]);
});
