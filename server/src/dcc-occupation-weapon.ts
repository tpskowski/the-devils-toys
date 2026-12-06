import { dccTrainingWeaponName } from "@devils-toys/shared";

// Table 3-1, ordinary damage for the weapons on the occupation table.
// The butcher's one-handed cleaver uses handaxe damage.
const occupationDamage = new Map<string, string>([
  ["axe", "1d6"],
  ["club", "1d4"],
  ["dagger", "1d4/1d10"],
  ["dart", "1d4"],
  ["handaxe", "1d6"],
  ["longsword", "1d8"],
  ["mace", "1d6"],
  ["shortbow", "1d6"],
  ["short sword", "1d6"],
  ["sling", "1d4"],
  ["spear", "1d8"],
  ["staff", "1d4"]
]);

export function occupationWeaponLabel(name: string) {
  // Earlier packages printed only ordinary dagger damage on occupation weapons.
  name = name.replace(/^dagger \(1d4\)$/i, "Dagger").replace(/\(as dagger, 1d4\)$/i, "(as dagger)");
  const alias = /^.+ \(as ([a-z ]+)\)$/i.exec(name);
  const damage = occupationDamage.get((alias?.[1] ?? name).toLowerCase());
  if (!damage) return name;
  return alias ? name.slice(0, -1) + ", " + damage + ")" : name + " (" + damage + ")";
}

export function updateOccupationWeapon(sheet: Record<string, unknown>) {
  if (typeof sheet.trainedWeapon !== "string") return;
  const original = dccTrainingWeaponName(sheet.trainedWeapon);
  const label = occupationWeaponLabel(original);
  sheet.trainedWeapon = original;
  if (original === label) return;
  if (typeof sheet.weapons === "string") {
    sheet.weapons = sheet.weapons.replace(
      /^([^\r\n]+?)( × \d+)?(?=\r?$)/gm,
      (line, name: string, quantity: string | undefined) =>
        occupationWeaponLabel(name).toLowerCase() === label.toLowerCase() ? label + (quantity ?? "") : line
    );
  }
}
