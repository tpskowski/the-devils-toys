import type { CharacterItem } from "./index.js";
import { dccAbilityModifier } from "./dcc-abilities.js";
import { dccInteger, dccTrainingWeaponName } from "./dcc-advancement.js";

export interface DccCombatRules {
  dice: number[];
  baseDie: number;
  fumbleFace: number;
  twoHandedWeapons?: string[];
  pairedAttacks?: Record<string, DccPairedAttack>;
  reuseDeedClasses?: string[];
  untrainedFromLevel: number;
  weaponFamilies: Record<string, string[]>;
  backstabWeapons: Record<string, string>;
  backstabClasses: string[];
  backstabCritical: boolean;
  missileWeapons: string[];
  closeStrengthWeapons: string[];
  ammunition: string[];
  classWeapons: Record<string, string[]>;
  augurEffects: Record<string, "startingWeapon" | "critical" | "fumble">;
  fumbleTable: string;
  tables: Record<string, { min?: number; max?: number; text: string; miss?: boolean }[]>;
}

export interface DccPairedAttack {
  agilityCutoff: number;
  criticalFace: number;
  primarySteps: number;
  highAgilityPrimarySteps: number;
  offhandSteps: number;
}

export function offhandWeapons(inventory: string[], primary: string, rules: DccCombatRules) {
  const oneHanded = (line: string) => !rules.twoHandedWeapons?.includes(weaponType(line));
  if (!oneHanded(primary)) return [];
  const options = inventory.filter((line) => {
    const name = line
      .toLowerCase()
      .replace(/^\d+\s+/, "")
      .split(/[,(×]/)[0]
      .trim();
    return !!name && name !== "—" && !rules.ammunition.includes(name) && oneHanded(line);
  });
  const first = options.indexOf(primary);
  if (first < 0) return [];
  if (Number(/[×x]\s*(\d+)$/i.exec(primary)?.[1] ?? 1) < 2) options.splice(first, 1);
  return [...new Set(options)];
}

export function shiftAttackDie(dice: number[], sides: number, steps: number) {
  return dice[Math.max(0, Math.min(dice.length - 1, dice.indexOf(sides) + steps))];
}

// A double fumble produces one table roll for the pair. Each hand otherwise resolves independently.
export function pairedOutcome(
  face: number,
  otherFace: number,
  primary: boolean,
  sides: number,
  total: number,
  ac: number | undefined,
  agility: number,
  rule: DccPairedAttack,
  combat: DccCombatRules
): ReturnType<typeof attackOutcome> {
  if (face === combat.fumbleFace) return primary && otherFace === combat.fumbleFace ? "Fumble" : "Miss";
  if (agility < rule.agilityCutoff && face === rule.criticalFace) return "Critical hit";
  if (agility >= rule.agilityCutoff && primary) return attackOutcome(face, sides, total, ac, undefined, combat);
  return ac === undefined ? "" : total >= ac ? "Hit" : "Miss";
}

export type DccAttackAction = "damage" | "backstab" | "critical" | "fumble";
export interface DccAttackRecord {
  deed?: { character: number; total: number; reused?: boolean };
  targetAc?: number | null;
  outcome?: ReturnType<typeof attackOutcome>;
  damageFor?: number;
  followUp?: { attackId: number; action: DccAttackAction | "miss" };
  label: string;
  actions: Partial<Record<DccAttackAction, { expression: string; modifier: number; table?: string }>>;
}
export function canMarkDccMiss(attack: DccAttackRecord | undefined, detail: string | null | undefined, body: string) {
  if (!attack?.actions.damage || attack.followUp) return false;
  // Before structured outcomes, resolved attacks ended with their outcome in chat.
  const undecided =
    attack.outcome === undefined
      ? !/ · (?:Critical hit|Hit|Fumble|Miss)$/.test(body)
      : attack.outcome === "" || attack.outcome === "Critical threat";
  if (!undecided) return false;
  // Older attack messages recorded the optional AC only in their roll detail.
  if (attack.targetAc === undefined) return !!detail && !detail.split(" · ").some((part) => /^AC -?\d+$/.test(part));
  return attack.targetAc === null;
}

export function dccWeaponLabel(line: string, alternatives?: Record<string, string>) {
  const alternate = alternatives?.[weaponType(line)];
  return line.replace(/(\d+(?:d\d+)?)\/(\d+d\d+)/i, alternate ? "$1, backstab " + alternate : "$1");
}

export function weaponType(line: string) {
  const bare = dccTrainingWeaponName(line.replace(/\s*[×x]\s*\d+$/i, "")).trim();
  return (/\(as ([^)]+)\)/i.exec(bare)?.[1] ?? bare.split(" (")[0]).toLowerCase();
}
export function combatAugur(
  sheet: Record<string, unknown>,
  weapon: string,
  modifiers: readonly number[],
  rules: DccCombatRules
) {
  const normalize = (name: string) => name.trim().toLowerCase().replace(/’/g, "'");
  const sign = normalize(String(sheet.luckyRoll ?? "").split(":")[0]);
  const effect = Object.entries(rules.augurEffects).find(([name]) => normalize(name) === sign)?.[1];
  const birth = dccInteger(sheet.birthAugurModifier) ?? dccAbilityModifier(sheet.startingLuck, modifiers) ?? 0;
  const startingWeapon = dccTrainingWeaponName(String(sheet.trainedWeapon ?? "")).toLowerCase();
  const equipped = dccTrainingWeaponName(weapon.replace(/\s*[\u00d7x]\s*\d+$/i, "")).toLowerCase();
  return {
    weapon: effect === "startingWeapon" && startingWeapon && equipped === startingWeapon ? birth : 0,
    critical: effect === "critical" ? birth : 0,
    fumble: effect === "fumble" ? -birth : 0
  };
}
export function weaponProfile(
  line: string,
  sheet: Record<string, unknown>,
  items: CharacterItem[],
  training: string,
  rules: DccCombatRules
) {
  const type = weaponType(line);
  const stock = items.find((item) => item.weapon && item.name.toLowerCase() === type);
  const backstab = rules.backstabWeapons[type];
  const damage = line.match(/\b(\d+(?=\/\d*d)|\d*d\d+(?:[+-]\d+)?)/i)?.[1] || stock?.damage?.split("/")[0];
  const trained =
    Number(sheet.level || 0) < rules.untrainedFromLevel ||
    training.split(/,(?![^()]*\))/).some((name) => {
      const proficiency = name.trim().toLowerCase();
      const family = rules.weaponFamilies[proficiency];
      return family ? Array.isArray(family) && family.includes(type) : weaponType(proficiency) === type;
    });
  const primary = Number(/d(\d+)/i.exec(String(sheet.actionDice))?.[1] ?? rules.baseDie);
  const attackDice = rules.dice;
  const index = attackDice.indexOf(primary);
  const sides = attackDice[Math.max(0, (index < 0 ? attackDice.indexOf(rules.baseDie) : index) - Number(!trained))];
  return {
    sides,
    damage,
    backstab,
    closeStrength: rules.closeStrengthWeapons.includes(type),
    missile: rules.missileWeapons.includes(type),
    trained
  };
}
export function attackOutcome(
  natural: number,
  sides: number,
  total: number,
  ac: number | undefined,
  threat: unknown,
  rules: Pick<DccCombatRules, "fumbleFace" | "baseDie" | "backstabCritical">,
  backstab = false
) {
  if (natural === rules.fumbleFace) return "Fumble";
  if (sides >= rules.baseDie && natural === sides) return "Critical hit";
  if (ac !== undefined && total < ac) return "Miss";
  if (backstab && rules.backstabCritical) return ac === undefined ? "Critical threat" : "Critical hit";
  const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(String(threat ?? "").trim());
  const low =
    range && Number(range[1]) >= 2 && Number(range[1]) <= rules.baseDie && Number(range[2]) === rules.baseDie
      ? Number(range[1])
      : rules.baseDie;
  if (natural >= Math.max(2, low) + Math.max(0, sides - rules.baseDie) && low <= rules.baseDie)
    return ac === undefined ? "Critical threat" : "Critical hit";
  return ac === undefined ? "" : "Hit";
}
export function combatTableEntry(rules: DccCombatRules, table: string, total: number) {
  if (!Object.hasOwn(rules.tables, table)) return;
  return rules.tables[table].find(
    (row) => (row.min === undefined || total >= row.min) && (row.max === undefined || total <= row.max)
  );
}
