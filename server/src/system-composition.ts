import { admittedRoomCharacters, discardUnusedPortraits, removeModuleAssets } from "./module-removal.js";
import express from "express";
import { z } from "zod";
import {
  groupPageForConfiguration,
  newCharacterRuleContext,
  resolveCharacterContext,
  resolveSystemConfiguration,
  roomSupplementModules,
  type GameSystem,
  type SystemConfiguration
} from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { db, one } from "./db.js";
import { systemOrThrow } from "./systems.js";
import { systemConfigurationSchema } from "./system-schema.js";
import { broadcastRoom, refreshRoomPresence } from "./realtime.js";

function storedRoomConfiguration(roomId: number) {
  const row = one<{ configuration_json: string; revision: number }>(
    "SELECT configuration_json, revision FROM room_system_configuration WHERE room_id = ?",
    roomId
  );
  return {
    input: row ? systemConfigurationSchema.parse(JSON.parse(row.configuration_json)) : undefined,
    revision: row?.revision ?? 0
  };
}

export function roomHasSupplements(roomId: number, system: GameSystem | undefined) {
  if (!system?.composition || !(system.composition.offerSupplements ?? system.id === "outgunned")) return false;
  const { composition } = system;
  const base = storedRoomConfiguration(roomId).input?.base ?? composition.defaultBase;
  return roomSupplementModules(composition, base).length > 0;
}

export function roomSystemConfiguration(roomId: number) {
  const room = one<{ system: string; archived: number }>("SELECT system, archived FROM rooms WHERE id = ?", roomId);
  if (!room) return undefined;
  const definition = systemOrThrow(room.system);
  if (!definition.composition) return undefined;
  const { input, revision } = storedRoomConfiguration(roomId);
  return {
    definition,
    archived: Boolean(room.archived),
    resolved: resolveSystemConfiguration(definition.composition, input),
    revision
  };
}

export function freeRollForRoom(roomId: number, definition: GameSystem) {
  const state = roomSystemConfiguration(roomId);
  const rules = { ...(state?.resolved.base.dice?.freeRoll ?? definition.dice.freeRoll) };
  for (const module of definition.composition?.modules ?? []) {
    if (!module.freeRoll || !state?.resolved.moduleIds.includes(module.id)) continue;
    Object.assign(rules, module.freeRoll, { sides: { ...rules.sides, ...module.freeRoll.sides } });
  }
  return rules;
}

export function systemForRoom(roomId: number): GameSystem {
  const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
  if (!room) throw new Error("Room not found.");
  const state = roomSystemConfiguration(roomId);
  if (!state) return systemOrThrow(room.system);
  const { definition, resolved } = state;
  const sheet = resolveCharacterContext(
    definition,
    resolved.configuration,
    {},
    newCharacterRuleContext(definition, resolved.configuration)
  ).sheetDefinition;
  return {
    ...definition,
    characterSheet: sheet,
    dice: resolved.base.dice ?? definition.dice,
    groupPage: groupPageForConfiguration(definition, resolved)
  };
}

export function setRoomSystemConfiguration(
  roomId: number,
  configuration: SystemConfiguration,
  revision: number,
  confirmRemoval = false
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const current = roomSystemConfiguration(roomId);
    if (!current) throw new Error("This room does not offer book configuration.");
    if (current.revision !== revision) {
      db.exec("ROLLBACK");
      return { error: "Book configuration changed. Reload before saving.", status: 409 };
    }
    const resolved = resolveSystemConfiguration(
      current.definition.composition!,
      configuration,
      current.resolved.configuration,
      true
    );
    groupPageForConfiguration(current.definition, resolved);
    const removing = current.resolved.moduleIds.some((id) => !resolved.moduleIds.includes(id));
    if (removing && !confirmRemoval)
      throw new Error("Archive the room and confirm permanent removal of its module assets before saving.");
    if (removing && !current.archived) {
      db.exec("ROLLBACK");
      return { error: "Archive this room before disabling a module.", status: 409 };
    }
    const characters = removing ? admittedRoomCharacters(roomId) : [];
    const oldLists = removing ? systemForRoom(roomId).characterSheet.lists : [];
    db.prepare(
      `INSERT INTO room_system_configuration (room_id, configuration_json, revision) VALUES (?, ?, ?)
      ON CONFLICT(room_id) DO UPDATE SET configuration_json = excluded.configuration_json, revision = excluded.revision`
    ).run(roomId, JSON.stringify(resolved.configuration), revision + 1);
    const portraits = removing
      ? removeModuleAssets(roomId, current.definition, current.resolved, resolved, characters)
      : [];
    if (removing) {
      const lists = new Set(systemForRoom(roomId).characterSheet.lists.map((list) => list.key));
      for (const list of oldLists)
        if (!lists.has(list.key))
          db.prepare("DELETE FROM room_items WHERE room_id = ? AND list_key = ?").run(roomId, list.key);
    }
    db.exec("COMMIT");
    if (removing) {
      discardUnusedPortraits(portraits);
      refreshRoomPresence(roomId);
      for (const type of [
        "npcs-updated",
        "encounters-updated",
        "group-updated",
        "items-updated",
        "tags-updated"
      ] as const)
        broadcastRoom(roomId, { type });
    }
    broadcastRoom(roomId, { type: "room-updated" });
    broadcastRoom(roomId, { type: "characters-updated" });
    return { configuration: resolved.configuration, revision: revision + 1 };
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

export const systemCompositionRouter = express.Router();
systemCompositionRouter.get("/rooms/:roomId/system-configuration", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = roomAccessRole(req.account!, roomId);
  if (!role) return res.status(403).json({ error: "Room access required." });
  const state = roomSystemConfiguration(roomId);
  if (!state) return res.status(404).json({ error: "This room does not offer book configuration." });
  const { resolved, revision, definition } = state;
  return res.json({
    configuration: resolved.configuration,
    revision,
    archived: state.archived,
    moduleIds: resolved.moduleIds,
    mechanics: resolved.mechanics,
    characterMechanics: resolved.characterMechanics,
    ...(role === "gm" ? { declaration: definition.composition } : {})
  });
});
systemCompositionRouter.patch("/rooms/:roomId/system-configuration", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomAccessRole(req.account!, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can configure books." });
  const input = z
    .object({
      configuration: systemConfigurationSchema,
      revision: z.number().int().min(0),
      confirmRemoval: z.boolean().optional()
    })
    .strict()
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid book configuration." });
  try {
    const result = setRoomSystemConfiguration(
      roomId,
      input.data.configuration,
      input.data.revision,
      input.data.confirmRemoval
    );
    return "error" in result ? res.status(result.status ?? 400).json(result) : res.json(result);
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
});
