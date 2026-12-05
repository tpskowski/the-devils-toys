import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { characterSheet } from "./character-links.js";
import { characterRules } from "./character-context.js";
import { findAccessibleCharacter, updateCharacter } from "./characters.js";
import { systemOrThrow } from "./systems.js";
import { advanceDcc } from "./dcc-level.js";
import { presentDice, withRoomDice } from "./dice-3d.js";
import { rollDice } from "./dice.js";

const choices = z
  .object({
    class: z.string().min(1).max(160),
    alignment: z.string().min(1).max(160),
    ancestry: z.string().min(1).max(160).optional(),
    currentLevel: z.number().int().min(1).max(100).optional(),
    survivor: z.boolean(),
    hpRoll: z.number().int().positive().optional(),
    luckyWeapon: z.string().trim().max(100).optional(),
    title: z.string().trim().max(160).optional(),
    luckySpell: z.string().trim().max(160).optional(),
    deity: z.string().max(160).optional(),
    divineGrants: z.array(z.string().trim().min(1).max(160)).max(20).optional(),
    seed: z.string().regex(/^[a-f0-9]{32}$/)
  })
  .strict();
const request = z.object({ choices, confirm: z.string().length(64).optional() }).strict();
const secret = randomBytes(32);

// Recalculate exactly the dice shown in the review, including spells and languages.
// A new process invalidates outstanding reviews. No drafts or dice are saved on preview.
function roller(seed: string) {
  let count = 0;
  return (sides: number) => {
    let n: number;
    do {
      n = createHmac("sha256", secret)
        .update(seed + ":" + count++)
        .digest()
        .readUInt32BE();
    } while (n >= Math.floor(0x100000000 / sides) * sides);
    return (n % sides) + 1;
  };
}

export const dccLevelRouter = Router();
dccLevelRouter.post(
  "/rooms/:roomId/characters/:characterId/level-up/hp-roll",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const room = Number(req.params.roomId);
    const account = req.account!.id;
    const access = findAccessibleCharacter(account, room, Number(req.params.characterId));
    const rules = access && systemOrThrow(access.row.system).dccAdvancement;
    if (!rules) return res.status(404).json({ error: "Character advancement is unavailable." });
    const cls = z.string().min(1).max(160).safeParse(req.body?.class);
    if (!cls.success || !Object.hasOwn(rules.classes, cls.data))
      return res.status(400).json({ error: "Choose a class before rolling hit points." });
    const expression = "1d" + rules.classes[cls.data].hitDie;
    const roll = await withRoomDice(room, account, () => rollDice(expression));
    res.json({
      hpRoll: roll.total,
      diceAnimations: presentDice(room, account, roll, "roller", "HP roll · " + expression)
    });
  }
);

dccLevelRouter.post("/rooms/:roomId/characters/:characterId/level-up", requireAuth, (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId),
    character = Number(req.params.characterId),
    account = req.account!.id;
  const accessible = findAccessibleCharacter(account, room, character);
  const rules = accessible && systemOrThrow(accessible.row.system).dccAdvancement;
  if (!accessible || !rules) return res.status(404).json({ error: "Character advancement is unavailable." });
  const input = request.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid level-up choices." });
  const { choices, confirm } = input.data;
  if (!Object.hasOwn(rules.classes, choices.class)) return res.status(400).json({ error: "Unknown class." });
  if (!Object.hasOwn(rules.creation.alignmentDescriptions, choices.alignment))
    return res.status(400).json({ error: "Unknown alignment." });
  const sheet = characterSheet(accessible.row);
  if (sheet.dccPendingAlignment)
    return res.status(409).json({ error: "Choose this character’s starting alignment before advancing." });
  // Check the review against the original sheet before eligibility, including a second
  // click after a successful promotion. The same-second SQLite timestamp is insufficient.
  const fingerprint = createHmac("sha256", secret)
    .update(JSON.stringify([room, character, account, sheet, rules, choices, accessible.row.rule_context_json]))
    .digest("hex");
  if (confirm && fingerprint !== confirm)
    return res.status(409).json({ error: "The sheet or rules changed. Close and review the current character." });
  try {
    const roll = roller(character + ":" + choices.seed);
    const starting = sheet.dccBuildLevel === 1 && sheet.level === 0;
    const { patch, ...preview } = advanceDcc(rules, sheet, choices, accessible.context.role === "gm", roll);
    if (starting) {
      const dice = rules.classes[choices.class].startingGold;
      if (!dice) throw new Error("This class has no starting gold rule.");
      const gold = Array.from({ length: dice.count }, () => roll(dice.sides)).reduce((a, b) => a + b, 0);
      const unit = rules.creation.levelOneStart.goldUnit;
      patch.treasure = [gold + " " + unit, sheet.treasure].filter(Boolean).join(" + ");
      preview.notes.push(`Starting gold: ${dice.count}d${dice.sides} = ${gold} ${unit}.`);
    } else if (sheet.dccBuildLevel !== undefined) {
      throw new Error("Finish character creation before advancing.");
    }
    const resolved = characterRules(accessible.row, room, { ...sheet, ...patch });
    if (resolved.missingModules.length)
      return res.status(409).json({ error: "This class is unavailable in the room." });
    if (!confirm) {
      const fields = resolved.sheetDefinition.sections.flatMap((s) => s.fields);
      const changes = Object.entries(patch)
        .filter(([k, v]) => JSON.stringify(sheet[k]) !== JSON.stringify(v))
        .map(([key, after]) => ({
          key,
          label: fields.find((f) => f.key === key)?.label ?? key,
          before: sheet[key] ?? null,
          after
        }));
      return res.json({ ...preview, changes, fingerprint });
    }
    const result = updateCharacter(account, room, character, {
      expectedSheetJson: accessible.row.sheet_json,
      sheetPatch: {
        ...patch,
        dccLastAdvancement: {
          id: randomUUID(),
          level: preview.level,
          hpRoll: preview.hpRoll,
          hpGain: preview.hpGain,
          choices
        }
      }
    });
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
});
