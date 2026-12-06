import { expect, it } from "vitest";
import { dccWallet, splitDccTreasure } from "@devils-toys/shared";

it("preserves punctuation in treasure notes when extracting coin counts", () => {
  const result = splitDccTreasure("25 gp + Sword +1, engraved, 4sp", ["gp", "sp"]);
  expect(dccWallet("25 gp + Sword +1, engraved, 4sp", { coinValues: { gp: 100, sp: 10 } })).toEqual({
    copper: 2540,
    other: "Sword +1, engraved"
  });
  expect(result.other).toBe("Sword +1, engraved");
  expect(Object.fromEntries(result.counts)).toEqual({ gp: 25, sp: 4 });
});
