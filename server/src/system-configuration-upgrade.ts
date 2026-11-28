import {
  compositionSelection,
  groupPageForConfiguration,
  resolveSystemConfiguration,
  type GameSystem,
  type SystemComposition,
  type SystemConfiguration
} from "@devils-toys/shared";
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
}

/** Validate every affected room before replacing any files or registry state. */
export function planRoomConfigurationUpgrade(previous: GameSystem | undefined, incoming: GameSystem) {
  if (!previous?.composition) return [];
  const rooms = all<{ id: number; name: string; configuration_json: string | null; revision: number | null }>(
    `SELECT r.id, r.name, c.configuration_json, c.revision FROM rooms r
     LEFT JOIN room_system_configuration c ON c.room_id = r.id WHERE r.system = ?`,
    incoming.id
  );
  if (!incoming.composition && rooms.length)
    throw new Error("System update removes the rules configuration used by existing rooms.");
  return rooms.flatMap((room): RoomConfigurationUpgrade[] => {
    const input = room.configuration_json
      ? systemConfigurationSchema.parse(JSON.parse(room.configuration_json))
      : undefined;
    try {
      const configuration = configurationAfterSystemUpgrade(previous.composition!, incoming.composition!, input);
      groupPageForConfiguration(incoming, resolveSystemConfiguration(incoming.composition!, configuration));
      const before = resolveSystemConfiguration(previous.composition!, input).configuration;
      return JSON.stringify(configuration) === JSON.stringify(before)
        ? []
        : [{ roomId: room.id, revision: room.revision ?? 0, configuration }];
    } catch (error) {
      throw new Error(`Cannot update rules for room "${room.name}": ${(error as Error).message}`);
    }
  });
}

/** Called inside the install transaction, so file/registration failures undo it too. */
export function applyRoomConfigurationUpgrade(changes: readonly RoomConfigurationUpgrade[]) {
  if (!db.isTransaction) throw new Error("Room rule upgrades require the system installation transaction.");
  for (const change of changes)
    db.prepare(
      `INSERT INTO room_system_configuration (room_id, configuration_json, revision) VALUES (?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET configuration_json = excluded.configuration_json, revision = excluded.revision`
    ).run(change.roomId, JSON.stringify(change.configuration), change.revision + 1);
}
