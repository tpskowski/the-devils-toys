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
