import { describe, expect, it } from "vitest";
import { slotWeapon, type CreationStepRecord } from "@devils-toys/shared";
import { placeCrewKit } from "./crew-kit.js";

const common = ["Outfit", "Earpiece", "Taser gun (concealable, one-shot)"];
const knife = "Laser pocketknife";
const grant = (items: string[]): CreationStepRecord => ({
  applied: { stow: [{ key: "gear", items }] },
  chosen: knife,
  candidates: [{ text: "Pocketknife (optional laser)", itemId: "boy-problems/pocketknife", label: knife }]
});

describe("Boy Problems draft kit", () => {
  it("keeps a manual item in slot six with its uses while a legacy kit is retaken", () => {
    const original = {
      role: "The Grifter",
      gear: [...common, null, null, "Keycard"],
      crewGearUses5: { label: "Keycard", limit: 2, spent: [true, false] }
    };
    const placement = placeCrewKit(original, grant(common), grant([...common, knife]), 6)!;
    const updated = { ...original, ...placement.sheet };
    expect(updated.gear).toEqual([...common, knife, null, "Keycard"]);
    expect(updated.crewGearUses5).toEqual(original.crewGearUses5);
    expect(slotWeapon(updated, "gear", 3)).toEqual({ weapon: true });
  });

  it("distinguishes a matching player-owned knife from the granted one across retries", () => {
    const detail = { weapon: true, damage: "1d6", notes: "Engraved" };
    const original = { role: "The Grifter", gear: [...common, knife], gearWeapons: [null, null, null, detail] };
    const full = grant([...common, knife]);
    const placement = placeCrewKit(original, grant(common), full, 6)!;
    expect(placement.slots).toEqual([0, 1, 2, 4]);
    const repeated = placeCrewKit(
      { ...original, ...placement.sheet },
      { ...full, gearSlots: placement.slots },
      full,
      6
    )!;
    const updated = { ...original, ...placement.sheet, ...repeated.sheet };
    expect(updated.gear).toEqual([...common, knife, knife]);
    expect(slotWeapon(updated, "gear", 3)).toEqual(detail);
    expect(slotWeapon(updated, "gear", 4)).toEqual({ weapon: true });
  });

  it("does not take a manual replacement or move it when the role changes", () => {
    const original = { gear: [...common, "Watch", "Sunglasses"] };
    const old = { ...grant([...common, "Sunglasses"]), gearSlots: [0, 1, 2, 3] };
    const placed = placeCrewKit(original, old, grant([...common, "Multitool"]), 6)!;
    expect(placed.sheet.gear).toEqual([...common, "Watch", "Sunglasses", "Multitool"]);
  });

  it("declines an overflowing kit without mutating the original sheet", () => {
    const gear = [...common, "Keycard", "Rope", "Radio"];
    expect(placeCrewKit({ gear }, grant(common), grant([...common, knife]), 6)).toBeUndefined();
    expect(gear).toEqual([...common, "Keycard", "Rope", "Radio"]);
  });
});
