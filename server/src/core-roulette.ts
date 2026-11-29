import { randomInt } from "node:crypto";
import express from "express";
import { z } from "zod";
import { coreResourceCounts, type ChatMessage, type CoreRoulettePending } from "@devils-toys/shared";
import { requireAuth, roomRole, type AuthedRequest } from "./auth.js";
import { characterRules } from "./character-context.js";
import { broadcastCharacterChange, findAccessibleCharacter, type CharacterRow } from "./characters.js";
import { all, db, one } from "./db.js";
import { roomDisplayName } from "./display-name.js";
import { broadcastRoom } from "./realtime.js";
import { isCoreCombatRoom } from "./core-combat.js";
import { coreHeatStatus, raiseCoreHeat, readCoreMission } from "./core-heat.js";

interface RouletteOutcome {
  check_id: string;
  character_id: number;
  bullets: number;
  heat_bullets: number;
  resolution: "rescued" | "left-for-dead" | null;
  resolved_by: number | null;
  result_json: string | null;
}

function eligibleRescuer(roomId: number, accountId: number) {
  const row = one<CharacterRow>(
    `SELECT c.* FROM memberships m JOIN characters c ON c.id = m.active_character_id
     WHERE m.room_id = ? AND m.account_id = ? AND c.owner_account_id = ? AND c.system = 'outgunned' AND c.creation_json IS NULL`,
    roomId,
    accountId,
    accountId
  );
  if (!row) return;
  const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
  const rules = characterRules(row, roomId, sheet);
  if (
    (rules.context && rules.context.profile !== "core") ||
    rules.missingModules.length ||
    sheet["left-for-dead"] === true
  )
    return;
  if (one("SELECT 1 FROM core_roulette_outcomes WHERE character_id = ? AND resolution IS NULL", row.id)) return;
  const { spotlight } = coreResourceCounts(rules.sheetDefinition, sheet);
  if (spotlight) return { row, sheet, spotlight };
}

class ResolutionError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export const coreRouletteRouter = express.Router();
coreRouletteRouter.get("/rooms/:roomId/roulette", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const accountId = req.account!.id;
  const role = roomRole(accountId, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const records = all<RouletteOutcome & { message_id: number | null }>(
    `SELECT r.*, m.message_id FROM core_roulette_outcomes r
     LEFT JOIN meter_checks m ON m.request_id = r.check_id
     WHERE r.room_id = ? AND r.resolution IS NULL`,
    roomId
  );
  const rescuer = records.length ? eligibleRescuer(roomId, accountId) : undefined;
  const rescuers =
    role === "gm" && records.length
      ? all<{ account_id: number }>(
          "SELECT account_id FROM memberships WHERE room_id = ? AND active_character_id IS NOT NULL",
          roomId
        )
          .flatMap(({ account_id }) => {
            const hero = eligibleRescuer(roomId, account_id);
            return hero ? [{ characterId: hero.row.id, name: hero.row.name }] : [];
          })
          .sort((first, second) => first.name.localeCompare(second.name) || first.characterId - second.characterId)
      : undefined;
  const pending: CoreRoulettePending[] = records.map((record) => ({
    checkId: record.check_id,
    characterId: record.character_id,
    messageId: record.message_id ?? undefined,
    rescuerName: rescuer && rescuer.row.id !== record.character_id ? rescuer.row.name : undefined,
    rescuers: rescuers?.filter(({ characterId }) => characterId !== record.character_id)
  }));
  res.json({ pending });
});

const resolutionInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rescued"), rescuerCharacterId: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal("left-for-dead") }).strict()
]);
coreRouletteRouter.post("/rooms/:roomId/roulette/:checkId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const accountId = req.account!.id;
  const role = roomRole(accountId, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const input = resolutionInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose how to resolve Death Roulette." });
  const { action } = input.data;
  if (action === "left-for-dead" && role !== "gm")
    return res.status(403).json({ error: "The Director resolves an unrescued Death Roulette result." });
  if (action === "rescued" && input.data.rescuerCharacterId !== undefined && role !== "gm")
    return res.status(403).json({ error: "Only the Director can choose another Hero to spend a Spotlight." });
  const checkId = String(req.params.checkId);
  db.exec("BEGIN IMMEDIATE");
  try {
    const pending = one<RouletteOutcome>(
      "SELECT * FROM core_roulette_outcomes WHERE check_id = ? AND room_id = ?",
      checkId,
      roomId
    );
    if (!pending) throw new ResolutionError("This Death Roulette check was not found.", 404);
    if (pending.resolution) {
      if (pending.resolution !== action || pending.resolved_by !== accountId || !pending.result_json)
        throw new ResolutionError("This Death Roulette result was already resolved.", 409);
      const saved = JSON.parse(pending.result_json) as {
        message: ChatMessage;
        rescuer?: { characterId: number; accountId: number };
      };
      if (input.data.action === "rescued") {
        const chosenId = input.data.rescuerCharacterId;
        // Older receipts only recorded the message. They can replay an implicit
        // rescue but cannot confirm an explicitly chosen character.
        const differentRescuer =
          chosenId === undefined
            ? saved.rescuer && saved.rescuer.accountId !== accountId
            : saved.rescuer?.characterId !== chosenId;
        if (differentRescuer)
          throw new ResolutionError("This rescue was already resolved with a different or unrecorded Hero.", 409);
      }
      db.exec("ROLLBACK");
      return res.json({ message: saved.message });
    }
    const target = one<CharacterRow>("SELECT * FROM characters WHERE id = ?", pending.character_id)!;
    const targetSheet = JSON.parse(target.sheet_json) as Record<string, unknown>;
    let text = `${target.name} was Left for Dead.`;
    let detail: string | null = null;
    let rescuedBy: CharacterRow | undefined;
    let heatAffected: CharacterRow[] = [];
    const save = db.prepare(
      "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
    );
    if (action === "rescued") {
      const chosenId = input.data.rescuerCharacterId;
      const chosenAccount =
        chosenId === undefined
          ? accountId
          : one<{ account_id: number }>(
              "SELECT account_id FROM memberships WHERE room_id = ? AND active_character_id = ?",
              roomId,
              chosenId
            )?.account_id;
      const rescuer = chosenAccount === undefined ? undefined : eligibleRescuer(roomId, chosenAccount);
      if (!rescuer || rescuer.row.id === target.id || (chosenId !== undefined && rescuer.row.id !== chosenId))
        throw new ResolutionError("Choose an active Core Hero who can spend a Spotlight to save this friend.", 403);
      const currentBullets = pending.bullets + pending.heat_bullets;
      if (targetSheet.lethalBullets !== currentBullets)
        throw new ResolutionError(
          "The failed Hero’s cylinder changed. Restore its recorded bullet count before the rescue.",
          409
        );
      const { spotlight } = coreResourceCounts(
        characterRules(target, roomId, targetSheet).sheetDefinition,
        targetSheet
      );
      if (spotlight === undefined)
        throw new ResolutionError("Correct the failed Hero’s Spotlight track before the rescue.", 409);
      const showdown = coreHeatStatus(roomId, readCoreMission(roomId).group).locked;
      const tails = !showdown && randomInt(2) === 1;
      rescuer.sheet.spotlight = rescuer.spotlight - 1;
      targetSheet.lethalBullets = Math.min(6, currentBullets + 1);
      if (tails) targetSheet.spotlight = Math.min(3, spotlight + 1);
      save.run(JSON.stringify(rescuer.sheet), rescuer.row.id);
      rescuedBy = rescuer.row;
      text = `${rescuer.row.name} spent a Spotlight to save ${target.name}.`;
      const bullet =
        targetSheet.lethalBullets === currentBullets
          ? "Cylinder already full"
          : `Lethal Bullets: ${currentBullets} → ${targetSheet.lethalBullets}`;
      const refund = tails
        ? spotlight === 3
          ? "Tails: the saved Hero’s Spotlight track is full"
          : `Tails: ${target.name} gained 1 Spotlight`
        : "Heads";
      detail = `${bullet} · ${showdown ? "Showdown · Spotlight spent" : refund}`;
    }
    targetSheet["left-for-dead"] = action === "left-for-dead";
    save.run(JSON.stringify(targetSheet), target.id);
    if (action === "left-for-dead" && isCoreCombatRoom(roomId, target.system))
      heatAffected = raiseCoreHeat(roomId, target.system, "loss", { skipUnavailable: true });
    const inserted = db
      .prepare("INSERT INTO messages (room_id, account_id, kind, body, detail) VALUES (?, ?, 'roll', ?, ?)")
      .run(roomId, accountId, text, detail);
    const message = one<ChatMessage>(
      `SELECT m.id, m.room_id AS roomId, m.account_id AS accountId, a.username, m.kind, m.body, m.detail, m.created_at AS createdAt
       FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
      Number(inserted.lastInsertRowid)
    )!;
    message.displayName = roomDisplayName(roomId, accountId, message.username);
    const result = { message };
    const rescuer = rescuedBy && { characterId: rescuedBy.id, accountId: rescuedBy.owner_account_id };
    db.prepare(
      "UPDATE core_roulette_outcomes SET resolution = ?, resolved_by = ?, result_json = ? WHERE check_id = ?"
    ).run(action, accountId, JSON.stringify({ message, rescuer }), checkId);
    db.exec("COMMIT");
    broadcastRoom(roomId, { type: "message", message });
    broadcastCharacterChange(target);
    if (rescuedBy) broadcastCharacterChange(rescuedBy);
    for (const row of heatAffected) broadcastCharacterChange(row);
    if (action === "left-for-dead") {
      broadcastRoom(roomId, { type: "group-updated" });
      broadcastRoom(roomId, { type: "encounters-updated" });
    }
    res.status(201).json(result);
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof ResolutionError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

coreRouletteRouter.post(
  "/rooms/:roomId/characters/:characterId/back-from-the-dead",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = Number(req.params.roomId);
    const accessible = findAccessibleCharacter(req.account!.id, roomId, Number(req.params.characterId));
    if (!accessible) return res.status(404).json({ error: "Character not found." });
    const { row } = accessible;
    const rules = characterRules(row, roomId);
    if (
      row.system !== "outgunned" ||
      row.creation_json !== null ||
      (rules.context && (rules.context.profile !== "core" || rules.mechanics["end-of-hero"] !== "death-roulette"))
    ) {
      return res.status(400).json({ error: "This Hero does not use Core Death Roulette." });
    }
    if (one("SELECT 1 FROM core_roulette_outcomes WHERE character_id = ? AND resolution IS NULL", row.id))
      return res.status(409).json({ error: "Resolve this Hero’s pending Death Roulette first." });
    const updated = db
      .prepare(
        `UPDATE characters SET sheet_json = json_set(sheet_json, '$."left-for-dead"', json('false')),
       updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
     WHERE id = ? AND json_type(sheet_json, '$."left-for-dead"') = 'true'`
      )
      .run(row.id);
    if (updated.changes) {
      broadcastCharacterChange(row);
      broadcastRoom(roomId, { type: "group-updated" });
      broadcastRoom(roomId, { type: "encounters-updated" });
    }
    res.json({ returned: Boolean(updated.changes) });
  }
);
