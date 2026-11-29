import {
  CORE_GEAR_PURCHASE_PRICES,
  coreShootingTraits,
  coreWeaponAmmo,
  DUAL_WIELD_KEY,
  mergeWeaponDetail,
  OFFHAND_SLOT_KEY,
  setSlotWeapon,
  slotIsWeapon,
  slotWeapon,
  WEAPON_SLOT_KEY,
  weaponOverrideKey,
  type CharacterSheetDefinition,
  type CoreGearList,
  type CoreRollGear,
  type CoreRollWeapon,
  type SlotWeaponDetail
} from "@devils-toys/shared";
import { characterItemsFor } from "./character-items.js";

type PurchasePrice = { label: string; valueThirds: number };
type PurchasePrices = Partial<Record<CoreGearList, Record<number, PurchasePrice>>>;

export function coreGearPrices(sheet: Readonly<Record<string, unknown>>) {
  const stored = sheet[CORE_GEAR_PURCHASE_PRICES];
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const source = stored as PurchasePrices;
  const prices: PurchasePrices = {};
  for (const list of ["inventory", "storage"] as const) {
    const records = source[list];
    if (records && typeof records === "object" && !Array.isArray(records)) prices[list] = { ...records };
  }
  return prices;
}

export function coreGearSlots(sheet: Readonly<Record<string, unknown>>, list: CoreGearList): unknown[] {
  const stored = sheet[list];
  return Array.isArray(stored) ? [...stored] : [];
}

export function coreCarriedGear(
  definition: CharacterSheetDefinition,
  sheet: Readonly<Record<string, unknown>>
): CoreRollGear[] {
  const size = definition.lists.find(({ key }) => key === "inventory")?.slots.length ?? 0;
  return coreGearSlots(sheet, "inventory")
    .slice(0, size)
    .flatMap((label, index) => (typeof label === "string" && label.trim() ? [{ index, label }] : []));
}

export function coreCarriedWeapons(
  roomId: number,
  definition: CharacterSheetDefinition,
  sheet: Record<string, unknown>
): CoreRollWeapon[] {
  const gear = coreCarriedGear(definition, sheet);
  if (!gear.length) return [];
  const list = definition.lists.find(({ key }) => key === "inventory");
  const catalogue = characterItemsFor("outgunned", roomId).inventory ?? [];
  return gear.flatMap((slot) => {
    const detail = slotWeapon(sheet, "inventory", slot.index);
    const item =
      catalogue.find(({ label }) => label === slot.label) ??
      catalogue.find(({ name }) => name.toLowerCase() === slot.label.trim().toLowerCase());
    const weapon = item ? mergeWeaponDetail(item, detail) : slotIsWeapon(slot.label, detail, list);
    const shooting = coreShootingTraits(slot.label, weapon, item);
    if (!shooting) return [];
    const { startingShots, ...traits } = shooting;
    return [
      {
        ...slot,
        ...traits,
        bulky: traits.bulky || Boolean(item?.bulky),
        ammo: coreWeaponAmmo(detail, traits.singleShot, startingShots)
      }
    ];
  });
}

export function spendCoreWeaponAmmo(
  sheet: Record<string, unknown>,
  weapon: Pick<CoreRollWeapon, "index" | "label" | "ammo">
) {
  if ("shots" in weapon.ammo && weapon.ammo.shots === 1 && /^Grenade(?:\s*\(|$)/i.test(weapon.label)) {
    removeCoreGear(sheet, "inventory", weapon.index);
    return;
  }
  const coreAmmo = "shots" in weapon.ammo ? { shots: weapon.ammo.shots - 1 } : { ...weapon.ammo, loaded: false };
  const detail = slotWeapon(sheet, "inventory", weapon.index);
  sheet[weaponOverrideKey("inventory")] = setSlotWeapon(sheet, "inventory", weapon.index, { ...detail, coreAmmo });
}

export function stowCoreGear(
  definition: CharacterSheetDefinition,
  sheet: Record<string, unknown>,
  list: CoreGearList,
  items: { label: string; valueThirds?: number; weapon?: SlotWeaponDetail }[]
) {
  if (!items.length) return;
  const layout = definition.lists.find(({ key }) => key === list);
  if (!layout) throw new Error("The selected gear list is unavailable.");
  const slots = coreGearSlots(sheet, list);
  const free = layout.slots.flatMap((_, index) => {
    const label = slots[index];
    return label == null || (typeof label === "string" && !label.trim()) ? [index] : [];
  });
  if (free.length < items.length) throw new Error(`There is insufficient room in ${layout.label}.`);
  const prices = coreGearPrices(sheet);
  const paid = prices[list] ?? {};
  const weapons = weaponOverrideKey(list);
  for (const [position, item] of items.entries()) {
    const index = free[position];
    while (slots.length <= index) slots.push("");
    slots[index] = item.label;
    if (item.valueThirds !== undefined) paid[index] = { label: item.label, valueThirds: item.valueThirds };
    else delete paid[index];
    if (item.weapon || Object.hasOwn(sheet, weapons)) sheet[weapons] = setSlotWeapon(sheet, list, index, item.weapon);
  }
  sheet[list] = slots;
  if (Object.keys(paid).length || Object.hasOwn(sheet, CORE_GEAR_PURCHASE_PRICES))
    sheet[CORE_GEAR_PURCHASE_PRICES] = { ...prices, [list]: paid };
}

export function removeCoreGear(sheet: Record<string, unknown>, list: CoreGearList, index: number) {
  const slots = coreGearSlots(sheet, list);
  slots[index] = "";
  sheet[list] = slots;
  const weapons = weaponOverrideKey(list);
  if (Object.hasOwn(sheet, weapons)) sheet[weapons] = setSlotWeapon(sheet, list, index, undefined);
  if (list === "inventory") {
    for (const key of [WEAPON_SLOT_KEY, OFFHAND_SLOT_KEY]) {
      if (sheet[key] != null && Number(sheet[key]) === index) {
        delete sheet[key];
        if (sheet[DUAL_WIELD_KEY] === true) sheet[DUAL_WIELD_KEY] = false;
      }
    }
  }
  const prices = coreGearPrices(sheet);
  const paid = prices[list];
  if (paid && Object.hasOwn(paid, index)) {
    delete paid[index];
    sheet[CORE_GEAR_PURCHASE_PRICES] = prices;
  }
}
