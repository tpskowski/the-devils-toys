import { dccAbilityModifier, type dccAbilities } from "./dcc-abilities.js";

export type DccClass = string;
export type DccAlignment = string;
export type DccAncestry = string;
export function dccCopper(value: string, rules: FunnelRules): number | undefined {
  if (!value.trim()) return 0;
  let copper = 0;
  for (const part of value.split(/[+,]/)) {
    const coin = /^(\d+)\s*([a-z]+)$/i.exec(part.trim());
    if (!coin) return undefined;
    const unit = coin[2].toLowerCase();
    if (!Object.hasOwn(rules.coinValues, unit)) return undefined;
    copper += Number(coin[1]) * rules.coinValues[unit];
  }
  return Number.isSafeInteger(copper) ? copper : undefined;
}

export function dccPurse(amount: number, rules: FunnelRules) {
  const parts: string[] = [];
  for (const unit of rules.changeCoins) {
    const value = rules.coinValues[unit];
    const count = Math.floor(amount / value);
    if (count) parts.push(count + " " + unit);
    amount %= value;
  }
  return parts.join(" + ") || "0 " + rules.changeCoins[rules.changeCoins.length - 1];
}
export interface DccClassRow {
  attack: string;
  criticalDie: string;
  criticalTable: string;
  actionDice: string;
  reflexSave: number;
  fortitudeSave: number;
  willSave: number;
  criticalThreatRange?: string;
  luckDie?: string;
  stealth?: number;
  divineSpells?: number[];
  spellCapacity?: number;
  maxSpellLevel?: number;
}

export interface FunnelRules {
  minimumHpGain: number;
  survivorPromotion: boolean;
  statAbilities: Record<string, (typeof import("./dcc-abilities.js").dccAbilities)[number]>;
  abilityOrder: (typeof import("./dcc-abilities.js").dccAbilities)[number][];
  levelOneStart: { replaceStartingPurse: boolean; omitRandomEquipment: boolean; goldUnit: string };
  coinValues: Record<string, number>;
  changeCoins: string[];
  mercurial: { sides: number; luckMultiplier: number };
  spellNotes: { divine: string; arcane: string };
  luckyWeaponHelp: string;
  notes: Record<string, string>;
  ancestries: Record<DccAncestry, { prefixes: string[]; speed: number; language: string; note: string }>;
  commonLanguage: string;
  literacyMinimum: number;
  languageMinimum: number;
  baseArmorClass: number;
  speedLuckMultiplier: number;
  baseCombat: { actionDice: string; criticalDie: string; criticalTable: string; attack: string };
  fumbleDice: Record<string, string>;
  cropOccupation: string;
  livestock: string[];
  cart: string;
  ammunition: { contains: string; sides: number; label: string }[];
  augurNames: Record<string, string[]>;
  skillAbilities: Record<string, (typeof import("./dcc-abilities.js").dccAbilities)[number]>;
  pairedSpells: [string, string];
  dependentSpell: string;
  abilityDice: [number, number];
  hpDie: number;
  copperDice: [number, number];
  augurTable: string;
  occupationTable: string;
  equipmentTable: string;
  languageTables: Record<DccAncestry, string>;
  tongues: Record<DccAlignment, string>;
  alignmentDescriptions: Record<DccAlignment, string>;
  crops: string[];
  animals: string[];
  loads: string[];
  armor: Record<string, number>;
  augurs: Record<string, number[]>;
}

export interface DccAdvancement {
  creation: FunnelRules;
  modifiers: number[];
  xp: number[];
  classes: Record<
    DccClass,
    {
      promotion: {
        ancestry: DccAncestry;
        notes?: string[];
        firstLevelNotes?: string[];
        laterNotes?: string[];
        castingAbility?: (typeof import("./dcc-abilities.js").dccAbilities)[number];
        luckyWeapon?: boolean;
        luckySpell?: boolean;
        freePatronPair?: boolean;
        initiativePerLevel?: boolean;
        nightlyLuck?: boolean;
        shieldBash?: string;
        language?: string;
        languageRolls?: "one" | "modifier";
      };
      hitDie: number;
      startingGold?: { count: number; sides: number };
      rows: DccClassRow[];
      titles: Record<DccAlignment, string[]>;
    }
  >;
  magic: { extra: number; maximum: number }[];
  skills: Record<DccAlignment, Record<string, (number | string)[]>>;
  deities: Record<DccAlignment, { names: string[]; weapons: string }>;
  languages: Record<string, Record<string, number>>;
  occupations: string[];
  arcaneSpells: string[][];
  clericSpells: string[];
}

export function dccInteger(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && /^[+-]?\d+$/.test(value.trim()))) return undefined;
  return Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
}

export function dccSheetModifier(sheet: Record<string, unknown>, key: (typeof dccAbilities)[number], modifiers?: readonly number[]) {
  return dccInteger(sheet[key + "Modifier"]) ?? (modifiers && dccAbilityModifier(sheet[key], modifiers));
}

export function dccCurrentLevel(sheet: Record<string, unknown>) {
  if (String(sheet.level ?? "").trim() === "" && (!sheet.class || sheet.class === "zero")) return 0;
  return dccInteger(sheet.level);
}

export function defaultAncestry(rules: FunnelRules) {
  return Object.keys(rules.ancestries).find((key) => rules.ancestries[key].prefixes.length === 0)!;
}

export function occupationAncestry(rules: DccAdvancement, occupation: unknown): DccAncestry | undefined {
  const value = String(occupation ?? "")
    .trim()
    .toLowerCase();
  for (const [race, traits] of Object.entries(rules.creation.ancestries))
    if (traits.prefixes.some((prefix) => value === prefix || value.startsWith(prefix + " ")))
      return race as DccAncestry;
  return rules.occupations.some((o) => o.toLowerCase() === value) ? defaultAncestry(rules.creation) : undefined;
}

export interface DccLevelChoices {
  class: DccClass;
  ancestry?: DccAncestry;
  alignment: DccAlignment;
  currentLevel?: number;
  survivor: boolean;
  hpRoll?: number;
  luckyWeapon?: string;
  title?: string;
  luckySpell?: string;
  deity?: string;
  divineGrants?: string[];
  seed: string;
}

export interface DccLevelPreview {
  fingerprint: string;
  level: number;
  hpRoll: number;
  hpGain: number;
  stamina: number;
  augur: number;
  changes: { key: string; label: string; before: unknown; after: unknown }[];
  notes: string[];
  spells: string[];
  study: string[][];
}
