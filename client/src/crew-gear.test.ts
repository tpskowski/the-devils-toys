import { describe, expect, it } from "vitest";
import { editGear, gearUses, toggleGearUse } from "./crew-gear";

const taser = "Taser gun (concealable, one-shot)";
const hack = "Auto-Hack device (one use)";
const kit = { gear: ["Outfit", "Earpiece", taser, hack], role: "The Hacker", taserSpent: true };
const item = { index: 4, label: "Smoke bombs (silent)", weapon: false, limit: 3 };

describe("Crew gear", () => {
  it("uses the existing flags and keeps the device tracker exclusive to Hackers", () => {
    expect(gearUses(kit, 2).spent).toEqual([true]);
    expect(toggleGearUse(kit, 2, 0)).toEqual({ taserSpent: false });
    expect(toggleGearUse(kit, 3, 0)).toEqual({ autoHackSpent: true });
    expect(gearUses({ ...kit, role: "The Driver" }, 3).visible).toBe(false);
    expect(gearUses(kit, 0).spent).toEqual([]);
  });

  it("keeps individual uses across trait edits and drops them on replacement", () => {
    const filled = { ...kit, ...editGear(kit, [item]) };
    const used = { ...filled, ...toggleGearUse(filled, 4, 1) };
    const revised = { ...used, ...editGear(used, [{ ...item, label: "Smoke bombs (loud)" }]) };
    expect(gearUses(revised, 4).spent).toEqual([false, true, false]);
    const replaced = { ...revised, ...editGear(revised, [{ ...item, label: "Flare", limit: 1 }]) };
    expect(gearUses(replaced, 4).spent).toEqual([false]);
    expect(gearUses(replaced, 2).spent).toEqual([true]);
  });

  it("tracks a second taser separately when the first one is removed", () => {
    const pair = { ...kit, ...editGear(kit, [{ ...item, label: taser }]) };
    expect(gearUses(pair, 4).spent).toEqual([false]);
    const single = { ...pair, ...editGear(pair, [{ ...item, index: 2, label: "" }]) };
    expect(single.taserSpent).toBe(false);
    expect(toggleGearUse(single, 4, 0)).toEqual({ taserSpent: true });
  });
});
