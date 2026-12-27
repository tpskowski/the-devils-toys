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
import { campaignHeading, campaignWikiDirectives } from "../../../server/src/campaign-wiki-mentions.js";
globalThis.campaignHeading = (markdown) => JSON.stringify(campaignHeading(markdown));
globalThis.campaignSpans = ({ markdown, attribute }) => JSON.stringify(campaignWikiDirectives(markdown, attribute));
globalThis.wikiSpans = (markdown) => JSON.stringify(wikiMentionSpans(markdown));
globalThis.wikiSearchText = (markdown) => JSON.stringify(plainWikiDirectives(markdown));
globalThis.itemLabels = ({ room, system }) =>
  JSON.stringify(
    Object.values(characterItemsFor(system, room))
      .flat()
      .map(({ id, label }) => [id, label])
  );

import { rollSchema, keepMatchingSchema, coverInput, protectionInput } from "../../../server/src/roll-schema.js";
globalThis.readRollInput = (input) => {
  const result = rollSchema.safeParse(input);
  return JSON.stringify(
    result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Invalid request." }
  );
};
import { newCharacterInput } from "../../../server/src/characters.js";
import { linkedCharacterInput } from "../../../server/src/character-link-routes.js";
import { creationRollSchema, creationChangeSchema, finishCreationSchema } from "../../../server/src/characters.js";
globalThis.readCreation = ({ action, body }) => {
  const result = { roll: creationRollSchema, creation: creationChangeSchema, finish: finishCreationSchema }[
    action
  ].safeParse(body ?? {});
  return JSON.stringify(
    result.success
      ? { data: result.data }
      : {
          error:
            action === "roll"
              ? "Invalid creation step."
              : action === "finish"
                ? "Invalid finish request."
                : (result.error.issues[0]?.message ?? "Invalid change.")
        }
  );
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
import { roomItemInput } from "../../../server/src/room-items.js";
globalThis.readRoomItemInput = (input) => {
  const result = roomItemInput.safeParse(input);
  return JSON.stringify(
    result.success ? { data: result.data } : { error: result.error.issues[0]?.message ?? "Invalid item." }
  );
};

import {
  groupWriteInput,
  assetWriteInput,
  orderInput,
  obligationSchema,
  sheetWriteSchema
} from "../../../server/src/group.js";
import { planBInput, savedCampaign } from "../../../server/src/core-plan-b.js";
import { coreSupportingInput, supportingSchema } from "../../../server/src/core-supporting.js";
import { advancementSchema, milestoneSchema } from "../../../server/src/core-advancement.js";
import { coreFeatInput, stateSchema as coreFeatState } from "../../../server/src/core-hero-feats.js";
import { timeOutInput } from "../../../server/src/core-time-out.js";
const coreSchemas = {
  cover: coverInput,
  protection: protectionInput,
  keep: keepMatchingSchema,
  timeout: timeOutInput,
  chase: coreChaseInput,
  chases: z.array(chaseScene.nullable().catch(null)),
  feats: coreFeatInput,
  featState: coreFeatState,
  advancement: advancementSchema,
  milestone: milestoneSchema,
  plan: planBInput,
  ledger: z.array(savedCampaign),
  supporting: coreSupportingInput,
  roster: z.array(supportingSchema).max(200)
};
globalThis.coreValidate = ({ kind, value }) => {
  const parsed = coreSchemas[kind].safeParse(value);
  return JSON.stringify(parsed.success ? { data: parsed.data } : { error: parsed.error.issues[0]?.message });
};
import { coreChaseInput, sceneSchema as chaseScene } from "../../../server/src/core-chase.js";
globalThis.groupWrite = ({ kind, body, create }) => {
  const schema = {
    group: groupWriteInput,
    order: orderInput,
    obligations: obligationSchema,
    assets: create ? assetWriteInput : sheetWriteSchema,
    hirelings: sheetWriteSchema
  }[kind];
  const result = schema.safeParse(create ? (body ?? {}) : body);
  if (result.success) return JSON.stringify({ data: result.data });
  const error = {
    order: "Say what to reorder, and in what order.",
    obligations: "Invalid obligation.",
    assets: "Invalid group asset.",
    hirelings: "Invalid hireling.",
    group: "Invalid group data."
  }[kind];
  return JSON.stringify({
    error: create || kind === "obligations" || kind === "order" ? error : (result.error.issues[0]?.message ?? error)
  });
};

import { weaponsInHand, itemRange, classifyItem as classifyWeapon, splitItemLabel } from "@devils-toys/shared";
import {
  combatantAdd,
  combatantPatch,
  initiativeCards,
  encounterCreate,
  encounterEdit
} from "../../../server/src/encounter-schema.js";
globalThis.encounterInput = ({ kind, size, body }) => {
  const schema =
    kind === "cards" ? initiativeCards(size) : { combatantAdd, combatantPatch, encounterCreate, encounterEdit }[kind];
  const result = schema.safeParse(body);
  return JSON.stringify(result.success ? result.data : null);
};
globalThis.encounterHeld = ({ list, sheet }) => JSON.stringify(weaponsInHand(sheet, list));
globalThis.encounterAttack = ({ attacks, bare, weaponRange }) => {
  const { name, spec, trailing } = splitItemLabel(attacks);
  return JSON.stringify(
    spec
      ? classifyWeapon({ name, spec, detail: trailing, weaponRange })
      : { range: itemRange({ name: bare }, weaponRange) }
  );
};

import { attackRequest, checkRequest } from "../../../server/src/dcc-attack-route.js";
globalThis.dccInput = ({ kind, body }) => {
  const parsed = (kind === "check" ? checkRequest : attackRequest).safeParse(body);
  return JSON.stringify(parsed.success ? parsed.data : null);
};

import { levelRequest } from "../../../server/src/dcc-level-route.js";
globalThis.levelInput = (body) => JSON.stringify(levelRequest.safeParse(body).data ?? null);

import { castInput, mercurialInput } from "../../../server/src/dcc-cast-input.js";
globalThis.magicInput = ({ effect, body }) => {
  const parsed = (effect ? mercurialInput : castInput).safeParse(body);
  return JSON.stringify(
    parsed.success ? { data: parsed.data } : { error: parsed.error.issues[0]?.message ?? "Invalid request." }
  );
};
