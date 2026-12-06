import {
  compositionSelection,
  groupPageForConfiguration,
  resolveSystemConfiguration,
  type GameSystem,
  type SystemComposition,
  type SystemConfiguration
} from "@devils-toys/shared";
import { npcCatalog, catalogKey } from "./npcs.js";
import { all, db } from "./db.js";
import { systemConfigurationSchema } from "./system-schema.js";

/** New choices must not silently replace a rule an existing world already used. */
export function configurationAfterSystemUpgrade(
  previous: SystemComposition,
  incoming: SystemComposition,
  input?: SystemConfiguration
) {
  const old = resolveSystemConfiguration(previous, input);
  const selection = compositionSelection(incoming, old.configuration);
  const resolutions = { ...old.configuration.resolutions };
  const offered = new Map<string, Set<string>>();
  for (const module of selection.modules)
    for (const mechanic of module.mechanics ?? []) {
      if (mechanic.scope !== "room") continue;
      const values = offered.get(mechanic.id) ?? new Set<string>();
      values.add(mechanic.variant);
      offered.set(mechanic.id, values);
    }
  for (const [id, values] of offered) {
    if (resolutions[id] !== undefined || values.size < 2) continue;
    const used = old.mechanics[id] ?? old.base.mechanics?.[id] ?? selection.base.mechanics?.[id];
    if (used !== undefined && values.has(used)) resolutions[id] = used;
  }
  const result = resolveSystemConfiguration(incoming, { ...old.configuration, resolutions });
  for (const [id, value] of Object.entries(old.mechanics))
    if (result.mechanics[id] !== value)
      throw new Error(
        `System update would change the existing ${id} rule from ${value}. Retain that variant for existing rooms.`
      );
  return result.configuration;
}

export interface RoomConfigurationUpgrade {
  roomId: number;
  revision: number;
  configuration: SystemConfiguration;
  updateConfiguration: boolean;
  systemId: string;
  removedNpcKeys: string[];
}

/** Validate every affected room before replacing any files or registry state. */
export function planRoomConfigurationUpgrade(previous: GameSystem | undefined, incoming: GameSystem) {
  if (!previous?.composition) return [];
  const rooms = all<{
    id: number;
    name: string;
    archived: number;
    configuration_json: string | null;
    revision: number | null;
  }>(
    `SELECT r.id, r.name, r.archived, c.configuration_json, c.revision FROM rooms r
     LEFT JOIN room_system_configuration c ON c.room_id = r.id WHERE r.system = ?`,
    incoming.id
  );
  if (!incoming.composition && rooms.length)
    throw new Error("System update removes the rules configuration used by existing rooms.");
  const available = new Set(incoming.composition?.modules.map((module) => module.id));
  const configurations = rooms.map((room) => {
    const input = room.configuration_json
      ? systemConfigurationSchema.parse(JSON.parse(room.configuration_json))
      : undefined;
    const before = resolveSystemConfiguration(previous.composition!, input);
    const removed = new Set(before.moduleIds.filter((id) => !available.has(id)));
    return { room, input, before, removed };
  });
  const blocking = configurations.filter(({ room, removed }) => !room.archived && removed.size);
  const actions: string[] = [];
  if (blocking.length)
    actions.push(
      `Archive all rooms using the removed modules before installing this release: ${blocking.map(({ room }) => room.name).join(", ")}.`
    );
  for (const { room, before, removed } of configurations) {
    const books = before.modules.filter(
      (module) => removed.has(module.id) && before.configuration.modules.includes(module.id)
    );
    if (books.length)
      actions.push(
        `In Room Config → Module cleanup for "${room.name}", disable ${books.map((book) => book.label).join(", ")} and confirm removal before retrying the installation.`
      );
  }
  if (actions.length) throw new Error(actions.join(" "));
  return configurations.flatMap(({ room, input, before, removed }): RoomConfigurationUpgrade[] => {
    try {
      const configuration = configurationAfterSystemUpgrade(previous.composition!, incoming.composition!, input);
      groupPageForConfiguration(incoming, resolveSystemConfiguration(incoming.composition!, configuration));
      const updateConfiguration = JSON.stringify(configuration) !== JSON.stringify(before.configuration);
      let removedNpcKeys: string[] = [];
      if (removed.size) {
        const retained = new Set(npcCatalog(previous.id, input, removed).map(catalogKey));
        removedNpcKeys = npcCatalog(previous.id, input)
          .map(catalogKey)
          .filter((key) => !retained.has(key));
      }
      return updateConfiguration || removedNpcKeys.length
        ? [
            {
              roomId: room.id,
              revision: room.revision ?? 0,
              configuration,
              updateConfiguration,
              systemId: incoming.id,
              removedNpcKeys
            }
          ]
        : [];
    } catch (error) {
      throw new Error(`Cannot update rules for room "${room.name}": ${(error as Error).message}`);
    }
  });
}

/** Called inside the install transaction, so file/registration failures undo it too. */
export function applyRoomConfigurationUpgrade(changes: readonly RoomConfigurationUpgrade[]) {
  if (!db.isTransaction) throw new Error("Room rule upgrades require the system installation transaction.");
  for (const change of changes) {
    if (change.updateConfiguration)
      db.prepare(
        `INSERT INTO room_system_configuration (room_id, configuration_json, revision) VALUES (?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET configuration_json = excluded.configuration_json, revision = excluded.revision`
      ).run(change.roomId, JSON.stringify(change.configuration), change.revision + 1);
    if (change.removedNpcKeys.length) {
      // Read the replacement catalogue: a module can hand an NPC off to another book.
      const available = new Set(npcCatalog(change.systemId, change.configuration).map(catalogKey));
      const remove = db.prepare(
        "DELETE FROM custom_npcs WHERE room_id = ? AND (catalog_key = ? OR source_catalog_key = ?)"
      );
      for (const key of change.removedNpcKeys) if (!available.has(key)) remove.run(change.roomId, key, key);
    }
  }
}
