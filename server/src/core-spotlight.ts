import { randomInt } from "node:crypto";
import express from "express";
import { z } from "zod";
import { coreConditionFields, coreResourceCounts, type ChatMessage } from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { characterRules } from "./character-context.js";
import { broadcastCharacterChange, findAccessibleCharacter } from "./characters.js";
import { publicMessage } from "./chat-messages.js";
import { broadcastRoom } from "./realtime.js";
import { coreHeatStatus, readCoreMission } from "./core-heat.js";

const inputSchema = z
  .object({
    requestId: z.string().uuid(),
    expectedSpotlight: z.number().int().min(0).max(3),
    action: z.discriminatedUnion("type", [
      z.object({ type: z.literal("exchange") }).strict(),
      z.object({ type: z.literal("extreme") }).strict(),
      z.object({ type: z.literal("clear-condition"), key: z.string().min(1).max(100) }).strict()
    ])
  })
  .strict();

export const coreSpotlightRouter = express.Router();
coreSpotlightRouter.post("/rooms/:roomId/characters/:characterId/spotlight", requireAuth, (req: AuthedRequest, res) => {
  const input = inputSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a Spotlight action and a valid request." });
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const accountId = req.account!.id;
  const { requestId, expectedSpotlight, action } = input.data;
  const request = JSON.stringify({ characterId, expectedSpotlight, action });
  const accessible = findAccessibleCharacter(accountId, roomId, characterId);
  if (!accessible || accessible.row.owner_account_id !== accountId)
    return res.status(403).json({ error: "Only the Hero’s player can use their Spotlight." });
  const { row } = accessible;
  if (row.system !== "outgunned" || row.creation_json)
    return res.status(400).json({ error: "This action requires a finished Core Hero." });

  db.exec("BEGIN IMMEDIATE");
  try {
    const receipt = one<{ request_json: string; result_json: string }>(
      "SELECT request_json, result_json FROM core_spotlight_actions WHERE room_id = ? AND account_id = ? AND request_id = ?",
      roomId,
      accountId,
      requestId
    );
    if (receipt) {
      db.exec("ROLLBACK");
      if (receipt.request_json !== request)
        return res.status(409).json({ error: "This request was already used for another action." });
      return res.json(JSON.parse(receipt.result_json));
    }
    const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
    const rules = characterRules(row, roomId, sheet);
    if (rules.context && rules.context.profile !== "core") {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "This action requires a Core Hero." });
    }
    const { spotlight, adrenaline } = coreResourceCounts(rules.sheetDefinition, sheet);
    if (spotlight !== expectedSpotlight) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "Spotlight changed. Review the sheet and try again." });
    }
    let text: string;
    let coin: "Heads" | "Tails" | undefined;
    if (action.type === "exchange") {
      if (
        adrenaline !== 6 ||
        spotlight === 3 ||
        (rules.context && rules.mechanics["recovery-resource"] !== "adrenaline")
      ) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "The exchange needs six Adrenaline and room for one more Spotlight." });
      }
      sheet.adrenaline = 0;
      sheet.spotlight = spotlight + 1;
      text = "exchanged 6 Adrenaline for 1 Spotlight";
    } else {
      if (!spotlight) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "This Hero has no Spotlight to spend." });
      }
      if (action.type === "clear-condition") {
        const condition = coreConditionFields(rules.sheetDefinition).find(
          ({ key }) => key === action.key && sheet[key] === true
        );
        if (!condition) {
          db.exec("ROLLBACK");
          return res.status(409).json({ error: "Choose a marked Condition that Spotlight can clear." });
        }
        sheet[condition.key] = false;
        text = `spent a Spotlight to clear ${condition.label}`;
      } else {
        text = "spent a Spotlight for an Extreme Success";
      }
      const showdown = coreHeatStatus(roomId, readCoreMission(roomId).group).locked;
      if (!showdown) coin = randomInt(2) === 0 ? "Heads" : "Tails";
      sheet.spotlight = spotlight - (coin === "Tails" ? 0 : 1);
    }
    const updated = db
      .prepare(
        "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ? AND sheet_json = ? AND owner_account_id = ?"
      )
      .run(JSON.stringify(sheet), characterId, row.sheet_json, accountId);
    if (!updated.changes) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "The Hero’s sheet changed. Review it and try again." });
    }
    const detail =
      coin === "Tails"
        ? "Tails · Regained 1 Spotlight"
        : (coin ?? (action.type === "exchange" ? null : "Showdown · Spotlight spent"));
    const inserted = db
      .prepare("INSERT INTO messages (room_id, account_id, kind, body, detail) VALUES (?, ?, 'roll', ?, ?)")
      .run(roomId, accountId, `${row.name} ${text}.`, detail);
    const message: ChatMessage = publicMessage(
      one<Parameters<typeof publicMessage>[0]>(
        `SELECT m.id, m.room_id, m.account_id, a.username, m.kind, m.body, m.detail, m.created_at
       FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
        Number(inserted.lastInsertRowid)
      )!
    );
    const result = { message, coin };
    db.prepare(
      "INSERT INTO core_spotlight_actions (room_id, account_id, request_id, request_json, result_json) VALUES (?, ?, ?, ?, ?)"
    ).run(roomId, accountId, requestId, request, JSON.stringify(result));
    db.exec("COMMIT");
    broadcastRoom(roomId, { type: "message", message });
    broadcastCharacterChange(row);
    res.status(201).json(result);
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
});
