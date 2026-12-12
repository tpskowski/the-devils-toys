import { describe, expect, it } from "vitest";
import { fullRecoveryChanges } from "@devils-toys/shared";

const recovery = {
  label: "Recover",
  pools: [
    { current: "hp", maximum: "maxHp" },
    { current: "wp", maximum: "maxWp" }
  ],
  clear: ["tired"]
};

describe("full recovery", () => {
  it("fills both pools and clears only the designated flags in one edit", () => {
    const sheet = { hp: 3, maxHp: 15, wp: 0, maxWp: 10, tired: true, injury: "broken ribs" };
    const changes = fullRecoveryChanges(recovery, sheet);
    expect(changes).toEqual({ hp: 15, wp: 10, tired: false });
    expect(fullRecoveryChanges(recovery, { ...sheet, ...changes })).toEqual({});
    expect(sheet.hp).toBe(3);
  });

  it("requires both maxima before changing anything", () => {
    for (const maxWp of [null, undefined, "", false, -1]) {
      expect(fullRecoveryChanges(recovery, { maxHp: 10, maxWp, tired: true })).toBeUndefined();
    }
  });

  it("renews used rest allowances even when both pools are already full", () => {
    const partial = {
      reportField: "log",
      options: [{ label: "Rest", usedField: "restUsed", rolls: [{ current: "wp", sides: 6 }] }]
    };
    expect(
      fullRecoveryChanges(
        { ...recovery, partial },
        { hp: 8, maxHp: 8, wp: 7, maxWp: 7, restUsed: true, log: "previous roll" }
      )
    ).toEqual({ restUsed: false });
  });
});
