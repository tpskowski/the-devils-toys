import express from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { characterLink, characterSheet, missingSharedField } from "./character-links.js";
import { broadcastCharacterChange, findAccessibleCharacter, publicCharacter, type CharacterRow } from "./characters.js";
import { characterRules, newRoomCharacterRules } from "./character-context.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { characterRuleContextSchema } from "./system-schema.js";
import { initialChoiceConflict } from "./class-reservations.js";
import { characterSheetDefaults, refuseSheetChoices } from "./sheet-choices.js";
import { systemOrThrow } from "./systems.js";

export const characterLinkRouter = express.Router();
characterLinkRouter.post(
  "/rooms/:roomId/characters/:characterId/linked-character",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = Number(req.params.roomId);
    const source = findAccessibleCharacter(req.account!.id, roomId, Number(req.params.characterId));
    if (!source) return res.status(404).json({ error: "Character not found." });
    const parsed = z
      .object({
        modeId: z.string().min(1),
        name: z.string().trim().min(1).max(80),
        ruleContext: characterRuleContextSchema.optional(),
        sheet: z
          .record(z.unknown())
          .refine((value) => JSON.stringify(value).length <= 250_000)
          .default({})
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Choose a name and enabled linked-character mode." });
    const selected = roomSystemConfiguration(roomId)?.resolved.characterLinks.find(
      (choice) => choice.modeId === parsed.data.modeId
    );
    if (!selected) return res.status(409).json({ error: "This room does not enable that linked-character play mode." });
    if (characterLink(source.row.id))
      return res.status(409).json({ error: "This character already has a linked sheet." });
    if (source.row.creation_json)
      return res.status(409).json({ error: "Finish character creation before adding a linked sheet." });
    let rules;
    try {
      const context = parsed.data.ruleContext ?? newRoomCharacterRules(source.row.system, roomId)!;
      rules = characterRules({ id: 0, system: source.row.system, sheet_json: "{}" }, roomId, parsed.data.sheet, {
        ...context,
        modules: [...new Set([...context.modules, selected.moduleId])],
        resolutions: { ...context.resolutions, ...selected.characterResolutions }
      });
      if (rules.missingModules.length)
        return res.status(409).json({ error: "Enable this linked character’s required rules first." });
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
    const avatarSheet = { ...characterSheetDefaults(rules.sheetDefinition), ...parsed.data.sheet };
    const error = refuseSheetChoices(rules.sheetDefinition, avatarSheet);
    if (error) return res.status(400).json({ error });
    const realSheet = characterSheet(source.row);
    const reference = systemOrThrow(source.row.system).characterSheet;
    const realDefinition = characterRules(source.row, roomId, realSheet).sheetDefinition;
    const missing =
      missingSharedField(selected.sharedFields, reference, realDefinition) ??
      missingSharedField(selected.sharedFields, reference, rules.sheetDefinition);
    if (missing) return res.status(409).json({ error: `Both sheets must keep the shared field "${missing}".` });
    const shared: Record<string, unknown> = {};
    for (const key of selected.sharedFields) {
      const field = rules.sheetDefinition.sections
        .flatMap((section) => section.fields)
        .find((field) => field.key === key);
      shared[key] = realSheet[key] ?? (field?.kind === "entries" ? [] : "");
      delete realSheet[key];
      delete avatarSheet[key];
    }
    const conflict = initialChoiceConflict(source.row.system, roomId, avatarSheet, parsed.data.sheet);
    if (conflict) return res.status(409).json({ error: conflict });
    db.exec("BEGIN IMMEDIATE");
    let avatarId: number;
    try {
      const result = db
        .prepare(
          `INSERT INTO characters
      (system, owner_account_id, pool_room_id, origin_room_id, created_by, name, sheet_json, rule_context_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          source.row.system,
          source.row.owner_account_id,
          source.row.pool_room_id,
          roomId,
          req.account!.id,
          parsed.data.name,
          JSON.stringify(avatarSheet),
          JSON.stringify(rules.context)
        );
      avatarId = Number(result.lastInsertRowid);
      db.prepare(
        `INSERT INTO character_links
      (real_character_id, avatar_character_id, module_id, mode_id, mode_value, label, shared_fields_json, shared_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        source.row.id,
        avatarId,
        selected.moduleId,
        selected.modeId,
        selected.modeValue,
        selected.label,
        JSON.stringify(selected.sharedFields),
        JSON.stringify(shared)
      );
      db.prepare("UPDATE characters SET sheet_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
        JSON.stringify(realSheet),
        source.row.id
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    const avatar = one<CharacterRow>(
      `SELECT c.*, a.username AS owner_username FROM characters c
    LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
      avatarId
    )!;
    const real = { ...source.row, sheet_json: JSON.stringify(realSheet) };
    broadcastCharacterChange(real);
    res
      .status(201)
      .json({ character: publicCharacter(real, roomId), linkedCharacter: publicCharacter(avatar, roomId) });
  }
);
