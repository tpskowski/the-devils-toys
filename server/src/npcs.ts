import express from "express";
import { z } from "zod";
import {
  resolveSystemConfiguration,
  type NpcCatalogueEntry,
  type NpcStatblockDefinition,
  type SystemConfiguration,
  type SystemId
} from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth } from "./auth.js";
import { all, db, one } from "./db.js";
import { broadcastRoom } from "./realtime.js";
import { roomAccessRole, roomConfigAccess } from "./room-config-permissions.js";
import { systemMarkdown, systemOrThrow } from "./systems.js";
import { parseNpcStatblock } from "./npc-statblocks.js";
import { roomSystemConfiguration } from "./system-composition.js";

export const npcRouter = express.Router();

/** Encounter instances share a spawned NPC row, independent of the editable template. */
export function spawnedNpcId(
  roomId: number,
  accountId: number,
  name: string,
  notes: string,
  statblockJson: string,
  key: string
) {
  const existing = one<{ id: number }>(
    "SELECT id FROM custom_npcs WHERE room_id = ? AND name = ? AND spawned = 1 AND source_catalog_key = ?",
    roomId,
    name,
    key
  );
  if (existing) return existing.id;
  const result = db
    .prepare(
      "INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, spawned, source_catalog_key) VALUES (?, ?, ?, ?, ?, 1, ?)"
    )
    .run(roomId, accountId, name, notes, statblockJson, key);
  return Number(result.lastInsertRowid);
}

export type CatalogNpc = Partial<Pick<NpcCatalogueEntry, "id" | "statblock">> &
  Pick<NpcCatalogueEntry, "name" | "markdown">;

export function npcCatalog(
  system: SystemId,
  configuration?: SystemConfiguration,
  excludeModules?: ReadonlySet<string>
): CatalogNpc[] {
  const metadata = systemOrThrow(system).npcCatalog;
  const composition = systemOrThrow(system).composition;
  const enabled = new Set(
    composition
      ? resolveSystemConfiguration(composition, configuration).moduleIds.filter((id) => !excludeModules?.has(id))
      : []
  );
  if (metadata.entries) {
    return metadata.entries
      .filter((entry) => (entry.requires ?? []).every((id) => enabled.has(id)))
      .map(({ requires: _requires, ...entry }) => entry);
  }
  const contentIds = excludeModules
    ? composition?.modules.filter((module) => enabled.has(module.id)).flatMap((module) => module.contentModules)
    : undefined;
  const lines = systemMarkdown(system, configuration, contentIds).split("\n");
  const rootIndex = lines.findIndex((line) => {
    const match = /^(#+)\s+(.+?)\s*$/.exec(line);
    return match?.[2].toLocaleLowerCase() === metadata.heading.toLocaleLowerCase();
  });
  if (rootIndex < 0) return [];
  const rootLevel = /^(#+)/.exec(lines[rootIndex])![1].length;
  const entries: { name: string; markdown: string }[] = [];
  for (let index = rootIndex + 1; index < lines.length; index += 1) {
    const heading = /^(#+)\s+(.+?)\s*$/.exec(lines[index]);
    if (heading && heading[1].length <= rootLevel) break;
    if (heading?.[1].length !== metadata.entryLevel || metadata.exclude.includes(heading[2])) continue;
    const body = [lines[index]];
    for (index += 1; index < lines.length; index += 1) {
      const next = /^(#+)\s+/.exec(lines[index]);
      if (next && next[1].length <= metadata.entryLevel) {
        index -= 1;
        break;
      }
      body.push(lines[index]);
    }
    entries.push({ name: heading[2], markdown: body.join("\n").trim() });
  }
  return entries;
}

export function roomNpcCatalog(system: SystemId, roomId: number) {
  return npcCatalog(system, roomSystemConfiguration(roomId)?.resolved.configuration);
}

/** Legacy name requests remain readable only when they identify one entry. */
export function findCatalogNpc(system: SystemId, roomId: number, selection: { id?: string; name?: string }) {
  const entries = roomNpcCatalog(system, roomId);
  if (selection.id !== undefined) return entries.find((entry) => entry.id === selection.id);
  const matches = entries.filter((entry) => entry.name === selection.name);
  return matches.length === 1 ? matches[0] : undefined;
}

export function catalogKey(entry: Pick<CatalogNpc, "id" | "name">) {
  return entry.id ? `id:${entry.id}` : `name:${entry.name}`;
}

export function roomCatalogNpc(system: SystemId, roomId: number, selection: { id?: string; name?: string }) {
  const entry = findCatalogNpc(system, roomId, selection);
  if (!entry) return undefined;
  const key = catalogKey(entry);
  const override = one<{ name: string; notes: string; statblock_json: string }>(
    "SELECT name, notes, statblock_json FROM custom_npcs WHERE room_id = ? AND catalog_key = ?",
    roomId,
    key
  );
  return override
    ? {
        name: override.name,
        markdown: override.notes,
        statblock: parseStatblock(override.statblock_json),
        catalogKey: key
      }
    : { ...entry, catalogKey: key };
}

function parseStatblock(json: string | null | undefined): Record<string, string | number> {
  try {
    const parsed: unknown = JSON.parse(json ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, string | number>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Field errors shared by manual saves and campaign imports. Manual saves
 * reject the statblock, while an import can report and omit individual fields.
 */
export function npcStatblockIssues(statblock: NpcStatblockDefinition, value: Record<string, string | number>) {
  const definitions = new Map(statblock.fields.map((field) => [field.key, field]));
  const issues = new Map<string, string>();
  for (const [key, fieldValue] of Object.entries(value)) {
    const definition = definitions.get(key);
    if (!definition) issues.set(key, "Unknown NPC statblock field.");
    else if (
      key === "portrait" &&
      (typeof fieldValue !== "string" ||
        fieldValue.length > 200000 ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(fieldValue))
    )
      issues.set(key, "Choose a valid NPC portrait.");
    else if (definition.kind === "number" && typeof fieldValue !== "number")
      issues.set(key, `${definition.label} must be a number.`);
    else if (definition.kind === "text" && typeof fieldValue !== "string")
      issues.set(key, `${definition.label} must be text.`);
  }
  return issues;
}

export function validateStatblock(system: SystemId, value: Record<string, string | number>) {
  return npcStatblockIssues(systemOrThrow(system).npcStatblock, value).values().next().value;
}

function room(req: AuthedRequest, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (roomAccessRole(req.account!, roomId) !== "gm") {
    res.status(403).json({ error: "The NPC catalog is reserved for the room GM." });
    return;
  }
  return roomId;
}

/**
 * The player-facing cast is intentionally a separate, narrow read from the
 * GM's NPC catalogue. A name is enough to resolve a reveal; notes and stats
 * remain GM data even after the cast member is revealed.
 */
npcRouter.get("/rooms/:roomId/npcs/revealed", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (!roomAccessRole(req.account!, roomId)) return res.status(404).json({ error: "Room not found." });
  const npcs = all<{ id: number; name: string }>(
    "SELECT id, name FROM custom_npcs WHERE room_id = ? AND revealed = 1 AND spawned = 0 ORDER BY name, id",
    roomId
  );
  res.json({ npcs });
});

npcRouter.get("/rooms/:roomId/npcs", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  // Spawned records are the copies made to put something into a fight. They are
  // listed by the spawned-NPC view, not here beside the entries they came from.
  const custom = all<{
    id: number;
    name: string;
    notes: string;
    statblock_json: string;
    revealed: number;
    updated_at: string;
    catalog_key: string | null;
  }>(
    "SELECT id, name, notes, statblock_json, revealed, updated_at, catalog_key FROM custom_npcs WHERE room_id = ? AND spawned = 0 ORDER BY name",
    roomId
  ).map((item) => ({
    id: item.id,
    name: item.name,
    notes: item.notes,
    statblock: parseStatblock(item.statblock_json),
    revealed: Boolean(item.revealed),
    catalogKey: item.catalog_key,
    updatedAt: item.updated_at
  }));
  const catalog = roomNpcCatalog(system, roomId);
  const available = new Set(catalog.map(catalogKey));
  const customized = new Set(custom.map((npc) => npc.catalogKey));
  const definition = systemOrThrow(system).npcStatblock;
  res.json({
    catalog: catalog
      .filter((entry) => !customized.has(catalogKey(entry)))
      .map((entry) => ({
        ...entry,
        catalogKey: catalogKey(entry),
        statblock: entry.statblock ?? parseNpcStatblock(system, entry.markdown).fields
      })),
    custom: custom.filter((npc) => !npc.catalogKey || available.has(npc.catalogKey)),
    definition,
    portraits: system === "outgunned" && definition.fields.some((f) => f.key === "portrait")
  });
});

/**
 * Every NPC currently standing in an encounter, newest first. These are the live
 * combatants rather than the records behind them, so the same bestiary entry
 * appearing three times is three rows with three hit-point pools.
 */
npcRouter.get("/rooms/:roomId/npcs/spawned", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const spawned = all<{
    id: number;
    name: string;
    hp_current: number | null;
    hp_max: number | null;
    statblock_json: string;
    included: number;
    encounter_id: number;
    encounter_name: string;
    encounter_active: number;
  }>(
    `SELECT c.id, c.name, c.hp_current, c.hp_max, c.statblock_json, c.included,
            e.id AS encounter_id, e.name AS encounter_name, e.active AS encounter_active
       FROM encounter_combatants c
       JOIN encounters e ON e.id = c.encounter_id
      WHERE e.room_id = ? AND c.kind = 'npc'
      ORDER BY e.active DESC, e.name, c.sort_order, c.id`,
    roomId
  ).map((item) => ({
    combatantId: item.id,
    name: item.name,
    hpCurrent: item.hp_current,
    hpMax: item.hp_max,
    statblock: parseStatblock(item.statblock_json),
    included: Boolean(item.included),
    encounterId: item.encounter_id,
    encounterName: item.encounter_name,
    encounterActive: Boolean(item.encounter_active)
  }));
  res.json({ spawned });
});

npcRouter.post("/rooms/:roomId/npcs", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(100),
      notes: z.string().max(10000).default(""),
      statblock: z.record(z.union([z.string(), z.number()])).default({})
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Give the NPC a name and valid notes." });
  const statblockError = validateStatblock(system, parsed.data.statblock);
  if (statblockError) return res.status(400).json({ error: statblockError });
  const result = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json) VALUES (?, ?, ?, ?, ?)")
    .run(roomId, req.account!.id, parsed.data.name, parsed.data.notes, JSON.stringify(parsed.data.statblock));
  broadcastRoom(roomId, { type: "npcs-updated" });
  res.status(201).json({ npc: { id: Number(result.lastInsertRowid), ...parsed.data, revealed: false } });
});

npcRouter.patch("/rooms/:roomId/npcs/:npcId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(100),
      notes: z.string().max(10000),
      statblock: z.record(z.union([z.string(), z.number()])).optional(),
      portrait: z.string().nullable().optional()
    })
    .refine(({ portrait, statblock }) => portrait === undefined || statblock === undefined)
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Give the NPC a name and valid notes." });
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  const { name, notes, statblock, portrait } = parsed.data;
  if (
    portrait !== undefined &&
    (system !== "outgunned" || !systemOrThrow(system).npcStatblock.fields.some(({ key }) => key === "portrait"))
  )
    return res.status(400).json({ error: "This system does not support NPC portraits." });
  const statblockError = statblock
    ? validateStatblock(system, statblock)
    : typeof portrait === "string"
      ? validateStatblock(system, { portrait })
      : undefined;
  if (statblockError) return res.status(400).json({ error: statblockError });
  const result = db
    .prepare(
      `UPDATE custom_npcs SET name = ?, notes = ?,
       statblock_json = COALESCE(?, CASE WHEN ? THEN json_patch(statblock_json, ?) ELSE statblock_json END),
       updated_at = CURRENT_TIMESTAMP WHERE id = ? AND room_id = ?`
    )
    .run(
      name,
      notes,
      statblock ? JSON.stringify(statblock) : null,
      Number(portrait !== undefined),
      JSON.stringify({ portrait }),
      Number(req.params.npcId),
      roomId
    );
  if (!result.changes) return res.status(404).json({ error: "Custom NPC not found." });
  broadcastRoom(roomId, { type: "npcs-updated" });
  res.status(204).end();
});

/** The GM decides whether the room may resolve this NPC's identity. */
npcRouter.post("/rooms/:roomId/npcs/:npcId/reveal", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const parsed = z.object({ revealed: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Say whether this NPC is revealed." });
  const result = db
    .prepare(
      "UPDATE custom_npcs SET revealed = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND room_id = ? AND spawned = 0"
    )
    .run(Number(parsed.data.revealed), Number(req.params.npcId), roomId);
  if (!result.changes) return res.status(404).json({ error: "Custom NPC not found." });
  broadcastRoom(roomId, { type: "npcs-updated" });
  res.status(204).end();
});

npcRouter.post("/rooms/:roomId/npcs/:npcId/clone", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const source = one<{ name: string; notes: string; statblock_json: string; source: string | null }>(
    "SELECT name, notes, statblock_json, COALESCE(catalog_key, source_catalog_key) AS source FROM custom_npcs WHERE id = ? AND room_id = ?",
    Number(req.params.npcId),
    roomId
  );
  if (!source) return res.status(404).json({ error: "Custom NPC not found." });
  const name = `${source.name} (copy)`.slice(0, 100);
  const result = db
    .prepare(
      "INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, source_catalog_key) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(roomId, req.account!.id, name, source.notes, source.statblock_json, source.source);
  broadcastRoom(roomId, { type: "npcs-updated" });
  res.status(201).json({
    npc: {
      id: Number(result.lastInsertRowid),
      name,
      notes: source.notes,
      statblock: parseStatblock(source.statblock_json),
      revealed: false
    }
  });
});

/**
 * Copies an NPC into another room, which is the first write in this application
 * that reaches across two of them. Its whole safety is the double check: the
 * account must be able to configure the room it is reading from *and* the room
 * it is writing to, each judged on its own. Sharing a system is required too,
 * since a statblock is validated against its system's fields and a Cairn NPC
 * dropped into a Monolith room would be a record nothing can read.
 */
npcRouter.post("/rooms/:roomId/npcs/:npcId/copy-to", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const parsed = z.object({ roomId: z.number().int().positive() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a room to copy into." });
  const targetId = parsed.data.roomId;
  if (targetId === roomId) return res.status(400).json({ error: "That is the room it is already in." });
  if (!roomConfigAccess(req.account!, targetId)) return res.status(404).json({ error: "Room not found." });
  const source = one<{ name: string; notes: string; statblock_json: string; source: string | null }>(
    "SELECT name, notes, statblock_json, COALESCE(catalog_key, source_catalog_key) AS source FROM custom_npcs WHERE id = ? AND room_id = ? AND spawned = 0",
    Number(req.params.npcId),
    roomId
  );
  if (!source) return res.status(404).json({ error: "Custom NPC not found." });
  const systemOf = (id: number) => one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", id)!.system;
  if (systemOf(roomId) !== systemOf(targetId))
    return res.status(409).json({ error: "Both rooms must run the same system." });
  if (
    source.source &&
    !roomNpcCatalog(systemOf(targetId), targetId).some((entry) => catalogKey(entry) === source.source)
  )
    return res.status(409).json({ error: "Enable the NPC’s source module in the destination room first." });
  const result = db
    .prepare(
      "INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, source_catalog_key) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(targetId, req.account!.id, source.name, source.notes, source.statblock_json, source.source);
  broadcastRoom(targetId, { type: "npcs-updated" });
  res.status(201).json({
    npc: {
      id: Number(result.lastInsertRowid),
      roomId: targetId,
      name: source.name,
      notes: source.notes,
      statblock: parseStatblock(source.statblock_json),
      revealed: false
    }
  });
});

npcRouter.post("/rooms/:roomId/npcs/from-catalog", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const parsed = z
    .object({ id: z.string().trim().min(1).max(240).optional(), name: z.string().trim().min(1).max(200).optional() })
    .refine((value) => value.id !== undefined || value.name !== undefined)
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a built-in bestiary entry." });
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  const entry = roomCatalogNpc(system, roomId, parsed.data);
  if (!entry) return res.status(404).json({ error: "Built-in bestiary entry not found." });
  const fields = entry.statblock ?? parseNpcStatblock(system, entry.markdown).fields;
  const result = db
    .prepare(
      "INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, source_catalog_key) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(roomId, req.account!.id, entry.name, entry.markdown, JSON.stringify(fields), entry.catalogKey);
  broadcastRoom(roomId, { type: "npcs-updated" });
  res.status(201).json({
    npc: {
      id: Number(result.lastInsertRowid),
      name: entry.name,
      notes: entry.markdown,
      statblock: fields,
      revealed: false,
      parseWarning:
        typeof fields[systemOrThrow(system).npcStatblock.hitPointsKey] !== "number"
          ? "stats could not be read — fill them in"
          : null
    }
  });
});

npcRouter.put("/rooms/:roomId/npcs/catalog/:key", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  const key = req.params.key;
  if (
    typeof key !== "string" ||
    roomNpcCatalog(system, roomId).filter((entry) => catalogKey(entry) === key).length !== 1
  )
    return res.status(404).json({ error: "NPC template not found." });
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(100),
      notes: z.string().max(10000),
      statblock: z.record(z.union([z.string(), z.number()]))
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Give the NPC a name and valid notes." });
  const { name, notes, statblock } = parsed.data;
  const statblockError = validateStatblock(system, statblock);
  if (statblockError) return res.status(400).json({ error: statblockError });
  const saved = db
    .prepare(
      `INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, catalog_key)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(room_id, catalog_key) DO UPDATE SET name = excluded.name, notes = excluded.notes,
       statblock_json = excluded.statblock_json, updated_at = CURRENT_TIMESTAMP
     RETURNING id`
    )
    .get(roomId, req.account!.id, name, notes, JSON.stringify(statblock), key);
  broadcastRoom(roomId, { type: "npcs-updated" });
  res.json({ npc: saved });
});

export function deleteRoomNpc(roomId: number, npcId: number, accountId: number) {
  db.exec("BEGIN IMMEDIATE");
  try {
    // Older campaign imports linked combatants directly to a template override.
    const linked = all<{ name: string; notes: string; statblock_json: string; catalog_key: string }>(
      `SELECT DISTINCT c.name, n.notes, n.statblock_json, n.catalog_key
       FROM custom_npcs n JOIN encounter_combatants c ON c.npc_id = n.id
       WHERE n.room_id = ? AND n.id = ? AND n.catalog_key IS NOT NULL`,
      roomId,
      npcId
    );
    for (const row of linked) {
      const spawned = spawnedNpcId(roomId, accountId, row.name, row.notes, row.statblock_json, row.catalog_key);
      db.prepare("UPDATE encounter_combatants SET npc_id = ? WHERE npc_id = ? AND name = ?").run(
        spawned,
        npcId,
        row.name
      );
    }
    const result = db.prepare("DELETE FROM custom_npcs WHERE id = ? AND room_id = ?").run(npcId, roomId);
    db.exec("COMMIT");
    return result.changes;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

npcRouter.delete("/rooms/:roomId/npcs/:npcId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  if (!deleteRoomNpc(roomId, Number(req.params.npcId), req.account!.id))
    return res.status(404).json({ error: "Custom NPC not found." });
  broadcastRoom(roomId, { type: "npcs-updated" });
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.status(204).end();
});
