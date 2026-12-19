import { dccTrainingWeaponName } from "@devils-toys/shared";

export function trainedWeapons(sheet: Record<string, unknown>, declared?: string[]) {
  const weapons = [sheet.trainedWeapon, sheet.weaponTraining, declared?.join(", ")];
  const seen = new Set<string>();
  return weapons
    .flatMap((value) => (typeof value === "string" ? value.split(/\n|,(?![^()]*\))/) : []))
    .map(dccTrainingWeaponName)
    .filter((name) => {
      const key = name.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(", ");
}
