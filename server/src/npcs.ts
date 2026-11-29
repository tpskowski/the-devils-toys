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

export type CatalogNpc = Partial<Pick<NpcCatalogueEntry, "id" | "statblock">> &
  Pick<NpcCatalogueEntry, "name" | "markdown">;

export function npcCatalog(system: SystemId, configuration?: SystemConfiguration): CatalogNpc[] {
  const metadata = systemOrThrow(system).npcCatalog;
  if (metadata.entries) {
    const composition = systemOrThrow(system).composition;
    const enabled = new Set(composition ? resolveSystemConfiguration(composition, configuration).moduleIds : []);
    return metadata.entries
      .filter((entry) => (entry.requires ?? []).every((id) => enabled.has(id)))
      .map(({ requires: _requires, ...entry }) => entry);
  }
  const lines = systemMarkdown(system, configuration).split("\n");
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

function parseStatblock(json: string | null | undefined) {
  try {
    const parsed: unknown = JSON.parse(json ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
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
  }>(
    "SELECT id, name, notes, statblock_json, revealed, updated_at FROM custom_npcs WHERE room_id = ? AND spawned = 0 ORDER BY name",
    roomId
  ).map((item) => ({
    id: item.id,
    name: item.name,
    notes: item.notes,
    statblock: parseStatblock(item.statblock_json),
    revealed: Boolean(item.revealed),
    updatedAt: item.updated_at
  }));
  res.json({
    catalog: roomNpcCatalog(system, roomId),
    custom,
    portraits: system === "outgunned" && systemOrThrow(system).npcStatblock.fields.some((f) => f.key === "portrait")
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
  const source = one<{ name: string; notes: string; statblock_json: string }>(
    "SELECT name, notes, statblock_json FROM custom_npcs WHERE id = ? AND room_id = ?",
    Number(req.params.npcId),
    roomId
  );
  if (!source) return res.status(404).json({ error: "Custom NPC not found." });
  const name = `${source.name} (copy)`.slice(0, 100);
  const result = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json) VALUES (?, ?, ?, ?, ?)")
    .run(roomId, req.account!.id, name, source.notes, source.statblock_json);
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
  const source = one<{ name: string; notes: string; statblock_json: string }>(
    "SELECT name, notes, statblock_json FROM custom_npcs WHERE id = ? AND room_id = ? AND spawned = 0",
    Number(req.params.npcId),
    roomId
  );
  if (!source) return res.status(404).json({ error: "Custom NPC not found." });
  const systemOf = (id: number) => one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", id)!.system;
  if (systemOf(roomId) !== systemOf(targetId))
    return res.status(409).json({ error: "Both rooms must run the same system." });
  const result = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json) VALUES (?, ?, ?, ?, ?)")
    .run(targetId, req.account!.id, source.name, source.notes, source.statblock_json);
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
  const entry = findCatalogNpc(system, roomId, parsed.data);
  if (!entry) return res.status(404).json({ error: "Built-in bestiary entry not found." });
  const fields = entry.statblock ?? parseNpcStatblock(system, entry.markdown).fields;
  const result = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json) VALUES (?, ?, ?, ?, ?)")
    .run(roomId, req.account!.id, entry.name, entry.markdown, JSON.stringify(fields));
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

npcRouter.delete("/rooms/:roomId/npcs/:npcId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = room(req, res);
  if (!roomId) return;
  const result = db
    .prepare("DELETE FROM custom_npcs WHERE id = ? AND room_id = ?")
    .run(Number(req.params.npcId), roomId);
  if (!result.changes) return res.status(404).json({ error: "Custom NPC not found." });
  broadcastRoom(roomId, { type: "npcs-updated" });
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.status(204).end();
});
