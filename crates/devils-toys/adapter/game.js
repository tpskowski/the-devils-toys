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

import { systemConfigurationSchema } from "../../../server/src/system-schema.js";
import { sectionsFor } from "../../../server/src/room-config.js";
import { characterIsAdmitted, characterAdmission } from "../../../server/src/character-context.js";
import * as eggs from "../../../server/src/easter-eggs.js";

globalThis.bookInput = (config) => {
  const result = systemConfigurationSchema.safeParse(config);
  return JSON.stringify(
    result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Invalid book configuration." }
  );
};
globalThis.roomSections = (room) => JSON.stringify(sectionsFor(room));
globalThis.admittedIds = ({ room, ids }) => JSON.stringify(ids.filter((id) => characterIsAdmitted(id, room)));
globalThis.activeAdmission = ({ row, room }) => JSON.stringify(characterAdmission(row, room));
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
globalThis.readRollInput = (input) => {
  const result = rollSchema.safeParse(input);
  return JSON.stringify(
    result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Invalid request." }
  );
};
import { CREATION_NAME_KEY } from "@devils-toys/shared";
import {
  resolveCreationDefinition,
  readCreationDraft,
  creationRatingReview,
  guidedCreationIssues
} from "../../../server/src/character-creation.js";
import { newCharacterInput, prepareCharacterSheet } from "../../../server/src/characters.js";
import { linkedCharacterInput } from "../../../server/src/character-link-routes.js";
globalThis.creationDefinition = ({ system, room }) => JSON.stringify(resolveCreationDefinition(system, room));
globalThis.creationReview = (row) => {
  const definition = findSystem(row.system).characterCreation;
  const creation = readCreationDraft(row.system, row.creation_json) ?? null;
  const target = { ...JSON.parse(row.sheet_json), [CREATION_NAME_KEY]: row.name };
  const ratingReview = creation ? creationRatingReview(definition, creation, target) : {};
  return JSON.stringify({
    creation,
    ...(definition.guidedFinish && { creationIssues: guidedCreationIssues(definition, creation ?? undefined, target) }),
    ...(Object.keys(ratingReview).length ? { ratingReview } : {})
  });
};
globalThis.readNewCharacter = ({ body, link }) => {
  const result = (link ? linkedCharacterInput : newCharacterInput).safeParse(body);
  return JSON.stringify(
    result.success
      ? { data: result.data }
      : {
          error: link
            ? "Choose a name and enabled linked-character mode."
            : (result.error.issues[0]?.message ?? "Invalid character.")
        }
  );
};
globalThis.startingSheet = ({ room, context, data }) => JSON.stringify(prepareCharacterSheet(room, context, data));

import { editCharacterInput, manualCharacterInput } from "../../../server/src/characters.js";
import { z } from "zod";
globalThis.readEdit = (body) => {
  const result = editCharacterInput.safeParse(body);
  return JSON.stringify(
    result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Invalid character." }
  );
};
globalThis.readManual = (body) => JSON.stringify(manualCharacterInput.safeParse(body).data ?? null);
globalThis.badStartLevel = (value) =>
  JSON.stringify(z.union([z.literal(1), z.literal(2)]).safeParse(value).error?.message ?? "Invalid level.");
import { sheetActions } from "../../../server/src/sheet-input.js";
globalThis.readSheetAction = ({ action, body }) => JSON.stringify(sheetActions[action].safeParse(body).data ?? null);
