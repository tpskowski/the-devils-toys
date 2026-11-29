import { coreConditionFields, meterCapacityValue } from "@devils-toys/shared";
import { characterAdmission, characterRules } from "./character-context.js";
import type { CharacterRow } from "./characters.js";
import { all, db } from "./db.js";

export function readCoreParty(roomId: number, system: string) {
  const roster = all<CharacterRow & { pending: string | null }>(
    `SELECT c.*, o.check_id AS pending FROM memberships m
    JOIN characters c ON c.id = m.active_character_id AND c.owner_account_id = m.account_id
    LEFT JOIN core_roulette_outcomes o ON o.character_id = c.id AND o.resolution IS NULL
    WHERE m.room_id = ? AND c.system = ? AND c.creation_json IS NULL ORDER BY c.name, c.id`,
    roomId,
    system
  );
  return roster.flatMap((row) => {
    if (!characterAdmission(row, roomId).allowed) return [];
    const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
    if (sheet["left-for-dead"] === true) return [];
    const rules = characterRules(row, roomId, sheet);
    if (
      rules.context &&
      (rules.context.profile !== "core" ||
        rules.mechanics["recovery-resource"] !== "adrenaline" ||
        rules.mechanics["end-of-hero"] !== "death-roulette")
    )
      return [];
    const definition = rules.sheetDefinition;
    const fields = definition.sections.flatMap(({ fields }) => fields);
    const grit = fields.find(({ key, meter }) => key === "gritLost" && meter?.max === 12);
    if (!grit || meterCapacityValue(grit, definition, sheet) !== undefined) return [];
    return [
      { row, sheet, grit, fields, definition, pending: row.pending, conditions: coreConditionFields(definition) }
    ];
  });
}

export type CorePartyHero = ReturnType<typeof readCoreParty>[number];

export function writeCoreHero(hero: CorePartyHero) {
  db.prepare(
    "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
  ).run(JSON.stringify(hero.sheet), hero.row.id);
}
