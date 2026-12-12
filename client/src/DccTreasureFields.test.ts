import { expect, it } from "vitest";
import { dccCopper, dccWallet, splitDccTreasure } from "@devils-toys/shared";
import { displayDccTreasure } from "./DccTreasureFields";

it("keeps thousands intact alongside comma-separated coins and free text", () => {
  const rules = { coinValues: { gp: 100, sp: 10 } };
  const units = Object.keys(rules.coinValues);
  expect(dccWallet("1,250 gp + ruby", rules)).toEqual({ copper: 125000, other: "ruby" });
  const treasure = "1,000,000 GP,250 sp + ruby, engraved";
  expect(displayDccTreasure(treasure, units)).toBe("1,000,000gp, 250sp + ruby, engraved");
  expect(dccWallet(treasure, rules)).toEqual({ copper: 100002500, other: "ruby, engraved" });
  expect(dccCopper("1,250 gp,2sp", rules)).toBe(125020);
  expect(dccWallet("1,25 gp", rules)).toEqual({ copper: 0, other: "1,25 gp" });
});

it("formats only declared coins and leaves treasure notes alone", () => {
  const treasure = "4 Crowns + 8 bits + 2 gp + Sword +1, engraved";
  expect(displayDccTreasure(treasure, ["crowns", "bits"])).toBe("4crowns, 8bits + 2 gp + Sword +1, engraved");
  expect(displayDccTreasure(treasure)).toBe(treasure);
});

it("preserves punctuation in treasure notes when extracting coin counts", () => {
  const result = splitDccTreasure("25 gp + Sword +1, engraved, 4sp", ["gp", "sp"]);
  expect(dccWallet("25 gp + Sword +1, engraved, 4sp", { coinValues: { gp: 100, sp: 10 } })).toEqual({
    copper: 2540,
    other: "Sword +1, engraved"
  });
  expect(result.other).toBe("Sword +1, engraved");
  expect(Object.fromEntries(result.counts)).toEqual({ gp: 25, sp: 4 });
});
