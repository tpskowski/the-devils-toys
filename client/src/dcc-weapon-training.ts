import { dccTrainingWeaponName } from "@devils-toys/shared";

// DCC core class weapon proficiencies. Cleric training follows the chosen deity.
const classWeapons: Record<string, string> = {
  thief: "Blackjack, blowgun, crossbow, dagger, dart, garrote, longsword, short sword, sling, staff",
  warrior:
    "Battleaxe, club, crossbow, dagger, dart, flail, handaxe, javelin, lance, longbow, longsword, mace, polearm, shortbow, short sword, sling, spear, staff, two-handed sword, warhammer",
  wizard: "Dagger, longbow, longsword, shortbow, short sword, staff",
  dwarf:
    "Battleaxe, club, dagger, handaxe, longsword, mace, short sword, spear, two-handed sword, warhammer, crossbow, javelin, shortbow, sling",
  elf: "Dagger, javelin, lance, longbow, longsword, shortbow, short sword, staff, spear, two-handed sword",
  halfling: "Club, crossbow, dagger, handaxe, javelin, shortbow, short sword, sling, staff"
};
export function trainedWeapons(sheet: Record<string, unknown>, declared?: string[]) {
  const weapons = [
    sheet.trainedWeapon,
    sheet.weaponTraining,
    declared?.join(", ") ?? classWeapons[String(sheet.class)]
  ];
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
