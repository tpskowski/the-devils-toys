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
import { pauseRoomAudio } from "../../../server/src/audio.js";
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
globalThis.pauseAudio = (room) => {
  pauseRoomAudio(room);
  return "true";
};
globalThis.roomEggs = () =>
  JSON.stringify([
    [eggs.CALENDAR_STRICT_TIME_EGG_ID, eggs.CALENDAR_STRICT_TIME_EGG_MESSAGE],
    [eggs.MAP_NOTATION_ROAD_EGG_ID, eggs.MAP_NOTATION_ROAD_EGG_MESSAGE]
  ]);
