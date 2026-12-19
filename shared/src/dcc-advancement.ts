import { dccAbilityModifier, type dccAbilities } from "./dcc-abilities.js";

export type DccClass = string;
export type DccAlignment = string;
export type DccAncestry = string;

// Keep commas between digits inside the amount. Invalid grouping stays in
// the notes as a whole so the shop never spends just the last few digits.
export function dccTreasureParts(value: string) {
  return value.split(/(\+|(?<!\d),|,(?!\d))/);
}

export function dccCoin(part: string) {
  const match = /^(\d+|\d{1,3}(?:,\d{3})+)\s*([a-z]+)$/i.exec(part.trim());
  if (!match) return;
  return { digits: match[1], count: Number(match[1].replaceAll(",", "")), unit: match[2].toLowerCase() };
}

export function dccCopper(value: string, rules: Pick<FunnelRules, "coinValues">): number | undefined {
  if (!value.trim()) return 0;
  let copper = 0;
  const parts = dccTreasureParts(value);
  for (let i = 0; i < parts.length; i += 2) {
    const coin = dccCoin(parts[i]);
    if (!coin || !Object.hasOwn(rules.coinValues, coin.unit)) return undefined;
    copper += coin.count * rules.coinValues[coin.unit];
  }
  return Number.isSafeInteger(copper) ? copper : undefined;
}

export function splitDccTreasure(value: string, units: string[]) {
  const counts = new Map<string, number>();
  const parts = dccTreasureParts(value);
  const notes: string[] = [];
  let pending = "";
  for (let i = 0; i < parts.length; i += 2) {
    const coin = dccCoin(parts[i]);
    const count = coin && (counts.get(coin.unit) ?? 0) + coin.count;
    if (coin && units.includes(coin.unit) && count !== undefined && Number.isSafeInteger(count)) {
      counts.set(coin.unit, count);
      if (pending.trim()) notes.push(pending.trim());
      pending = "";
    } else {
      pending += (pending && i ? parts[i - 1] : "") + parts[i];
    }
  }
  if (pending.trim()) notes.push(pending.trim());
  return { counts, other: notes.join(" + ") };
}

export function dccWallet(value: string, rules: Pick<FunnelRules, "coinValues">) {
  const { counts, other } = splitDccTreasure(value, Object.keys(rules.coinValues));
  const total = [...counts].reduce((sum, [unit, count]) => sum + count * rules.coinValues[unit], 0);
  return { copper: Number.isSafeInteger(total) ? total : undefined, other };
}

export function dccLuckyWeaponTypes(catalogue: Record<string, import("./index.js").CharacterItem[]>) {
  const weapons = (catalogue.equipment ?? []).filter((item) => item.weapon && item.category === "Weapons");
  return [...new Set(weapons.map((item) => item.name))].sort((a, b) => a.localeCompare(b));
}

export function dccStartingStock(
  catalogue: Record<string, import("./index.js").CharacterItem[]>,
  rules: Pick<FunnelRules, "startingPurchaseIds" | "coinValues">
) {
  const allowed = rules.startingPurchaseIds && new Set(rules.startingPurchaseIds);
  // Older packages put the mundane core tables in the equipment list.
  const legacyCategories = ["Weapons", "Ammunition", "Armor", "Equipment", "Mounts and related gear"];
  return (catalogue.equipment ?? []).filter(
    (item) =>
      (allowed ? allowed.has(item.id) : legacyCategories.includes(item.category)) &&
      (dccCopper(item.cost, rules) ?? 0) > 0
  );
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
  occupationDescriptions?: Record<string, string>;
  minimumHpGain: number;
  survivorPromotion: boolean;
  startingPurchaseIds?: string[];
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
  thiefChecks?: Partial<Record<import("./dcc-check.js").ThiefSkill, import("./dcc-check.js").ThiefRule>>;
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
  instafunnel?: Record<"monster" | "trap" | "event", string[]>;
  alignmentDescriptions: Record<DccAlignment, string>;
  crops: string[];
  animals: string[];
  loads: string[];
  armor: Record<string, number>;
  augurs: Record<string, number[]>;
}

export interface PlayRules {
  showAllDice: boolean;
  initiativeTies: { fields: string[]; kind: "number" | "diceCount" }[];
  powers: { key: string; heading: string; name: string; start: string; end: string[] }[];
  abilitySections: string[];
  equipmentRules: Record<string, string>;
  aliases: Record<string, string>;
  occupationDamage: Record<string, string>;
  citations: Record<string, { heading: string; label: string }>;
  checks: {
    base: number;
    untrained: number;
    partialBonus: number;
    twoHanded: number;
    skillDice: number[];
    skillClasses: string[];
  };
  portraits: Record<string, string>;
  captions: Record<string, string>;
  abilityHeadings: Record<string, string>;
  abilityOverrides: Record<string, Record<string, string>>;
  abilityChapters: Record<string, string>;
  abilityHelp: Record<string, string>;
  luckHelp: Record<string, string>;
  luckLinks: Record<string, { anchor: string; label: string }[]>;
  spells: {
    actions: import("./dcc-mercurial-actions.js").EffectActions;
    reverseForms: Record<string, string>;
    books: { divine: string; arcane: string };
    targets: Record<string, string[]>;
    studyBase: number;
    studySides: number;
    studyWeeks: number;
    swapDivisor: number;
    burnCritical: number;
    extraThreshold: number;
    extraHigh: number;
    extraDice: [number, number];
    extraRolls: number;
    burnHelp: string[];
    studyHelp: string;
    grantHelp: string;
    splitDie: number;
    karma: number;
    loss: number;
    persistentCondition: number;
    burst: number;
    variableDie: number;
    dispel: number;
    randomElement: number;
    descriptions: Record<string, string>;
    patrons: { patron: string; spells: string[] }[];
    minimumBurn: Record<string, number>;
    borrowedPenalty: number;
    borrowedLossMax: number;
    borrowedFumble: string[];
    fumbleTrigger: string;
    fumbleSides: number;
    fumbleHeadings: string[];
    failedBurn: string;
    burstEnd: number;
    burstEndLabel: string;
    dieShifts: Record<string, number>;
    dispelledDice: Record<string, number>;
    reverseSteps: number;
    disapprovalSides: number;
    criticalFace: number;
    fumbleFace: number;
  };
}
export interface DccAdvancement {
  play?: PlayRules;
  inventory?: import("./dcc-inventory.js").DccInventoryRules;
  combat?: import("./dcc-attack.js").DccCombatRules;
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
      startingGold?: {
        count: number;
        sides: number;
        levelTwoBonus?: number | { count: number; sides: number; multiplier: number };
      };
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

export function classProfile(rules: DccAdvancement | undefined, cls: unknown) {
  const key = String(cls);
  return rules?.classes && Object.hasOwn(rules.classes, key) ? rules.classes[key] : undefined;
}
export function usesDccArcanePicker(cls: unknown, rules?: DccAdvancement) {
  const profile = classProfile(rules, cls);
  return !!profile?.promotion?.castingAbility && profile.rows.some((row) => row.spellCapacity !== undefined);
}

export function dccNewDivineSlots(rows: DccClassRow[], current: number, maximum: number) {
  const prior = rows[current - 1]?.divineSpells;
  return (rows[current]?.divineSpells ?? []).map((count, i) =>
    i < maximum ? Math.max(0, count - (prior?.[i] ?? 0)) : 0
  );
}

export function dccInteger(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && /^[+-]?\d+$/.test(value.trim()))) return undefined;
  return Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
}

export function dccSheetModifier(
  sheet: Record<string, unknown>,
  key: (typeof dccAbilities)[number],
  modifiers?: readonly number[]
) {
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
  survivor?: boolean;
  hpRoll?: number;
  luckyWeapon?: string;
  title?: string;
  luckySpell?: string;
  deity?: string;
  wizardStarting?: string[];
  learnedForms?: Record<string, string>;
  divineGrants?: string[];
  divineGrantsByLevel?: string[][];
  seed: string;
}

export interface DccStudyCheck {
  name: string;
  rank: number;
  die: number;
  modifier: number;
}

/** Older sheets stored inventory damage on the weapon proficiency as well. */
export function dccTrainingWeaponName(label: string) {
  return label
    .trim()
    .replace(/\s*\((?:\d*d\d+(?:[+-]\d+)?|\d+)(?:\/\d*d\d+(?:[+-]\d+)?)?\)$/i, "")
    .replace(/(\(as [^()]+),\s*(?:\d*d\d+(?:[+-]\d+)?|\d+)(?:\/\d*d\d+(?:[+-]\d+)?)?\)$/i, "$1)");
}

export interface DccWizardSelection {
  unresolvedPatron?: boolean;
  starting: string[];
  options: string[][];
  candidates: string[][];
  remaining: number;
  modifier: number;
  checks: DccStudyCheck[];
}

export interface DccMercurialRoll {
  extra?: { dice: number[]; total: number }[];
  name: string;
  source: string;
  roll: number;
  adjustment: number;
  total: number;
}

export interface DccLevelPreview {
  mercurial?: DccMercurialRoll[];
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
  wizard?: DccWizardSelection;
  divineRolls?: string[][];
}
