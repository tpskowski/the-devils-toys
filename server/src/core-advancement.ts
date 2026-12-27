import express from "express";
import { z } from "zod";
import { CORE_MILESTONES, CORE_MILESTONE_LABELS, coreAdvancementChange } from "@devils-toys/shared";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { characterRules, removeIncompatibleActivations } from "./character-context.js";
import { broadcastCharacterChange, findAccessibleCharacter, type CharacterRow } from "./characters.js";
import { publicMessage } from "./chat-messages.js";
import { db, one } from "./db.js";
import { broadcastRoom } from "./realtime.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { systemOrThrow } from "./systems.js";

export const milestoneSchema = z
  .object({ milestone: z.enum(CORE_MILESTONES), label: z.string().trim().min(1).max(120) })
  .strict();
const id = z.string().min(1).max(160);
const swap = z
  .object({ index: z.number().int().nonnegative(), expected: z.string().min(1).max(4096), feat: id })
  .strict();
export const advancementSchema = z
  .object({
    grantId: z.number().int().positive(),
    choice: z.discriminatedUnion("type", [
      z.object({ type: z.literal("advance"), skills: z.array(id).length(2), feat: id }).strict(),
      z
        .object({
          type: z.literal("refine"),
          remove: z.array(id).max(2),
          add: z.array(id).max(2),
          swap: swap.optional()
        })
        .strict(),
      z
        .object({
          type: z.literal("campaign-change"),
          identity: z
            .object({ field: z.enum(["role", "trope"]), value: id })
            .strict()
            .optional(),
          swap: swap.optional()
        })
        .strict()
    ])
  })
  .strict();

function coreAdvancementDefinition(row: CharacterRow, roomId: number) {
  const system = systemOrThrow(row.system);
  const configuration = roomSystemConfiguration(roomId)?.resolved;
  if (!system.coreHeroCreation || row.creation_json || (configuration && configuration.base.id !== "core")) return;
  const rules = characterRules(row, roomId);
  if (
    rules.missingModules.length ||
    (rules.context && (rules.context.profile !== "core" || rules.mechanics["recovery-resource"] !== "adrenaline"))
  )
    return;
  const catalogue = system.entryCatalogues?.find(({ fieldKey }) => fieldKey === "feats")?.options ?? [];
  const feats = system.coreHeroCreation.feats.flatMap(({ catalogueId }) => {
    const feat = catalogue.find(({ id }) => id === catalogueId);
    return feat ? [{ catalogueId, title: feat.title, text: feat.text }] : [];
  });
  return { definition: system.coreHeroCreation, feats, currentContext: rules.context };
}

export const coreAdvancementRouter = express.Router();
coreAdvancementRouter.post(
  "/rooms/:roomId/characters/:characterId/advancement/grant",
  requireAuth,
  (req: AuthedRequest, res) => {
    const input = milestoneSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Choose a milestone and give it a title." });
    const roomId = Number(req.params.roomId);
    const characterId = Number(req.params.characterId);
    const accessible = findAccessibleCharacter(req.account!.id, roomId, characterId);
    if (!accessible || accessible.context.role !== "gm")
      return res.status(403).json({ error: "The Director authorizes Core milestones." });
    if (!coreAdvancementDefinition(accessible.row, roomId))
      return res.status(400).json({ error: "Choose a Core Hero using Adrenaline." });
    const { milestone, label } = input.data;
    const added = db
      .prepare(
        `INSERT INTO core_advancement_grants (room_id, character_id, milestone, label)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`
      )
      .run(roomId, characterId, milestone, label);
    if (!added.changes) {
      const existing = one<{ id: number; result_json: string | null }>(
        "SELECT id, result_json FROM core_advancement_grants WHERE room_id = ? AND character_id = ? AND milestone = ? AND label = ?",
        roomId,
        characterId,
        milestone,
        label
      );
      if (existing && !existing.result_json) return res.json({ grantId: existing.id });
      return res.status(409).json({
        error: existing ? "This Hero already used that milestone." : "This Hero already has a pending milestone."
      });
    }
    broadcastCharacterChange(accessible.row);
    res.status(201).json({ grantId: Number(added.lastInsertRowid) });
  }
);

coreAdvancementRouter.post(
  "/rooms/:roomId/characters/:characterId/advancement",
  requireAuth,
  (req: AuthedRequest, res) => {
    const input = advancementSchema.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Complete the advancement choices." });
    const roomId = Number(req.params.roomId);
    const characterId = Number(req.params.characterId);
    const accountId = req.account!.id;
    const { grantId, choice } = input.data;
    db.exec("BEGIN IMMEDIATE");
    try {
      const accessible = findAccessibleCharacter(accountId, roomId, characterId);
      if (!accessible || accessible.row.owner_account_id !== accountId) {
        db.exec("ROLLBACK");
        return res.status(403).json({ error: "Only the Hero’s player can apply their advancement choices." });
      }
      const { row } = accessible;
      const grant = one<{
        milestone: (typeof CORE_MILESTONES)[number];
        label: string;
        applied_by: number | null;
        choice_json: string | null;
        result_json: string | null;
      }>(
        "SELECT * FROM core_advancement_grants WHERE id = ? AND character_id = ? AND room_id = ?",
        grantId,
        characterId,
        roomId
      );
      if (!grant || grant.result_json) {
        db.exec("ROLLBACK");
        if (grant?.result_json && grant.applied_by === accountId && grant.choice_json === JSON.stringify(choice))
          return res.json(JSON.parse(grant.result_json));
        return res.status(409).json({ error: "This Core milestone is no longer available." });
      }
      const available = coreAdvancementDefinition(row, roomId);
      if (!available) {
        db.exec("ROLLBACK");
        return res.status(400).json({ error: "Choose a Core Hero using Adrenaline." });
      }
      const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
      let change: ReturnType<typeof coreAdvancementChange>;
      try {
        change = coreAdvancementChange(available.definition, sheet, grant.milestone, choice, available.feats);
        const resultRules = characterRules(row, roomId, { ...sheet, ...change.patch }, available.currentContext);
        if (resultRules.missingModules.length) throw new Error("The selected rules must be enabled in this room.");
      } catch (error) {
        db.exec("ROLLBACK");
        return res.status(400).json({ error: (error as Error).message });
      }
      const sheetJson = JSON.stringify({ ...sheet, ...change.patch });
      db.prepare(
        "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
      ).run(sheetJson, characterId);
      removeIncompatibleActivations({ ...row, sheet_json: sheetJson });
      const text = `${row.name} ${choice.type === "advance" ? "advanced" : "resolved their Hero choices"}.`;
      const detail = [`${CORE_MILESTONE_LABELS[grant.milestone]}: ${grant.label}`, ...change.summary].join(" · ");
      const posted = db
        .prepare("INSERT INTO messages (room_id, account_id, kind, body, detail) VALUES (?, ?, 'system', ?, ?)")
        .run(roomId, accountId, text, detail);
      const message = publicMessage(
        one<Parameters<typeof publicMessage>[0]>(
          `SELECT m.id, m.room_id, m.account_id, a.username, m.kind, m.body, m.detail, m.created_at
       FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
          Number(posted.lastInsertRowid)
        )!
      );
      const result = { message };
      db.prepare(
        "UPDATE core_advancement_grants SET applied_by = ?, choice_json = ?, result_json = ? WHERE id = ?"
      ).run(accountId, JSON.stringify(choice), JSON.stringify(result), grantId);
      db.exec("COMMIT");
      broadcastCharacterChange(row);
      broadcastRoom(roomId, { type: "message", message });
      res.status(201).json(result);
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
);
