import { characterFieldApplies, setSlotWeapon, splitItemLabel, weaponOverrideKey } from "@devils-toys/shared";

type Sheet = Record<string, unknown>;
export const maxGearUses = 99;

export function printedFlag(label: string) {
  const name = splitItemLabel(label).name.toLowerCase();
  if (name === "taser gun" || name === "taser") return "taserSpent";
  if (name === "auto-hack device") return "autoHackSpent";
}

export function gearLimit(label: string) {
  if (printedFlag(label) || /\b(one[- ]shot|one use|single[- ]use)\b/i.test(label)) return 1;
  return Number(splitItemLabel(label).spec.match(/\b(\d{1,2}) uses?\b/i)?.[1] ?? 0);
}

function gearLabels(sheet: Sheet) {
  return Array.isArray(sheet.gear) ? sheet.gear.map((value) => String(value ?? "")) : [];
}

export function gearUses(sheet: Sheet, index: number) {
  const labels = gearLabels(sheet);
  const label = labels[index] ?? "";
  const key = "crewGearUses" + index;
  const saved = sheet[key] as { label?: string; limit?: number; spent?: unknown } | undefined;
  const record = saved?.label === label ? saved : undefined;
  const flag = printedFlag(label);
  // Only the first copy owns the original character-wide warning.
  const primary = flag && labels.findIndex((item) => printedFlag(item) === flag) === index ? flag : undefined;
  const limit = record?.limit;
  const count = flag
    ? 1
    : typeof limit === "number" && Number.isInteger(limit) && limit >= 0 && limit <= maxGearUses
      ? limit
      : gearLimit(label);
  const spent = Array.from({ length: count }, (_, i) =>
    primary ? sheet[primary] === true : Array.isArray(record?.spent) && record.spent[i] === true
  );
  return { key, label, flag, primary, spent, visible: !flag || characterFieldApplies("boy-problems", flag, sheet) };
}

export function toggleGearUse(sheet: Sheet, index: number, use: number) {
  const { key, label, primary, spent } = gearUses(sheet, index);
  spent[use] = !spent[use];
  return primary ? { [primary]: spent[0] } : { [key]: { label, limit: spent.length, spent } };
}

export interface GearEdit {
  index: number;
  label: string;
  limit: number;
  weapon: boolean;
  damage?: string;
  range?: string;
  notes?: string;
}

export function editGear(sheet: Sheet, edits: GearEdit[]) {
  const gear = gearLabels(sheet);
  const changes: Sheet = { gear };
  const weaponsKey = weaponOverrideKey("gear");
  for (const { index, label, weapon, damage, range, notes } of edits) {
    const traits = splitItemLabel(label)
      .spec.split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const records = setSlotWeapon(
      { ...sheet, ...changes },
      "gear",
      index,
      label
        ? weapon
          ? { damage, range, notes, weapon, traits, traitsCleared: !traits.length }
          : { weapon }
        : undefined
    );
    changes[weaponsKey] = records.length ? records : undefined;
    gear[index] = label;
  }
  // Resolve ownership again if a duplicate taser or device became the first copy.
  for (const flag of ["taserSpent", "autoHackSpent"]) {
    if (gearLabels(sheet).some((label) => printedFlag(label) === flag)) changes[flag] = false;
  }
  gear.forEach((label, index) => {
    const old = gearUses(sheet, index);
    const next = gearUses({ gear }, index);
    const edit = edits.find((item) => item.index === index);
    if (!edit && next.primary === old.primary) {
      if (old.primary) changes[old.primary] = old.spent[0];
      return;
    }
    const same = splitItemLabel(old.label).name === splitItemLabel(label).name;
    const limit = next.flag ? 1 : (edit?.limit ?? old.spent.length);
    const spent = same ? old.spent.slice(0, limit) : [];
    if (next.primary) changes[next.primary] = spent[0] ?? false;
    changes[old.key] = label && !next.primary ? { label, limit, spent } : undefined;
  });
  return changes;
}
