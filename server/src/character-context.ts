import {
  inferredCharacterContext,
  newCharacterRuleContext,
  resolveCharacterContext,
  type CharacterRuleContext
} from "@devils-toys/shared";
import { all, db, one } from "./db.js";
import { systemOrThrow } from "./systems.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { characterRuleContextSchema } from "./system-schema.js";
import { characterLink } from "./character-links.js";
import { readCreationDraft } from "./character-creation.js";

import { hasActiveCharacterRoom } from "./character-room-scope.js";

// Used with c for the character and r for the room being viewed.
const localCharacter = `(COALESCE(c.pool_room_id, c.origin_room_id) = r.id OR (
    c.pool_room_id IS NULL AND c.origin_room_id IS NULL AND (
      EXISTS (SELECT 1 FROM legacy_character_rooms legacy WHERE legacy.character_id = c.id AND legacy.room_id = r.id)
      OR EXISTS (SELECT 1 FROM memberships active WHERE active.room_id = r.id AND active.active_character_id = c.id)
    )
  ))`;

export const roomCharacterScope = `(${localCharacter} OR
  (r.show_other_room_characters = 1 AND ${hasActiveCharacterRoom}))`;

// Bind the viewer's account id. A GM can bring their own visiting sheets, but
// another member's visiting sheet only becomes visible when played here.
export const gmCharacterScope = `(${localCharacter} OR c.owner_account_id = ? OR
  EXISTS (SELECT 1 FROM memberships seated WHERE seated.room_id = r.id AND seated.active_character_id = c.id))`;

interface ContextRow {
  id: number;
  system: string;
  sheet_json: string;
  creation_json?: string | null;
  rule_context_json?: string | null;
}

export function savedRuleContext(row: ContextRow): CharacterRuleContext | undefined {
  return row.rule_context_json ? characterRuleContextSchema.parse(JSON.parse(row.rule_context_json)) : undefined;
}

export function characterRules(
  row: ContextRow,
  roomId: number | undefined,
  sheet = JSON.parse(row.sheet_json) as Record<string, unknown>,
  context = savedRuleContext(row)
) {
  const system = systemOrThrow(row.system);
  const link = characterLink(row.id);
  const mode =
    link?.avatar_character_id === row.id
      ? system.composition?.modes?.find((mode) => mode.id === link.mode_id && mode.moduleId === link.module_id)
      : undefined;
  const lockedResolutions = mode?.choices.find((choice) => choice.id === link?.mode_value)?.characterLink
    ?.characterResolutions;
  const baseContext = context ?? inferredCharacterContext(system, sheet);
  const effectiveContext =
    baseContext && mode
      ? {
          ...baseContext,
          modules: [...baseContext.modules, mode.moduleId],
          resolutions: { ...baseContext.resolutions, ...lockedResolutions }
        }
      : baseContext;
  const resolved = resolveCharacterContext(
    system,
    roomId === undefined ? undefined : roomSystemConfiguration(roomId)?.resolved.configuration,
    sheet,
    effectiveContext
  );
  return { ...resolved, lockedResolutions };
}

/** Admission and book removal must also account for writes a skipped step can restore.
 * Keep them out of the live sheet and never replace an actual choice with a draft value. */
export function characterDependencies(row: ContextRow, roomId: number) {
  const system = systemOrThrow(row.system);
  if (!row.creation_json || !system.composition?.modules.some((module) => module.characterSheet?.protect))
    return characterRules(row, roomId);
  const draft = readCreationDraft(row.system, row.creation_json);
  if (!draft) return characterRules(row, roomId);
  const sheet: Record<string, unknown> = JSON.parse(row.sheet_json);
  const protectedKeys = new Set(
    system.composition.modules.flatMap((module) =>
      module.characterSheet?.protect
        ? (module.characterSheet.sections?.flatMap((section) => section.fields.map(({ key }) => key)) ?? [])
        : []
    )
  );
  const catalogues = new Set(system.entryCatalogues?.map(({ fieldKey }) => fieldKey));
  for (const record of Object.values(draft.steps)) {
    for (const key of record.selectedRatings ?? []) if (protectedKeys.has(key) && !sheet[key]) sheet[key] = true;
    for (const [key, value] of Object.entries(record.applied?.set ?? {}))
      if (protectedKeys.has(key) && !sheet[key]) sheet[key] = value;
    for (const { key, items } of record.applied?.stow ?? []) {
      if (!catalogues.has(key) && !protectedKeys.has(key)) continue;
      sheet[key] = [...(Array.isArray(sheet[key]) ? sheet[key] : []), ...items];
    }
  }
  return characterRules(row, roomId, sheet);
}

export function characterAdmission(row: ContextRow, roomId: number) {
  try {
    const resolved = characterDependencies(row, roomId);
    const link = characterLink(row.id);
    if (link?.avatar_character_id === row.id) {
      const room = roomSystemConfiguration(roomId)?.resolved;
      if (!room?.moduleIds.includes(link.module_id) || room.configuration.modes?.[link.mode_id] !== link.mode_value)
        return {
          allowed: false,
          missingModules: [link.module_id],
          reason: "Enable this avatar’s linked-character play mode before admitting it."
        };
    }
    const byId = new Map(systemOrThrow(row.system).composition?.modules.map((module) => [module.id, module.label]));
    return {
      allowed: !resolved.missingModules.length,
      missingModules: resolved.missingModules,
      reason: resolved.missingModules.length
        ? "Enable the required rules before admitting this character: " +
          resolved.missingModules.map((id) => byId.get(id) ?? id).join(", ") +
          "."
        : undefined
    };
  } catch (error) {
    return { allowed: false, missingModules: [] as string[], reason: (error as Error).message };
  }
}

export function newRoomCharacterRules(system: string, roomId?: number, profile?: string) {
  const definition = systemOrThrow(system);
  const configuration = roomId === undefined ? undefined : roomSystemConfiguration(roomId)?.resolved.configuration;
  return newCharacterRuleContext(definition, configuration, profile);
}

export function characterIsAdmitted(characterId: number, roomId: number) {
  const row = one<ContextRow>(
    `SELECT c.* FROM characters c JOIN rooms r ON r.id = ? AND r.system = c.system WHERE c.id = ? AND ${roomCharacterScope}`,
    roomId,
    characterId
  );
  return Boolean(row && characterAdmission(row, roomId).allowed);
}

export function availableCharacterContexts(roomId: number) {
  const state = roomSystemConfiguration(roomId);
  if (!state) return undefined;
  const { definition, resolved } = state;
  return {
    sheetOptions: resolved.modules.flatMap(({ id, label, characterSheet }) =>
      characterSheet?.addToSheet ? [{ id, label, group: characterSheet.addToSheet }] : []
    ),
    profiles: definition
      .composition!.bases.filter((profile) => {
        const context = newCharacterRuleContext(definition, resolved.configuration, profile.id)!;
        return !resolveCharacterContext(definition, resolved.configuration, {}, context).missingModules.length;
      })
      .map(({ id, label, mechanics }) => ({ id, label, mechanics: mechanics ?? {} })),
    variants: (definition.composition!.mechanicVariants ?? [])
      .filter((variant) => variant.requires.every((id) => resolved.moduleIds.includes(id)))
      .map(({ mechanic, variant }) => ({ mechanic, variant }))
  };
}

/** A changed Role cannot remain active in another room missing its dependencies. */
export function removeIncompatibleActivations(row: ContextRow) {
  const removed: number[] = [];
  for (const membership of all<{ room_id: number }>(
    "SELECT room_id FROM memberships WHERE active_character_id = ?",
    row.id
  )) {
    if (!characterAdmission(row, membership.room_id).allowed) {
      db.prepare("UPDATE memberships SET active_character_id = NULL WHERE room_id = ? AND active_character_id = ?").run(
        membership.room_id,
        row.id
      );
      removed.push(membership.room_id);
    }
  }
  return removed;
}
