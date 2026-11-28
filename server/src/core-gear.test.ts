import { expect, it } from "vitest";
import {
  CORE_GEAR_PURCHASE_PRICES,
  coreMayUseFullAuto,
  coreShootingTraits,
  coreShotRange,
  coreWeaponAmmo,
  slotWeapon
} from "@devils-toys/shared";
import { coreCarriedGear, removeCoreGear, spendCoreWeaponAmmo } from "./core-gear.js";

it("sacrifices the exact carried slot and clears its associated gear records", () => {
  const definition = {
    sections: [],
    lists: [
      { key: "inventory", label: "Gear", slots: ["1", "2", "3"] },
      { key: "storage", label: "Storage", slots: ["1", "2"] }
    ]
  };
  const sheet = {
    inventory: ["Pistol", "", "Pistol", "Old extra slot"],
    inventoryWeapons: [{ weapon: true }, null, { weapon: true, traits: ["Jam"] }],
    storage: ["Pistol", "Map"],
    weaponSlot: 0,
    weaponOffhandSlot: 2,
    dualWield: true,
    [CORE_GEAR_PURCHASE_PRICES]: {
      inventory: {
        0: { label: "Pistol", valueThirds: 3 },
        2: { label: "Pistol", valueThirds: 1 }
      }
    }
  };
  expect(coreCarriedGear(definition, sheet)).toEqual([
    { index: 0, label: "Pistol" },
    { index: 2, label: "Pistol" }
  ]);
  removeCoreGear(sheet, "inventory", 2);
  expect(sheet.inventory).toEqual(["Pistol", "", "", "Old extra slot"]);
  expect(sheet.inventoryWeapons).toEqual([{ weapon: true }]);
  expect(sheet).toMatchObject({ weaponSlot: 0, dualWield: false, storage: ["Pistol", "Map"] });
  expect(sheet).not.toHaveProperty("weaponOffhandSlot");
  expect(sheet[CORE_GEAR_PURCHASE_PRICES].inventory).toEqual({ 0: { label: "Pistol", valueThirds: 3 } });
});

it("unloads a magazine without touching spare mags or the weapon traits", () => {
  const sheet = { inventory: ["Two-bit pistol"], inventoryWeapons: [{ weapon: true, traits: ["Jam"] }] };
  expect(coreWeaponAmmo(slotWeapon(sheet, "inventory", 0), false)).toEqual({ loaded: true, reserve: 0 });
  spendCoreWeaponAmmo(sheet, { index: 0, label: "Two-bit pistol", ammo: { loaded: true, reserve: 2 } });
  expect(slotWeapon(sheet, "inventory", 0)).toEqual({
    weapon: true,
    traits: ["Jam"],
    coreAmmo: { loaded: false, reserve: 2 }
  });
});

it("offers Full Auto only at usable ranges for magazine-fed weapons", () => {
  expect(
    coreShootingTraits("Machine pistol (Close +1 / Medium 0 / Long X)", { weapon: true, traits: ["Short Range"] })
      ?.fullAutoRanges
  ).toEqual(["melee", "close"]);
  expect(
    coreShootingTraits("Precision rifle (Melee X / Close -1 / Medium 0 / Long +2)", { weapon: true })?.fullAutoRanges
  ).toEqual(["close", "medium", "long"]);
  expect(coreShootingTraits("Grenade", { weapon: true, traits: ["Jam", "Single Shot"] })?.fullAutoRanges).toEqual([]);
  expect(coreShootingTraits("Heavy mace", { weapon: true })).toBeUndefined();
});

it("reads weapon range modifiers, unavailable ranges, Gamble and Precision Shot from Core gear", () => {
  const rifle = coreShootingTraits("Precision rifle (Melee X / Close −1 / Medium 0 / Long +2)", {
    weapon: true,
    traits: ["Precision Shot"]
  })!;
  expect(coreShotRange(rifle, "melee")).toBe(false);
  expect(coreShotRange(rifle, "close")).toEqual({ modifier: -1, gamble: false });
  expect(coreShotRange(rifle, "long")).toEqual({ modifier: 2, gamble: false });
  expect(coreShotRange(rifle, "out-of-range")).toEqual({ modifier: 0, gamble: false });
  expect(coreShotRange(rifle, undefined, "two-handed")).toEqual({ modifier: 1, gamble: false });
  const grenade = coreShootingTraits("Grenade (Melee +1G / Close +1G / Medium +2 / Long +2)", {
    weapon: true,
    traits: ["Explosive", "Jam", "Single Shot"]
  })!;
  expect(coreShotRange(grenade, "close")).toEqual({ modifier: 1, gamble: true });
  expect(coreShotRange(grenade, "medium")).toEqual({ modifier: 2, gamble: false });
  expect(coreShotRange(grenade, undefined, "one-handed")).toEqual({ modifier: 0, gamble: false });
  const machinePistol = coreShootingTraits("Machine pistol (Close +1 / Medium 0 / Long X)", {
    weapon: true,
    traits: ["Short Range"]
  })!;
  expect(coreMayUseFullAuto(machinePistol, "medium", "one-handed")).toBe(false);
});

it("exhausts a grenade without removing a single-shot launcher", () => {
  const sheet = { inventory: ["Grenade (Jam)", "Grenade launcher (Jam)"] };
  spendCoreWeaponAmmo(sheet, { index: 0, label: sheet.inventory[0], ammo: { shots: 1 } });
  spendCoreWeaponAmmo(sheet, { index: 1, label: sheet.inventory[1], ammo: { shots: 1 } });
  expect(sheet.inventory).toEqual(["", "Grenade launcher (Jam)"]);
  expect(slotWeapon(sheet, "inventory", 1)?.coreAmmo).toEqual({ shots: 0 });
});
