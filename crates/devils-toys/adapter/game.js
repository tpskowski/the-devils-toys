// The game registry is also used by the remaining compatibility readers.
// Let native transactional installs update that cache before COMMIT, and use
// the existing composition/NPC upgrade rules for affected rooms.
import "../../../server/src/index.js";
import { loadInstalledSystem, forgetSystemContent, unloadSystem } from "../../../server/src/system-registry.js";
import { findSystem, unregisterSystem } from "../../../server/src/systems.js";
import {
  planRoomConfigurationUpgrade,
  applyRoomConfigurationUpgrade
} from "../../../server/src/system-configuration-upgrade.js";

globalThis.planSystemChange = (system) => {
  try {
    return JSON.stringify({ changes: planRoomConfigurationUpgrade(findSystem(system.id), system) });
  } catch (error) {
    return JSON.stringify({ error: error.message });
  }
};
globalThis.refreshSystem = ({ id, changes, remove }) => {
  if (remove) unloadSystem(id);
  else {
    loadInstalledSystem(id);
    if (changes?.length) applyRoomConfigurationUpgrade(changes);
  }
  return "true";
};
globalThis.restoreSystem = ({ id, installed }) => {
  forgetSystemContent(id);
  unregisterSystem(id);
  if (installed) loadInstalledSystem(id);
  return "true";
};

import { groupPageForConfiguration, resolveSystemConfiguration } from "@devils-toys/shared";
import { systemConfigurationSchema } from "../../../server/src/system-schema.js";
import { freeRollForRoom, roomHasSupplements } from "../../../server/src/system-composition.js";
import { sectionsFor } from "../../../server/src/room-config.js";
import { characterIsAdmitted, characterAdmission } from "../../../server/src/character-context.js";
import { detachCharacterForDeletion } from "../../../server/src/character-links.js";
import * as eggs from "../../../server/src/easter-eggs.js";

// Composition and sheet validation share state with the remaining domain
// readers. These functions return data and do not grant access to a room.
globalThis.roomBase = ({ id, configuration }) => {
  try {
    const def = findSystem(id);
    const input = configuration === undefined ? undefined : systemConfigurationSchema.parse(configuration);
    if (!def.composition) {
      if (input) throw new Error("This system does not offer book configuration.");
      return "null";
    }
    const state = resolveSystemConfiguration(def.composition, input);
    groupPageForConfiguration(def, state);
    return JSON.stringify(state.configuration);
  } catch (error) {
    return JSON.stringify({ error: error.issues?.[0]?.message ?? error.message });
  }
};
globalThis.roomBooks = ({ id, room, gm }) => {
  const def = findSystem(id);
  return JSON.stringify({ freeRoll: freeRollForRoom(room, def), hasSupplements: gm && roomHasSupplements(room, def) });
};
globalThis.roomSections = (room) => JSON.stringify(sectionsFor(room));
globalThis.admittedIds = ({ room, ids }) => JSON.stringify(ids.filter((id) => characterIsAdmitted(id, room)));
globalThis.activeAdmission = ({ row, room }) => JSON.stringify(characterAdmission(row, room));
globalThis.detachCharacters = (ids) => {
  ids.forEach((id) => detachCharacterForDeletion(id));
  return "true";
};
globalThis.roomEggs = () =>
  JSON.stringify([
    [eggs.CALENDAR_STRICT_TIME_EGG_ID, eggs.CALENDAR_STRICT_TIME_EGG_MESSAGE],
    [eggs.MAP_NOTATION_ROAD_EGG_ID, eggs.MAP_NOTATION_ROAD_EGG_MESSAGE]
  ]);

import { characterRules, newRoomCharacterRules } from "../../../server/src/character-context.js";
import { characterRuleContextSchema } from "../../../server/src/system-schema.js";
import { characterSheetDefaults } from "../../../server/src/sheet-choices.js";
globalThis.initialCharacter = ({ system, roomId, ruleContext }) => {
  try {
    if (ruleContext && !findSystem(system).composition)
      throw new Error("This system does not offer character rule contexts.");
    const context =
      ruleContext === undefined ? newRoomCharacterRules(system, roomId) : characterRuleContextSchema.parse(ruleContext);
    const rules = characterRules({ id: 0, system, sheet_json: "{}" }, roomId, {}, context);
    if (rules.missingModules.length)
      return JSON.stringify({
        missing: true,
        error: "Enable this character’s required rules in the target room first."
      });
    return JSON.stringify({ sheet: characterSheetDefaults(rules.sheetDefinition), context: rules.context });
  } catch (error) {
    return JSON.stringify({ error: error.issues?.[0]?.message ?? error.message });
  }
};

import { systemForRoom } from "../../../server/src/system-composition.js";
import { publicCharacter } from "../../../server/src/characters.js";
globalThis.composedGroup = (room) => JSON.stringify(systemForRoom(room).groupPage ?? null);
globalThis.describeCharacter = ({ row, room }) => JSON.stringify(publicCharacter(row, room));

import { wikiMentionSpans, plainWikiDirectives } from "@devils-toys/shared";
import { characterItemsFor } from "../../../server/src/character-items.js";
globalThis.wikiSpans = (markdown) => JSON.stringify(wikiMentionSpans(markdown));
globalThis.wikiSearchText = (markdown) => JSON.stringify(plainWikiDirectives(markdown));
globalThis.itemLabels = ({ room, system }) =>
  JSON.stringify(
    Object.values(characterItemsFor(system, room))
      .flat()
      .map(({ id, label }) => [id, label])
  );

import { rollSchema } from "../../../server/src/roll-schema.js";
import { characterSheet } from "../../../server/src/character-links.js";
globalThis.readRollInput = (input) => {
  const result = rollSchema.safeParse(input);
  return JSON.stringify(
    result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Invalid request." }
  );
};
globalThis.rollFields = ({ row, room }) => {
  const sheet = characterSheet(row);
  return JSON.stringify({
    sheet,
    fields: characterRules(row, room, sheet).sheetDefinition.sections.flatMap((s) => s.fields)
  });
};
