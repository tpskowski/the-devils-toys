import { setSlotWeapon, slotWeapon, weaponOverrideKey, type CreationStepRecord } from "@devils-toys/shared";

function granted(record?: CreationStepRecord) {
  return record?.skipped ? [] : (record?.applied?.stow?.find((entry) => entry.key === "gear")?.items ?? []);
}

/** Reconcile the kit in place. Weapons and use counters are keyed by slot, not item name. */
export function placeCrewKit(
  original: Record<string, unknown>,
  previous: CreationStepRecord | undefined,
  kit: CreationStepRecord,
  capacity: number
) {
  const gear: unknown[] = Array.isArray(original.gear) ? [...original.gear] : [];
  const sheet: Record<string, unknown> = { gear };
  const oldItems = granted(previous);
  const items = granted(kit);
  const slots: number[] = [];
  const weapons = weaponOverrideKey("gear");

  // Older drafts appended their kit as one block. Prefer that block over a manual duplicate.
  let start = 0;
  if (!previous?.gearSlots && oldItems.length) {
    for (let index = gear.length - oldItems.length; index > 0; index--) {
      if (oldItems.every((item, offset) => gear[index + offset] === item)) {
        start = index;
        break;
      }
    }
  }
  oldItems.forEach((item, i) => {
    const index = previous?.gearSlots?.[i] ?? start + i;
    if (gear[index] !== item) return; // A hand-edited replacement belongs to the player.
    if (items[i] === item && index < capacity) {
      slots[i] = index;
      return;
    }
    gear[index] = "";
    sheet[weapons] = setSlotWeapon({ ...original, ...sheet }, "gear", index, undefined);
    sheet["crewGearUses" + index] = undefined;
  });

  for (let i = 0; i < items.length; i++) {
    if (slots[i] !== undefined) continue;
    let index = 0;
    while (index < capacity && String(gear[index] ?? "").trim()) index++;
    if (index === capacity) return undefined;
    gear[index] = items[i];
    slots[i] = index;
    sheet["crewGearUses" + index] = undefined;
    if (slotWeapon(original, "gear", index))
      sheet[weapons] = setSlotWeapon({ ...original, ...sheet }, "gear", index, undefined);
  }

  // The chosen variant no longer has the catalogue's generic "optional laser" label.
  if (original.role === "The Grifter" && kit.candidates?.[0]?.itemId === "boy-problems/pocketknife" && kit.chosen) {
    const index = slots[items.lastIndexOf(kit.chosen)];
    if (index !== undefined) {
      const current = { ...original, ...sheet };
      sheet[weapons] = setSlotWeapon(current, "gear", index, { ...slotWeapon(current, "gear", index), weapon: true });
    }
  }
  while (gear.length && !gear[gear.length - 1]) gear.pop();
  return { sheet, slots };
}
