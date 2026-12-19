import type { CharacterItem, DccAdvancement } from "./index.js";
import {
  defaultAncestry,
  dccInteger,
  dccSheetModifier,
  dccTrainingWeaponName,
  occupationAncestry
} from "./dcc-advancement.js";
import { type DccCombatRules, weaponType } from "./dcc-attack.js";
import { dccAbilityModifier } from "./dcc-abilities.js";
import { DIE_SIDES_PATTERN } from "./roll-tables.js";

export type ArmorStats = { ac: number; speed: number; penalty: number; fumble: string; shield: boolean };
export type DccInventoryRules = { armor: Record<string, ArmorStats>; unarmoredFumble: string };
type Common = { id: string; source?: string; name: string; quantity: number; notes: string };
export type GearWeapon = Common & {
  kind: "weapon";
  damage: string;
  attack: number;
  extraDamage: number;
  training: "auto" | "trained" | "untrained";
  mode: "melee" | "missile";
  lightweight?: boolean;
  twoHanded: boolean;
  backstab: string;
  closeStrength: boolean;
};
export type GearArmor = Common & ArmorStats & { kind: "armor"; equipped: boolean; totalsIncluded?: boolean };
export type GearItem = GearWeapon | GearArmor | (Common & { kind: "item" | "legacy" });
type Sheet = Record<string, unknown>;
const die = new RegExp("^(?:[1-9]|1[0-9]|20)?d(?:" + DIE_SIDES_PATTERN + ")(?:[+-]\\d{1,2})?$", "i");
export const validDamage = (value: string) => die.test(value) || /^\d{1,3}$/.test(value);
const bounded = (n: number) => Number.isInteger(n) && Math.abs(n) <= 100;
export function validInventory(value: unknown): value is GearItem[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return (
    value.every((item: GearItem) => {
      if (
        !item ||
        typeof item.id !== "string" ||
        !item.id ||
        item.id.length > 100 ||
        ids.has(item.id) ||
        typeof item.name !== "string" ||
        !item.name.trim() ||
        /[\r\n]/.test(item.name) ||
        item.name.length > 300 ||
        typeof item.notes !== "string" ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity < 1 ||
        (item.source !== undefined && typeof item.source !== "string")
      )
        return false;
      ids.add(item.id);
      if (item.kind === "weapon")
        return (
          typeof item.damage === "string" &&
          validDamage(item.damage) &&
          bounded(item.attack) &&
          bounded(item.extraDamage) &&
          ["auto", "trained", "untrained"].includes(item.training) &&
          ["melee", "missile"].includes(item.mode) &&
          (item.lightweight === undefined || typeof item.lightweight === "boolean") &&
          typeof item.twoHanded === "boolean" &&
          typeof item.closeStrength === "boolean" &&
          typeof item.backstab === "string" &&
          (!item.backstab || validDamage(item.backstab))
        );
      if (item.kind === "armor")
        return (
          bounded(item.ac) &&
          bounded(item.speed) &&
          bounded(item.penalty) &&
          typeof item.fumble === "string" &&
          die.test(item.fumble) &&
          typeof item.shield === "boolean" &&
          (item.totalsIncluded === undefined || typeof item.totalsIncluded === "boolean") &&
          typeof item.equipped === "boolean"
        );
      return item.kind === "item" || item.kind === "legacy";
    }) &&
    [true, false].every(
      (shield) => value.filter((i) => i.kind === "armor" && i.equipped && i.shield === shield).length <= 1
    )
  );
}

// Legacy names identify the sheet section. Keep unrecognized headings with the note.
export function normalizeLegacyGear(rows: GearItem[]): GearItem[] {
  return rows.map((row) => {
    if (row.kind !== "legacy") return row;
    const name = row.name.trim().toLowerCase();
    if (["armor", "weapons", "equipment"].includes(name)) return { ...row, name };
    return { ...row, name: "equipment", notes: [row.name, row.notes].filter(Boolean).join("\n") };
  });
}

export function newGear(kind: GearItem["kind"], id: string, name = "", quantity = 1): GearItem {
  const base = { id, name, quantity, notes: "" };
  if (kind === "weapon")
    return {
      ...base,
      kind,
      damage: "1d6",
      attack: 0,
      extraDamage: 0,
      training: "auto",
      mode: "melee",
      twoHanded: false,
      backstab: "",
      closeStrength: false
    };
  if (kind === "armor")
    return { ...base, kind, ac: 0, speed: 0, penalty: 0, fumble: "1d4", shield: false, equipped: false };
  return { ...base, kind };
}
export function catalogGear(item: CharacterItem, rules: DccAdvancement, id: string, quantity = 1): GearItem {
  const armor = rules.inventory?.armor[item.id];
  const base = { id, source: item.id, name: item.name, quantity, notes: item.detail || "" };
  if (armor) return { ...base, ...armor, kind: "armor", equipped: false };
  const [damage, backstab] = String(item.damage ?? "").split("/");
  if (item.weapon && validDamage(damage)) {
    const key = item.name.toLowerCase();
    return {
      ...base,
      kind: "weapon",
      damage,
      attack: 0,
      extraDamage: 0,
      training: "auto",
      mode: rules.combat?.missileWeapons.includes(key) ? "missile" : "melee",
      twoHanded: rules.combat?.twoHandedWeapons?.includes(key) ?? false,
      closeStrength: rules.combat?.closeStrengthWeapons.includes(key) ?? false,
      backstab: backstab || rules.combat?.backstabWeapons[key] || ""
    };
  }
  return { ...base, kind: "item", name: item.label || item.name };
}

// Resolve whole labels before considering separators. A comma can belong to a
// catalogue name, an occupation alias, or a free-form description.
export function readGear(sheet: Sheet, stock: CharacterItem[], rules: DccAdvancement): GearItem[] {
  if (validInventory(sheet.dccInventory)) return sheet.dccInventory;
  const rows: GearItem[] = [];
  const find = (text: string) =>
    stock.find((i) =>
      [
        i.name,
        i.label,
        ...(i.category === "Armor"
          ? [i.name + " armor", i.name + " (+" + rules.inventory?.armor[i.id]?.ac + " AC)"]
          : [])
      ].some((s) => s?.toLowerCase() === text.toLowerCase())
    );
  for (const field of ["weapons", "armor", "equipment"]) {
    const raw = sheet[field];
    if (raw == null) continue;
    for (const line of (typeof raw === "string" ? raw : JSON.stringify(raw)).split(/\r?\n/)) {
      const original = line.trim();
      if (!original || original === "—") continue;
      const quantity = Number(/ × (\d+)$/.exec(original)?.[1] ?? 1);
      const text = original.replace(/ × \d+$/, "");
      const entries = find(text) ? [text] : text.split(/,\s*/);
      const parts = entries.length > 1 && quantity === 1 && entries.every((p) => find(p)) ? entries : [text];
      for (const part of parts) {
        const id = "legacy-" + rows.length;
        const item = find(part);
        const natural = /^([^•]+?)\s*•\s*deed die\s*([+-]\d+)\s*attack\s*•\s*(\d*d\d+)\s*\+\s*deed die damage$/i.exec(
          part
        );
        const damage = /(?:\(|\(as [^()]+,\s*)(\d*d\d+(?:[+-]\d+)?|\d+)(?:\/(\d*d\d+(?:[+-]\d+)?))?\)$/i.exec(part);
        let row: GearItem;
        if (item) row = catalogGear(item, rules, id, quantity);
        else if (field === "weapons" && (natural || damage)) {
          const name = natural?.[1] ?? dccTrainingWeaponName(part);
          const type = weaponType(name);
          const alias = !natural && stock.find((entry) => entry.weapon && entry.name.toLowerCase() === type);
          const base = alias ? catalogGear(alias, rules, id, quantity) : newGear("weapon", id, name.trim(), quantity);
          if (base.kind !== "weapon") {
            rows.push({ ...newGear("legacy", id, field), notes: original });
            continue;
          }
          row = {
            ...base,
            name: name.trim(),
            twoHanded: base.twoHanded || !!rules.combat?.twoHandedWeapons?.includes(type),
            // The handwritten bonus is the total, while inventory stores only the extra.
            attack: natural ? Number(natural[2]) - (dccInteger(sheet.meleeAttack) ?? 0) : 0,
            damage: natural?.[3] ?? damage![1],
            backstab: damage?.[2] ?? base.backstab,
            training: natural ? "trained" : "auto",
            notes: ""
          };
        } else if (field === "equipment" && !part.includes(",")) row = newGear("item", id, part, quantity);
        else row = { ...newGear("legacy", id, field), notes: original };
        if (row.kind === "armor" && field === "armor") {
          const shield = row.shield;
          row.equipped = !rows.some((i) => i.kind === "armor" && i.shield === shield && i.equipped);
        }
        if (!validInventory([row])) row = { ...newGear("legacy", id, field), notes: original };
        rows.push(row);
      }
    }
  }
  return rows;
}
/** Granted attacks are derived from worn equipment, never persisted as extra weapons. */
export function equipmentAttack(combat: DccCombatRules, sheet: Sheet, rows: GearItem[]) {
  const rule = combat.equipmentAttacks?.[String(sheet.class)];
  if (!rule) return;
  const source = rows.find((i) => i.kind === "armor" && i.equipped && i.shield === (rule.requires === "shield"));
  if (!source) return;
  const item: GearWeapon = {
    kind: "weapon",
    id: source.id,
    quantity: 1,
    name: rule.name,
    notes: "",
    damage: rule.damage,
    training: "trained",
    mode: "melee",
    twoHanded: false,
    closeStrength: false,
    backstab: "",
    attack: 0,
    extraDamage: 0
  };
  return { item, rule };
}

export function offhandGear(rows: GearItem[], primary: GearWeapon) {
  if (primary.twoHanded) return [];
  return rows.filter(
    (row): row is GearWeapon => row.kind === "weapon" && !row.twoHanded && (row.id !== primary.id || row.quantity > 1)
  );
}

export function gearLabel(item: GearItem) {
  const spec = item.kind === "weapon" ? " (" + item.damage + (item.backstab ? "/" + item.backstab : "") + ")" : "";
  return item.name + spec + (item.quantity > 1 ? " × " + item.quantity : "");
}
export function replaceGear(rows: GearItem[], item: GearItem) {
  const next = rows.map((row) =>
    row.id === item.id
      ? item
      : row.kind === "armor" && item.kind === "armor" && item.equipped && item.shield === row.shield
        ? { ...row, equipped: false }
        : row
  );
  if (!rows.some((row) => row.id === item.id)) next.push(item);
  return next;
}
function worn(rows: GearItem[]) {
  const armor = rows.filter((i): i is GearArmor => i.kind === "armor" && i.equipped);
  return {
    ac: armor.reduce((n, i) => n + i.ac, 0),
    speed: armor.reduce((n, i) => n + i.speed, 0),
    penalty: armor.reduce((n, i) => n + i.penalty, 0),
    fumble: (armor.find((i) => !i.shield) ?? armor[0])?.fumble
  };
}
export function gearPatch(sheet: Sheet, before: GearItem[], rows: GearItem[], rules: DccAdvancement): Sheet {
  const patch: Sheet = {
    dccInventory: normalizeLegacyGear(rows),
    ...(!sheet.dccInventory &&
      !sheet.dccLegacyPossessions && {
        dccLegacyPossessions: { weapons: sheet.weapons, armor: sheet.armor, equipment: sheet.equipment }
      }),
    weapons: rows
      .filter((i) => i.kind === "weapon")
      .map(gearLabel)
      .join("\n"),
    armor: rows
      .filter((i) => i.kind === "armor" && i.equipped)
      .map(gearLabel)
      .join("\n"),
    equipment: rows
      .filter((i) => i.kind === "item" || (i.kind === "armor" && !i.equipped))
      .map(gearLabel)
      .join("\n"),
    ...armorPatch(sheet, before, rows, rules)
  };
  return patch;
}

/** At import, honor an existing armor total and fill in unadjusted base values only once. */
export function initializeDccInventory(sheet: Sheet, rules?: DccAdvancement) {
  if (!rules?.inventory || sheet.dccInventory === undefined) return;
  const rows = sheet.dccInventory;
  if (!validInventory(rows))
    return "Invalid dccInventory. Check item IDs, quantities, weapon and armor fields, and equipped armor.";
  const source = { ...sheet, dccInventory: undefined };
  const patch = gearPatch(source, rows, rows, rules);
  if (!rows.some((row) => row.kind === "armor" && row.equipped)) {
    const { base, normal } = unarmoredTotals(sheet, rules);
    if (dccInteger(sheet.armorClass) === undefined) patch.armorClass = base;
    if (!String(sheet.speed ?? "").trim()) patch.speed = normal + " ft";
    if (!String(sheet.fumbleDie ?? "").trim()) patch.fumbleDie = rules.inventory.unarmoredFumble;
  }
  if (sheet.dccArmorPenalty === patch.dccArmorPenalty && sheet.fumbleDie === patch.fumbleDie) {
    // Exported sheets already contain the final AC and speed, including manual adjustments.
    if (dccInteger(sheet.armorClass) !== undefined) delete patch.armorClass;
    if (String(sheet.speed ?? "").trim()) delete patch.speed;
  }
  Object.assign(sheet, patch);
}

export function onlyTwoHandedWeapons(sheet: Sheet, rules?: DccAdvancement, stock: CharacterItem[] = []) {
  const rows = validInventory(sheet.dccInventory)
    ? sheet.dccInventory
    : rules?.inventory
      ? readGear(sheet, stock, rules)
      : [];
  const weapons = rows.filter((item) => item.kind === "weapon");
  return weapons.length > 0 && weapons.every((item) => item.twoHanded);
}

export function hasEquippedShield(rows: GearItem[]) {
  return rows.some((item) => item.kind === "armor" && item.shield && item.equipped);
}

export function shieldConflict(rows: GearItem[], weapon: GearWeapon) {
  return weapon.twoHanded && hasEquippedShield(rows);
}

function unarmoredTotals(sheet: Sheet, rules: DccAdvancement) {
  const agility = dccSheetModifier(sheet, "agility", rules.modifiers) ?? 0;
  const sign = String(sheet.luckyRoll ?? "")
    .split(":")[0]
    .trim()
    .toLowerCase();
  const birth = dccInteger(sheet.birthAugurModifier) ?? dccAbilityModifier(sheet.startingLuck, rules.modifiers) ?? 0;
  const acSigns = rules.creation.augurNames.armorClass ?? [];
  const base = rules.creation.baseArmorClass + agility + (acSigns.includes(sign) ? birth : 0);
  const fallback = defaultAncestry(rules.creation);
  const ancestry = String(sheet.ancestry || occupationAncestry(rules, sheet.occupation) || sheet.class || fallback);
  const luck = rules.creation.augurNames.speed?.includes(sign) ? birth * rules.creation.speedLuckMultiplier : 0;
  const normal = (rules.creation.ancestries[ancestry]?.speed ?? rules.creation.ancestries[fallback].speed) + luck;
  return { base, normal };
}

// Project the same values on legacy reads and on equip without writing during a read.
export function armorPatch(sheet: Sheet, before: GearItem[], rows: GearItem[], rules: DccAdvancement): Sheet {
  // Only a legacy note becoming armor can supply an already-counted bonus.
  // Once converted, subsequent edits use the saved equipment state.
  const converted = rows.filter(
    (row): row is GearArmor =>
      row.kind === "armor" &&
      row.totalsIncluded === true &&
      before.some((old) => old.id === row.id && old.kind === "legacy" && old.name === "armor")
  );
  const old = worn([...before, ...converted.map((row) => ({ ...row, equipped: true }))]),
    next = worn(rows);
  const patch: Sheet = { dccArmorPenalty: next.penalty };
  // Apply changes relative to the sheet so Luck, ancestry and manual adjustments survive.
  if (
    converted.length > 0 ||
    old.ac !== next.ac ||
    old.speed !== next.speed ||
    old.fumble !== next.fumble ||
    (!sheet.dccInventory && old.fumble)
  ) {
    const { base, normal } = unarmoredTotals(sheet, rules);
    const ac = dccInteger(sheet.armorClass);
    const speedText = /-?\d+/.exec(String(sheet.speed))?.[0];
    // A missing total cannot include any equipment, even on a partially filled legacy sheet.
    const legacy = !converted.length && !sheet.dccInventory;
    patch.armorClass = (ac === undefined || (legacy && ac === base) ? base : ac - old.ac) + next.ac;
    const speed = Number(speedText);
    patch.speed =
      (speedText === undefined || (legacy && speed === normal) ? normal : speed - old.speed) + next.speed + " ft";
    patch.fumbleDie = next.fumble ?? rules.inventory!.unarmoredFumble;
  }
  return patch;
}
