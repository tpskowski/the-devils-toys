import express from "express";
import { z } from "zod";
import {
  rollTableLabel,
  TABLE_ROLL_VISIBILITIES,
  type TableRollResult,
  type TableRollVisibility,
  type SystemId,
  type RollTable
} from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth, roomRole } from "./auth.js";
import { db, one } from "./db.js";
import { availableSets, findSet, tablesForSystem } from "./table-sets.js";
import { rollDice, type DiceResult } from "./dice.js";
import { presentDice, withRoomDice, type DiceAudience } from "./dice-3d.js";
import { roomDisplayName } from "./display-name.js";
import { rowForRoll, rowText } from "./roll-tables.js";
import { broadcastRoom, sendToRoomGms, sendToRoomPlayers } from "./realtime.js";
import { roomSystemConfiguration } from "./system-composition.js";

/** Browsing and rolling on the catalogue from inside a room, for the room's GM. */
export const tableRouter = express.Router();
export const DEFAULT_TABLE_ROLL_NOTICE = "Rolled on a random table";

function gmRoom(req: AuthedRequest, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId) || roomRole(req.account!.id, roomId) !== "gm") {
    res.status(403).json({ error: "Random tables are reserved for the room GM." });
    return;
  }
  return roomId;
}

function rolledMessage(id: number) {
  return one<{
    id: number;
    room_id: number;
    account_id: number;
    username: string;
    character_name: string | null;
    kind: "chat" | "roll" | "system";
    body: string;
    detail: string | null;
    created_at: string;
  }>(
    `SELECT m.id, m.room_id, m.account_id, a.username, c.name AS character_name,
            m.kind, m.body, m.detail, m.created_at
     FROM messages m JOIN accounts a ON a.id = m.account_id
     LEFT JOIN memberships rm ON rm.room_id = m.room_id AND rm.account_id = m.account_id
     LEFT JOIN characters c ON c.id = rm.active_character_id
     WHERE m.id = ?`,
    id
  )!;
}

function publicTableMessage(roomId: number, accountId: number, body: string, detail: string | null) {
  const result = db
    .prepare("INSERT INTO messages (room_id, account_id, kind, body, detail) VALUES (?, ?, 'roll', ?, ?)")
    .run(roomId, accountId, body, detail);
  const row = rolledMessage(Number(result.lastInsertRowid));
  const message = {
    id: row.id,
    roomId: row.room_id,
    accountId: row.account_id,
    username: row.username,
    displayName: roomDisplayName(row.room_id, row.account_id, row.username),
    kind: row.kind,
    body: row.body,
    detail: row.detail ?? undefined,
    createdAt: row.created_at
  };
  return message;
}

function privateTableMessage(
  roomId: number,
  accountId: number,
  label: string,
  rolled: { total: number; detail: string },
  resultText: string,
  visibility: "private" | "invisible",
  headline?: string
) {
  const stored = db
    .prepare("INSERT INTO private_rolls (room_id, account_id, expression, result) VALUES (?, ?, ?, ?)")
    .run(
      roomId,
      accountId,
      label,
      JSON.stringify({
        ...rolled,
        detail: [rolled.detail, resultText].filter(Boolean).join(" · "),
        visibility
      })
    );
  const privateRow = one<{
    id: number;
    room_id: number;
    account_id: number;
    username: string;
    character_name: string | null;
    expression: string;
    result: string;
    created_at: string;
  }>(
    `SELECT pr.id, pr.room_id, pr.account_id, a.username, c.name AS character_name,
            pr.expression, pr.result, pr.created_at
     FROM private_rolls pr JOIN accounts a ON a.id = pr.account_id
     LEFT JOIN memberships rm ON rm.room_id = pr.room_id AND rm.account_id = pr.account_id
     LEFT JOIN characters c ON c.id = rm.active_character_id
     WHERE pr.id = ?`,
    Number(stored.lastInsertRowid)
  )!;
  const result = JSON.parse(privateRow.result) as {
    total: number;
    detail?: string;
    visibility?: "private" | "invisible";
  };
  return {
    id: privateRow.id,
    roomId: privateRow.room_id,
    accountId: privateRow.account_id,
    username: privateRow.username,
    displayName: roomDisplayName(privateRow.room_id, privateRow.account_id, privateRow.username),
    kind: "roll" as const,
    body: headline ?? `${privateRow.expression} → ${result.total}`,
    detail: result.detail,
    private: true,
    rollVisibility: result.visibility ?? "private",
    createdAt: privateRow.created_at
  };
}

export function rollTableSequence(
  set: { id: string; name: string },
  tables: readonly RollTable[],
  first: RollTable,
  visibility: TableRollVisibility,
  modifier = 0,
  random?: () => number
) {
  const sequence: (TableRollResult & { diceResult: DiceResult })[] = [];
  const visited = new Set<string>();
  let table: RollTable | undefined = first;
  while (table && sequence.length < 20 && !visited.has(table.id)) {
    visited.add(table.id);
    const expression = `${table.dice}${sequence.length === 0 && modifier ? `${modifier > 0 ? "+" : ""}${modifier}` : ""}`;
    const rolled = rollDice(expression, random);
    const row = rowForRoll(table, rolled.total);
    sequence.push({
      setId: set.id,
      setName: set.name,
      tableId: table.id,
      tableName: table.name,
      dice: table.dice,
      total: rolled.total,
      detail: rolled.detail,
      diceResult: rolled,
      row,
      text: rowText(table, row),
      visibility
    });
    table = row?.nextTableId ? tables.find((candidate) => candidate.id === row.nextTableId) : undefined;
  }
  return sequence;
}

function sequenceHeadline(sequence: readonly TableRollResult[]) {
  return sequence.map((roll) => `${rollTableLabel(roll.tableName, roll.dice)} → ${roll.total}`).join(" · ");
}

function sequenceText(sequence: readonly TableRollResult[]) {
  return sequence.map((roll) => `${roll.tableName}: ${roll.text || `No entry for ${roll.total}`}`).join(" · ");
}

tableRouter.get("/rooms/:roomId/tables", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  res.json({ sets: availableSets(roomId).map((entry) => entry.set), roomSetId: `system:${system}` });
});

tableRouter.get("/rooms/:roomId/tables/:setId/:tableId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const found = findSet(String(req.params.setId), roomId);
  const table = found?.tables.find((entry) => entry.id === req.params.tableId);
  if (!table) return res.status(404).json({ error: "Table not found." });
  // Where the table sits in its Markdown is the editor's business, not the roller's.
  const { source, ...rest } = table;
  res.json({ table: rest });
});

tableRouter.get("/rooms/:roomId/rules-tables/:setId/:tableId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = Number.isInteger(roomId) ? roomRole(req.account!.id, roomId) : undefined;
  if (!role) return res.status(403).json({ error: "Join this room to read its rules tables." });
  const room = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId);
  if (!room || req.params.setId !== `system:${room.system}`)
    return res.status(404).json({ error: "Rules table not found." });
  const table = tablesForSystem(room.system, roomSystemConfiguration(roomId)?.resolved.configuration).find(
    (entry) => entry.id === req.params.tableId
  );
  if (!table) return res.status(404).json({ error: "Rules table not found." });
  if (role === "player" && (table as { classification?: string }).classification !== "player")
    return res.status(403).json({ error: "That rules table is not available to players." });
  const {
    source: _source,
    classification: _classification,
    ...rest
  } = table as typeof table & {
    classification?: string;
  };
  return res.json({ table: rest });
});

tableRouter.post("/rooms/:roomId/tables/roll", requireAuth, async (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const parsed = z
    .object({
      setId: z.string().min(1).max(80),
      tableId: z.string().min(1).max(200),
      modifier: z.number().int().min(-100).max(100).default(0),
      visibility: z.enum(TABLE_ROLL_VISIBILITIES).default("public")
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a table and how the roll is shared." });
  const found = findSet(parsed.data.setId, roomId);
  const table = found?.tables.find((entry) => entry.id === parsed.data.tableId);
  if (!found || !table) return res.status(404).json({ error: "Table not found." });

  const visibility: TableRollVisibility = parsed.data.visibility;
  const sequence = await withRoomDice(roomId, req.account!.id, () =>
    rollTableSequence(found.set, found.tables, table, visibility, parsed.data.modifier)
  );
  const [roll, ...followUps] = sequence;
  const label = sequence.map((entry) => rollTableLabel(entry.tableName, entry.dice)).join(" → ");
  const headline = sequenceHeadline(sequence);
  const resultText = sequenceText(sequence);
  const rolled = { total: roll.total, detail: sequence.map((entry) => entry.detail).join(" · ") };
  const animate = (audience: DiceAudience) =>
    sequence.flatMap((entry) => presentDice(roomId, req.account!.id, entry.diceResult, audience, entry.tableName));

  if (visibility === "public") {
    const message = privateTableMessage(roomId, req.account!.id, label, rolled, resultText, "private", headline);
    const notice = publicTableMessage(roomId, req.account!.id, DEFAULT_TABLE_ROLL_NOTICE, null);
    sendToRoomGms(roomId, { type: "message", message });
    sendToRoomPlayers(roomId, { type: "message", message: notice });
    return res.status(201).json({ roll, followUps, message, private: true, diceAnimations: animate("roller-and-gms") });
  }
  if (visibility === "reveal") {
    const message = publicTableMessage(roomId, req.account!.id, headline, resultText || rolled.detail);
    broadcastRoom(roomId, { type: "message", message });
    return res.status(201).json({ roll, followUps, message, diceAnimations: animate("room") });
  }

  // Private and invisible rolls stay in the GM's own log; only a private roll
  // tells the room that something was rolled.
  const message = privateTableMessage(roomId, req.account!.id, label, rolled, resultText, visibility, headline);
  if (visibility === "private") {
    const notice = publicTableMessage(roomId, req.account!.id, `Rolled privately on ${table.name}`, null);
    broadcastRoom(roomId, { type: "message", message: notice });
  }
  res.status(201).json({ roll, followUps, message, private: true, diceAnimations: animate("roller") });
});
