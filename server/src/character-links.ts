import { updateOccupationWeapon } from "./dcc-occupation-weapon.js";
import { db, one } from "./db.js";
import { characterItemsFor } from "./character-items.js";
import { findSystem } from "./systems.js";
import {
  armorPatch,
  normalizeLegacyGear,
  readGear,
  initializeDccInventory,
  validInventory,
  type CharacterSheetDefinition
} from "@devils-toys/shared";

export interface CharacterLinkRow {
  id: number;
  real_character_id: number;
  avatar_character_id: number;
  module_id: string;
  mode_id: string;
  mode_value: string;
  label: string;
  shared_fields_json: string;
  shared_json: string;
  revision: number;
}
interface SheetRow {
  system?: string;
  id: number;
  sheet_json: string;
}
const object = (json: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const equal = (left: unknown, right: unknown) => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
export class LinkedCharacterConflict extends Error {}

export function characterLink(characterId: number) {
  return one<CharacterLinkRow>(
    "SELECT * FROM character_links WHERE real_character_id = ? OR avatar_character_id = ?",
    characterId,
    characterId
  );
}
export function linkedCharacterIds(characterId: number) {
  const link = characterLink(characterId);
  return link ? [link.real_character_id, link.avatar_character_id] : [characterId];
}
export function characterSheet(row: SheetRow) {
  const link = characterLink(row.id);
  const sheet = { ...object(row.sheet_json), ...(link ? object(link.shared_json) : {}) };
  const rules = row.system ? findSystem(row.system)?.dccAdvancement : undefined;
  if (rules && typeof sheet.tradeGood === "string" && !sheet.dccTradeGoodIssued) {
    // Older sheets can have the occupation good recorded only in their funnel history.
    const good = sheet.tradeGood.trim();
    const holdings = [sheet.equipment, sheet.armor, sheet.weapons].flatMap((value) =>
      typeof value === "string"
        ? value.split(/\r?\n/).map((line) =>
            line
              .trim()
              .replace(/ \u00d7 \d+$/, "")
              .toLowerCase()
          )
        : []
    );
    const currency = /^\d+\s*(?:cp|sp|ep|gp|pp)(?:\s*[+,]\s*\d+\s*(?:cp|sp|ep|gp|pp))*$/i;
    if (good && !currency.test(good) && !holdings.includes(good.toLowerCase())) {
      sheet.equipment = [sheet.equipment, good].filter(Boolean).join("\n");
    }
    sheet.dccTradeGoodIssued = true;
  }
  if (rules && row.system) {
    updateOccupationWeapon(sheet, rules.play?.occupationDamage);
    if (rules.inventory && validInventory(sheet.dccInventory))
      sheet.dccInventory = normalizeLegacyGear(sheet.dccInventory);
    if (
      sheet.dccInventory !== undefined &&
      (sheet.dccArmorPenalty === undefined || !validInventory(sheet.dccInventory))
    ) {
      if (rules?.inventory) {
        if (!validInventory(sheet.dccInventory)) {
          // Older importers allowed arbitrary data here. Preserve it in an editable legacy note.
          const raw = JSON.stringify(sheet.dccInventory);
          const rows = readGear(sheet, characterItemsFor(row.system).equipment ?? [], rules);
          sheet.dccInventory = [
            ...rows,
            { kind: "legacy", name: "equipment", notes: raw, id: "imported-inventory", quantity: 1 }
          ];
        }
        initializeDccInventory(sheet, rules);
      }
    }
    if (sheet.armor && sheet.dccInventory === undefined) {
      if (rules?.inventory) {
        const worn = readGear({ armor: sheet.armor }, characterItemsFor(row.system).equipment ?? [], rules);
        if (worn.some((item) => item.kind === "armor" && item.equipped))
          Object.assign(sheet, armorPatch(sheet, worn, worn, rules));
      }
    }
  }
  return sheet;
}
export function missingSharedField(
  keys: readonly string[],
  reference: CharacterSheetDefinition,
  effective: CharacterSheetDefinition
) {
  const baseFields = reference.sections.flatMap((section) => section.fields);
  const fields = effective.sections.flatMap((section) => section.fields);
  return keys.find((key) => {
    const expected = baseFields.find((field) => field.key === key);
    return !expected || !fields.some((field) => field.key === key && field.kind === expected.kind);
  });
}
export function publicCharacterLink(characterId: number) {
  const link = characterLink(characterId);
  if (!link) return undefined;
  const side = link.real_character_id === characterId ? ("real" as const) : ("avatar" as const);
  return {
    side,
    label: link.label,
    counterpartId: side === "real" ? link.avatar_character_id : link.real_character_id,
    sharedFields: JSON.parse(link.shared_fields_json) as string[],
    sharedRevision: link.revision
  };
}

/** Validate before entering the write transaction; synchronous SQLite owns the save. */
export function prepareLinkedSheetWrite(
  characterId: number,
  sheet: Record<string, unknown>,
  expected?: Record<string, unknown>
) {
  const link = characterLink(characterId);
  if (!link) return { sheet, link: undefined, shared: undefined };
  const stored = { ...sheet };
  const shared = object(link.shared_json);
  for (const key of JSON.parse(link.shared_fields_json) as string[]) {
    if (Object.hasOwn(sheet, key)) {
      const value = sheet[key];
      if (!expected || !Object.hasOwn(expected, key)) {
        if (!equal(value, shared[key]))
          throw new LinkedCharacterConflict("Reload this linked character before changing its shared fields.");
      } else if (!equal(value, expected[key])) {
        if (!equal(shared[key], expected[key]) && !equal(shared[key], value))
          throw new LinkedCharacterConflict(
            "Shared fields changed on the other sheet. Reload before saving your changes."
          );
        shared[key] = value;
      }
    }
    delete stored[key];
  }
  return { sheet: stored, link, shared };
}
export function saveLinkedSheetWrite(plan: ReturnType<typeof prepareLinkedSheetWrite>) {
  if (!plan.link || equal(plan.shared, object(plan.link.shared_json))) return;
  const updated = db
    .prepare("UPDATE character_links SET shared_json = ?, revision = revision + 1 WHERE id = ? AND revision = ?")
    .run(JSON.stringify(plan.shared), plan.link.id, plan.link.revision);
  if (!updated.changes) throw new LinkedCharacterConflict("Shared fields changed. Reload before saving.");
  db.prepare("UPDATE characters SET updated_at = CURRENT_TIMESTAMP WHERE id IN (?, ?)").run(
    plan.link.real_character_id,
    plan.link.avatar_character_id
  );
}

/** Deleting either sheet leaves the survivor independent, with its Experiences intact. */
export function detachCharacterForDeletion(characterId: number) {
  const link = characterLink(characterId);
  if (!link) return;
  const survivorId = link.real_character_id === characterId ? link.avatar_character_id : link.real_character_id;
  const survivor = one<SheetRow>("SELECT id, sheet_json FROM characters WHERE id = ?", survivorId);
  if (survivor)
    db.prepare("UPDATE characters SET sheet_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
      JSON.stringify(characterSheet(survivor)),
      survivor.id
    );
  db.prepare("DELETE FROM character_links WHERE id = ?").run(link.id);
}
