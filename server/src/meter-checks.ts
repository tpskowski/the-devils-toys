import { randomInt } from "node:crypto";
import express from "express";
import { z } from "zod";
import type { ChatMessage, MeterCheckResult } from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { findAccessibleCharacter, broadcastCharacterChange } from "./characters.js";
import { characterRules } from "./character-context.js";
import { broadcastRoom } from "./realtime.js";

const inputSchema = z
  .object({
    fieldKey: z.string().min(1).max(100),
    expectedCount: z.number().int().min(0).max(24),
    requestId: z.string().uuid()
  })
  .strict();
type Input = z.infer<typeof inputSchema>;
class CheckError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export function meterCheckForMessage(id: number): MeterCheckResult | undefined {
  const row = one<{ result_json: string }>("SELECT result_json FROM meter_checks WHERE message_id = ?", id);
  return row ? (JSON.parse(row.result_json) as MeterCheckResult) : undefined;
}
function checkMessage(id: number): ChatMessage {
  const row = one<{ id: number; roomId: number; accountId: number; username: string; body: string; createdAt: string }>(
    `SELECT m.id, m.room_id AS roomId, m.account_id AS accountId, a.username, m.body, m.created_at AS createdAt
     FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
    id
  )!;
  return { ...row, kind: "roll", displayName: row.username, meterCheck: meterCheckForMessage(id) };
}

/** One transaction owns the random result, counter update and durable chat event. */
export function performMeterCheck(accountId: number, roomId: number, characterId: number, input: Input) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const accessible = findAccessibleCharacter(accountId, roomId, characterId);
    if (!accessible) throw new CheckError("You cannot roll for that character.", 403);
    const prior = one<{
      message_id: number;
      account_id: number;
      room_id: number;
      character_id: number;
      field_key: string;
    }>("SELECT * FROM meter_checks WHERE request_id = ?", input.requestId);
    if (prior) {
      if (
        prior.account_id !== accountId ||
        prior.room_id !== roomId ||
        prior.character_id !== characterId ||
        prior.field_key !== input.fieldKey
      )
        throw new CheckError("That check request belongs to another action.", 409);
      const message = checkMessage(prior.message_id);
      db.exec("COMMIT");
      return { message, repeated: true };
    }
    const { row } = accessible;
    const rules = characterRules(row, roomId);
    const field = rules.sheetDefinition.sections
      .flatMap((section) => section.fields)
      .find((field) => field.key === input.fieldKey);
    const meter = field?.meter;
    const check = meter?.check;
    if (!meter || !check || meter.presentation !== "cylinder")
      throw new CheckError("That field has no configured check.", 400);
    const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
    const coreRoulette =
      row.system === "outgunned" &&
      input.fieldKey === "lethalBullets" &&
      (!rules.context || (rules.context.profile === "core" && rules.mechanics["end-of-hero"] === "death-roulette"));
    if (coreRoulette && one("SELECT 1 FROM core_roulette_outcomes WHERE check_id = ?", input.requestId))
      throw new CheckError("That Death Roulette check has already been recorded.", 409);
    if (
      coreRoulette &&
      (sheet["left-for-dead"] === true ||
        one("SELECT 1 FROM core_roulette_outcomes WHERE character_id = ? AND resolution IS NULL", characterId))
    )
      throw new CheckError("Resolve this Hero’s Death Roulette before rolling again.", 409);
    const before = sheet[input.fieldKey];
    if (typeof before !== "number" || !Number.isInteger(before) || before < 0 || before > meter.max)
      throw new CheckError("Correct the counter before rolling this check.", 400);
    if (before !== input.expectedCount)
      throw new CheckError("The bullet count changed. Review it before rolling again.", 409);
    const roll = randomInt(1, check.sides + 1);
    const passed = roll > before;
    const after = passed || !coreRoulette ? Math.min(meter.max, before + 1) : before;
    const result: MeterCheckResult = {
      characterName: row.name,
      label: check.label,
      roll,
      before,
      after,
      maximum: meter.max,
      passed,
      outcome: passed
        ? check.successLabel
        : coreRoulette
          ? "Failed — awaiting rescue or the Director’s decision"
          : check.failureLabel,
      spinSound: meter.spinSound,
      resultSound: passed ? check.successSound : check.failureSound
    };
    if (after !== before) {
      sheet[input.fieldKey] = after;
      db.prepare(
        "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
      ).run(JSON.stringify(sheet), row.id);
    }
    const inserted = db
      .prepare("INSERT INTO messages (room_id, account_id, kind, body) VALUES (?, ?, 'roll', ?)")
      .run(roomId, accountId, `${row.name} — ${check.label}`);
    const messageId = Number(inserted.lastInsertRowid);
    if (coreRoulette && !passed)
      db.prepare(
        "INSERT INTO core_roulette_outcomes (check_id, room_id, character_id, bullets) VALUES (?, ?, ?, ?)"
      ).run(input.requestId, roomId, characterId, before);
    db.prepare(
      "INSERT INTO meter_checks (message_id, request_id, account_id, room_id, character_id, field_key, result_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(messageId, input.requestId, accountId, roomId, characterId, input.fieldKey, JSON.stringify(result));
    const message = checkMessage(messageId);
    db.exec("COMMIT");
    broadcastRoom(roomId, { type: "message", message });
    broadcastCharacterChange(row);
    return { message, repeated: false };
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

export const meterCheckRouter = express.Router();
meterCheckRouter.post("/rooms/:roomId/characters/:characterId/meter-check", requireAuth, (req: AuthedRequest, res) => {
  const input = inputSchema.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid check request." });
  try {
    const result = performMeterCheck(
      req.account!.id,
      Number(req.params.roomId),
      Number(req.params.characterId),
      input.data
    );
    return res.json(result);
  } catch (error) {
    if (error instanceof CheckError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});
