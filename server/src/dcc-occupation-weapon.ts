import { dccTrainingWeaponName } from "@devils-toys/shared";

export function occupationWeaponLabel(name: string, damageTable: Record<string, string> = {}) {
  const original = dccTrainingWeaponName(name);
  const alias = /^.+ \(as ([^()]+)\)$/i.exec(original);
  const damage = damageTable[(alias?.[1] ?? original).toLowerCase()];
  if (!damage || typeof damage !== "string") return name;
  // Only upgrade an old ordinary damage suffix. Preserve custom damage.
  if (original !== name && !name.endsWith(damage.split("/")[0] + ")")) return name;
  return alias ? original.slice(0, -1) + ", " + damage + ")" : original + " (" + damage + ")";
}

export function updateOccupationWeapon(sheet: Record<string, unknown>, damage?: Record<string, string>) {
  if (typeof sheet.trainedWeapon !== "string") return;
  const original = dccTrainingWeaponName(sheet.trainedWeapon);
  const label = occupationWeaponLabel(original, damage);
  sheet.trainedWeapon = original;
  if (original === label) return;
  if (typeof sheet.weapons === "string") {
    sheet.weapons = sheet.weapons.replace(
      /^([^\r\n]+?)( × \d+)?(?=\r?$)/gm,
      (line, name: string, quantity: string | undefined) =>
        occupationWeaponLabel(name, damage).toLowerCase() === label.toLowerCase() ? label + (quantity ?? "") : line
    );
  }
}
