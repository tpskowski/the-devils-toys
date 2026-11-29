import { expect, it, vi } from "vitest";
import { applyCoreProtection, assessCoreDanger } from "@devils-toys/shared";
import {
  coreProtectionStatus,
  planCoreProtection,
  protectionAssessment,
  type ProtectionRoll
} from "./core-protection.js";
import { evaluateMatchingPool } from "./dice.js";

vi.mock("./core-combat.js", () => ({ currentCoreProtectionTurn: () => true }));

function reaction(heroId: number, dice: number[], request?: string): ProtectionRoll {
  return {
    private: false,
    expires: Date.now() + 60_000,
    gritHero: { id: heroId, name: `Hero ${heroId}` },
    result: evaluateMatchingPool(dice),
    attack: {
      heroId,
      encounterId: 1,
      targetId: heroId + 5,
      targetName: "Enemy",
      defense: "basic",
      reactionDifficulty: "double-critical",
      reactionRound: 1
    },
    protectionRequest: request
  };
}

it("requires full qualifying successes, reserves shared budget, and preserves the recipient’s own Damage Control", () => {
  const donor = reaction(1, [1, 1, 1, 1]);
  const recipient = reaction(2, [3, 3], "requested");
  const otherTurn = reaction(3, [2, 5], "previous");
  otherTurn.attack!.reactionRound = 2;
  const hidden = { ...reaction(4, [2, 4], "private"), private: true };
  const rolls = new Map([
    ["1:1", donor],
    ["1:2", recipient],
    ["1:3", otherTurn],
    ["1:4", hidden]
  ]);
  expect(coreProtectionStatus(1, 1, donor, rolls).targets).toEqual([
    { id: "requested", name: "Hero 2", cost: 3, unmet: 2 }
  ]);
  expect(() => planCoreProtection(1, 1, donor, rolls, [{ id: "requested", count: 2 }])).toThrow("too few");
  expect(() => planCoreProtection(1, 1, donor, rolls, [{ id: "previous", count: 1 }])).toThrow("request changed");
  const plan = planCoreProtection(1, 1, donor, rolls, [{ id: "requested", count: 1 }]);
  expect(plan).toMatchObject({ cost: 3, grants: [{ key: "1:2", count: 1 }] });
  recipient.protectionReceived = plan.grants[0].count;
  const adjusted = applyCoreProtection(protectionAssessment(recipient)!, recipient.protectionReceived);
  expect(adjusted).toMatchObject({ met: 1, required: 2, remainingValue: 1 });
  expect(assessCoreDanger(adjusted)).toEqual({ grit: 3, maxDamageControl: 1 });
  expect(coreProtectionStatus(1, 2, recipient, rolls)).toMatchObject({ received: 1, unmet: 1, targets: [] });
  const short = reaction(1, [1, 1, 1, 2, 2, 2, 3, 3]);
  expect(coreProtectionStatus(1, 1, short, rolls).targets).toEqual([]);
});
