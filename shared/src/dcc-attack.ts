import type { CharacterItem } from "./index.js";
import { dccAbilityModifier } from "./dcc-abilities.js";
import { dccInteger, dccTrainingWeaponName } from "./dcc-advancement.js";

export const attackDice = [3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 20, 24, 30];
export type DccAttackAction = "damage" | "backstab" | "critical" | "fumble";
export interface DccAttackRecord {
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

export function dccWeaponLabel(line: string, thief: boolean) {
  return line.replace(/(\d+(?:d\d+)?)\/(\d+d\d+)/i, thief ? "$1, backstab $2" : "$1");
}

export function weaponType(line: string) {
  const bare = dccTrainingWeaponName(line.replace(/\s*[×x]\s*\d+$/i, "")).trim();
  return (/\(as ([^)]+)\)/i.exec(bare)?.[1] ?? bare.split(" (")[0]).toLowerCase();
}
export function combatAugur(sheet: Record<string, unknown>, weapon: string, modifiers: readonly number[]) {
  const sign = String(sheet.luckyRoll ?? "")
    .split(":")[0]
    .trim()
    .toLowerCase()
    .replace(/\u2019/g, "'");
  const birth = dccInteger(sheet.birthAugurModifier) ?? dccAbilityModifier(sheet.startingLuck, modifiers) ?? 0;
  const startingWeapon = dccTrainingWeaponName(String(sheet.trainedWeapon ?? "")).toLowerCase();
  const equipped = dccTrainingWeaponName(weapon.replace(/\s*[\u00d7x]\s*\d+$/i, "")).toLowerCase();
  return {
    weapon: sign === "pack hunter" && startingWeapon && equipped === startingWeapon ? birth : 0,
    critical: sign === "warrior's arm" ? birth : 0,
    fumble: sign === "the broken star" ? -birth : 0
  };
}
const missileWeapons = new Set(["blowgun", "crossbow", "dart", "javelin", "longbow", "shortbow", "sling"]);
const meleeWeapons = new Set([
  "battleaxe",
  "blackjack",
  "club",
  "dagger",
  "flail",
  "garrote",
  "handaxe",
  "lance",
  "longsword",
  "mace",
  "polearm",
  "short sword",
  "spear",
  "staff",
  "two-handed sword",
  "warhammer"
]);

export function closeRangeStrength(weapon: string) {
  return ["dagger", "dart", "handaxe", "javelin", "sling"].includes(weaponType(weapon));
}
export function weaponProfile(line: string, sheet: Record<string, unknown>, items: CharacterItem[], training: string) {
  const type = weaponType(line);
  const stock = items.find((item) => item.weapon && item.name.toLowerCase() === type);
  const backstab = line.match(/(?:\d+d\d+|\d+)\/(\d+d\d+)/i)?.[1] ?? stock?.damage?.split("/")[1];
  const damage = line.match(/\b(\d+(?=\/\d*d)|\d*d\d+(?:[+-]\d+)?)/i)?.[1] || stock?.damage?.split("/")[0];
  const trained =
    Number(sheet.level || 0) === 0 ||
    training.split(/,(?![^()]*\))/).some((name) => {
      const proficiency = name.trim().toLowerCase();
      const family = /^(axe|bow|sword) \(any\)$/.exec(proficiency)?.[1];
      return family ? type.endsWith(family) && type !== "crossbow" : weaponType(proficiency) === type;
    });
  const primary = Number(/d(\d+)/i.exec(String(sheet.actionDice))?.[1] ?? 20);
  const index = attackDice.indexOf(primary);
  const sides = attackDice[Math.max(0, (index < 0 ? attackDice.indexOf(20) : index) - Number(!trained))];
  return {
    sides,
    damage,
    backstab,
    missile: missileWeapons.has(type) || (!meleeWeapons.has(type) && !!stock?.range),
    trained
  };
}
export function attackOutcome(
  natural: number,
  sides: number,
  total: number,
  ac: number | undefined,
  threat: unknown,
  backstab = false
) {
  if (natural === 1) return "Fumble";
  if (sides >= 20 && natural === sides) return "Critical hit";
  if (ac !== undefined && total < ac) return "Miss";
  if (backstab) return ac === undefined ? "Critical threat" : "Critical hit";
  const range = /^([2-9]|1\d|20)\s*[-–]\s*20$/.exec(String(threat ?? "").trim());
  const low = range ? Number(range[1]) : 20;
  if (natural >= Math.max(2, low) + Math.max(0, sides - 20) && low <= 20)
    return ac === undefined ? "Critical threat" : "Critical hit";
  return ac === undefined ? "" : "Hit";
}
export function combatTableEntry(markdown: string, table: string, total: number) {
  let rows: string;
  if (table === "Fumbles") rows = markdown.split(/^#### Table 4-2: Fumbles\s*$/im)[1]?.split(/^#/m)[0] ?? "";
  else {
    if (!/^(I|II|III|IV|V)$/.test(table)) return;
    const caption = new RegExp("^(?:#### )?Crit Table " + table + ":", "im").exec(markdown);
    if (!caption) return;
    const before = markdown.slice(0, caption.index);
    rows = before.slice(before.lastIndexOf("**Roll** Result"));
  }
  for (const match of rows.matchAll(/^\*\*(\d+)( or less|\+)?\*\* (.+)$/gm)) {
    const n = Number(match[1]);
    if (match[2] === "+" ? total >= n : match[2] ? total <= n : total === n) return match[3].trim();
  }
}
