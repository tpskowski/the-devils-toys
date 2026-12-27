import { admittedRoomCharacters, discardUnusedPortraits, removeModuleAssets } from "./module-removal.js";
import express from "express";
import { z } from "zod";
import {
  characterEntryChoices,
  groupPageForConfiguration,
  newCharacterRuleContext,
  resolveCharacterContext,
  resolveSystemConfiguration,
  roomSupplementModules,
  type GameSystem,
  type SystemCompositionModule,
  type SystemConfiguration
} from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { all, db, one } from "./db.js";
import { characterDependencies } from "./character-context.js";
import { systemOrThrow } from "./systems.js";
import { systemConfigurationSchema } from "./system-schema.js";
import { broadcastRoom, refreshRoomPresence } from "./realtime.js";
import { supplementCreation } from "./creation-supplements.js";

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
    characterCreation: supplementCreation(
      definition.characterCreation,
      resolved.modules,
      characterEntryChoices(definition, resolved.configuration)
    ),
    characterSheet: sheet,
    dice: resolved.base.dice ?? definition.dice,
    groupPage: groupPageForConfiguration(definition, resolved)
  };
}

/** Include inactive local sheets and unfinished drafts as well as visiting combatants. */
function booksInUse(roomId: number, modules: readonly SystemCompositionModule[]) {
  const protectedIds = modules.filter((module) => module.characterSheet?.protect).map((module) => module.id);
  if (!protectedIds.length) return [];
  const sheets = all<{
    id: number;
    system: string;
    sheet_json: string;
    rule_context_json: string | null;
    creation_json: string | null;
  }>(
    `SELECT c.id, c.system, c.sheet_json, c.rule_context_json, c.creation_json FROM characters c
     JOIN rooms r ON r.id = ? AND c.system = r.system
     WHERE COALESCE(c.pool_room_id, c.origin_room_id) = r.id
     OR EXISTS (SELECT 1 FROM legacy_character_rooms l WHERE l.character_id=c.id AND l.room_id=r.id)
     OR EXISTS (SELECT 1 FROM memberships m WHERE m.active_character_id=c.id AND m.room_id=r.id)
     OR EXISTS (SELECT 1 FROM encounter_combatants ec JOIN encounters e ON e.id=ec.encounter_id
                WHERE ec.character_id=c.id AND e.room_id=r.id)`,
    roomId
  );
  const used = new Set(sheets.flatMap((row) => characterDependencies(row, roomId).requiredModules));
  // Report the book the GM can see, even when only a child mechanic is in use.
  // During removal, modules contains only dependencies the room would lose.
  const locked = new Set(protectedIds.filter((id) => used.has(id)));
  for (let size = -1; size !== locked.size;) {
    size = locked.size;
    for (const module of modules) if (module.requires.some((id) => locked.has(id))) locked.add(module.id);
  }
  return [...locked];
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
    if (removing) {
      const removed = current.resolved.modules.filter((module) => !resolved.moduleIds.includes(module.id));
      const locked = booksInUse(roomId, removed);
      if (locked.length) {
        db.exec("ROLLBACK");
        const names = removed
          .filter((module) => locked.includes(module.id) && module.kind !== "mechanic")
          .map((module) => module.label);
        return {
          error: `Character sheets or unfinished drafts still use ${names.join(", ")}. Update the sheets and finish or revise their drafts first.`,
          status: 409
        };
      }
    }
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
    ...(role === "gm" ? { declaration: definition.composition, booksInUse: booksInUse(roomId, resolved.modules) } : {})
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
