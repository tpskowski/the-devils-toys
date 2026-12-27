import { maintenanceBlocked } from "./maintenance.js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "./auth.js";
import { characterSheet } from "./character-links.js";
import { characterRules } from "./character-context.js";
import { findAccessibleCharacter, updateCharacter } from "./characters.js";
import { rulesMarkdown, systemOrThrow } from "./systems.js";
import { db, one } from "./db.js";
import { dccCurrentLevel, dccLuckyWeaponTypes, usesDccArcanePicker, type DccStudyCheck } from "@devils-toys/shared";
import { characterItemsFor } from "./character-items.js";
import { advanceDcc } from "./dcc-level.js";
import { presentDice, withRoomDice } from "./dice-3d.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { throwMercurialDice } from "./dcc-mercurial-dice.js";
import { rollDice, type DiceResult } from "./dice.js";

const choices = z
  .object({
    class: z.string().min(1).max(160),
    alignment: z.string().min(1).max(160),
    ancestry: z.string().min(1).max(160).optional(),
    currentLevel: z.number().int().min(1).max(100).optional(),
    survivor: z.boolean().optional(),
    hpRoll: z.number().int().positive().optional(),
    luckyWeapon: z.string().trim().max(100).optional(),
    title: z.string().trim().max(160).optional(),
    luckySpell: z.string().trim().max(160).optional(),
    deity: z.string().max(160).optional(),
    learnedForms: z.record(z.string().max(160), z.string().trim().max(160)).optional(),
    wizardStarting: z.array(z.string().min(1).max(160)).max(20).optional(),
    divineGrants: z.array(z.string().trim().min(1).max(160)).max(20).optional(),
    divineGrantsByLevel: z
      .array(z.array(z.string().trim().min(1).max(160)).max(20))
      .max(5)
      .optional(),
    seed: z.string().regex(/^[a-f0-9]{32}$/)
  })
  .strict();
const request = z
  .object({
    choices,
    rollMercurial: z.boolean().optional(),
    studySpell: z.object({ name: z.string().min(1).max(160), rank: z.number().int().min(1).max(5) }).optional(),
    confirm: z.string().length(64).optional()
  })
  .strict();
const secret = randomBytes(32);

// Recalculate exactly the dice shown in the review, including spells and languages.
// A new process invalidates outstanding reviews. No drafts or dice are saved on preview.
function roller(seed: string, key: string | Buffer = secret) {
  let count = 0;
  return (sides: number) => {
    let n: number;
    do {
      n = createHmac("sha256", key)
        .update(seed + ":" + count++)
        .digest()
        .readUInt32BE();
    } while (n >= Math.floor(0x100000000 / sides) * sides);
    return (n % sides) + 1;
  };
}

export const dccLevelRouter = Router();
function savedHp(character: number, level: number, sides: number) {
  return one<{ result: number }>(
    "SELECT result FROM dcc_hp_rolls WHERE character_id = ? AND current_level = ? AND sides = ?",
    character,
    level,
    sides
  )?.result;
}

const hpRoute = "/rooms/:roomId/characters/:characterId/level-up/hp-roll";
dccLevelRouter.get(hpRoute, requireAuth, (req: AuthedRequest, res) => {
  const character = Number(req.params.characterId);
  const access = findAccessibleCharacter(req.account!.id, Number(req.params.roomId), character);
  if (!access) return res.status(404).json({ error: "Character unavailable." });
  res.json(
    db.prepare("SELECT current_level AS level, sides, result FROM dcc_hp_rolls WHERE character_id = ?").all(character)
  );
});
dccLevelRouter.post(hpRoute, requireAuth, async (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId);
  const account = req.account!.id;
  const access = findAccessibleCharacter(account, room, Number(req.params.characterId));
  const rules = access && systemOrThrow(access.row.system).dccAdvancement;
  if (!access || !rules) return res.status(404).json({ error: "Character advancement is unavailable." });
  const cls = z.string().min(1).max(160).safeParse(req.body?.class);
  if (!cls.success || !Object.hasOwn(rules.classes, cls.data))
    return res.status(400).json({ error: "Choose a class before rolling hit points." });
  const level = dccCurrentLevel(characterSheet(access.row)) ?? req.body?.currentLevel;
  if (!Number.isInteger(level) || level < 0 || level >= rules.xp.length)
    return res.status(400).json({ error: "Choose the current level before rolling hit points." });
  const sides = rules.classes[cls.data].hitDie;
  const existing = savedHp(access.row.id, level, sides);
  if (existing !== undefined) return res.json({ hpRoll: existing, diceAnimations: [] });
  const expression = "1d" + sides;
  const roll = await withRoomDice(room, account, () => rollDice(expression));
  if (maintenanceBlocked(req, res)) return;
  const inserted = db
    .prepare(
      "INSERT INTO dcc_hp_rolls (character_id, current_level, sides, result) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING"
    )
    .run(access.row.id, level, sides, roll.total);
  if (!inserted.changes) return res.json({ hpRoll: savedHp(access.row.id, level, sides), diceAnimations: [] });
  res.json({
    hpRoll: roll.total,
    diceAnimations: presentDice(
      room,
      account,
      roll,
      "roller",
      "HP roll Â· " + expression,
      undefined,
      level === 0 ? `promotion-hp:${access.row.id}` : undefined
    )
  });
});

dccLevelRouter.post("/rooms/:roomId/characters/:characterId/level-up", requireAuth, async (req: AuthedRequest, res) => {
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
    return res.status(409).json({ error: "Choose this characterâ€™s starting alignment before advancing." });
  // Check the review against the original sheet before eligibility, including a second
  // click after a successful promotion. The same-second SQLite timestamp is insufficient.
  const level = dccCurrentLevel(sheet) ?? choices.currentLevel;
  const checks =
    usesDccArcanePicker(choices.class, rules) && level
      ? (db
          .prepare(
            "SELECT name, rank, die, modifier FROM dcc_wizard_studies WHERE character_id = ? AND current_level = ? ORDER BY rowid"
          )
          .all(character, level) as unknown as DccStudyCheck[])
      : [];
  const readMercurial = () =>
    db
      .prepare(
        "SELECT die_key, value FROM dcc_mercurial_dice WHERE character_id = ? AND current_level = ? ORDER BY die_key"
      )
      .all(character, level ?? -1) as unknown as { die_key: string; value: number }[];
  const saved = new Map(readMercurial().map((row) => [row.die_key, row.value]));
  const fingerprint = () =>
    createHmac("sha256", secret)
      .update(
        JSON.stringify([
          room,
          character,
          account,
          sheet,
          rules,
          choices,
          checks,
          readMercurial(),
          accessible.row.rule_context_json
        ])
      )
      .digest("hex");
  if (confirm && fingerprint() !== confirm)
    return res.status(409).json({ error: "The sheet or rules changed. Close and review the current character." });
  try {
    const currentLevel = dccCurrentLevel(sheet) ?? choices.currentLevel;
    const lockedHp =
      currentLevel === undefined ? undefined : savedHp(character, currentLevel, rules.classes[choices.class].hitDie);
    if (lockedHp !== undefined && choices.hpRoll !== lockedHp)
      throw new Error("Use the recorded HP roll for this level.");
    const target = sheet.dccBuildLevel;
    if (
      target !== undefined &&
      !((target === 1 || target === 2) && currentLevel !== undefined && currentLevel < target)
    )
      throw new Error("Finish character creation before advancing.");
    const pending = new Map<string, number>();
    const throwing = input.data.rollMercurial && !confirm && !input.data.studySpell;
    const rolls: DiceResult[] = [];
    let roll = roller(character + ":" + choices.seed);
    const calculate = () => {
      roll = roller(character + ":" + choices.seed);
      return advanceDcc(
        rules,
        sheet,
        choices,
        accessible.context.role === "gm",
        roll,
        currentLevel && rules.classes[choices.class].rows[currentLevel]?.divineSpells
          ? rulesMarkdown(accessible.row.system, "player", roomSystemConfiguration(room)?.resolved.configuration)
          : "",
        checks,
        (key) => {
          const fallback = roller(JSON.stringify([accessible.row.system, character, level, key]), "dcc-wizard");
          if (!key.startsWith("mercurial:") && !key.startsWith("mercurial-extra:")) return fallback;
          let index = 0;
          return (sides) => {
            const id = JSON.stringify([key, sides, index++]);
            const value = saved.get(id);
            if (value !== undefined) return value;
            if (!throwing) return fallback(sides);
            pending.set(id, sides);
            // Follow-up dice depend on the settled parent. Discover them on the next pass.
            return Math.ceil(sides / 2);
          };
        }
      );
    };
    let advancement = calculate();
    while (pending.size) {
      const batch = await throwMercurialDice(room, account, pending);
      if (maintenanceBlocked(req, res)) return;
      pending.clear();
      const latest = findAccessibleCharacter(account, room, character);
      if (!latest || latest.row.sheet_json !== accessible.row.sheet_json)
        throw new Error("The character changed while rolling. Reopen the level-up review.");
      const insert = db.prepare(
        "INSERT OR IGNORE INTO dcc_mercurial_dice (character_id,current_level,die_key,value) VALUES (?,?,?,?)"
      );
      let inserted = 0;
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const [key, value] of batch.values) inserted += Number(insert.run(character, level!, key, value).changes);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      if (inserted === batch.values.size) rolls.push(...batch.rolls);
      for (const row of readMercurial()) saved.set(row.die_key, row.value);
      advancement = calculate();
    }
    const attempt = input.data.studySpell;
    if (attempt) {
      if (characterRules(accessible.row, room, { ...sheet, ...advancement.patch }).missingModules.length)
        return res.status(409).json({ error: "This class is unavailable in the room." });
      if (confirm || !level || !advancement.wizard)
        throw new Error("Study requires an advancing caster with spell study.");
      if (!checks.some((c) => c.name === attempt.name && c.rank === attempt.rank)) {
        if (!advancement.wizard.remaining || !advancement.wizard.options[attempt.rank - 1]?.includes(attempt.name))
          throw new Error("Choose an available spell within the character’s spell capacity.");
        const die = await withRoomDice(room, account, () => rollDice("1d" + (rules.play?.spells.studySides ?? 20)));
        if (maintenanceBlocked(req, res)) return;
        const latest = findAccessibleCharacter(account, room, character);
        if (!latest || JSON.stringify(characterSheet(latest.row)) !== JSON.stringify(sheet))
          return res.status(409).json({ error: "The character changed while rolling. Reopen the level-up review." });
        const recorded = db
          .prepare(
            "SELECT name, rank, die, modifier FROM dcc_wizard_studies WHERE character_id = ? AND current_level = ? ORDER BY rowid"
          )
          .all(character, level) as unknown as DccStudyCheck[];
        if (recorded.length !== checks.length) {
          checks.splice(0, checks.length, ...recorded);
          advancement = calculate();
          if (recorded.some((c) => c.name === attempt.name && c.rank === attempt.rank))
            return res.json(advancement.wizard);
          if (!advancement.wizard?.remaining || !advancement.wizard.options[attempt.rank - 1]?.includes(attempt.name))
            throw new Error("This spell is no longer available to study.");
        }
        const check = { ...attempt, die: die.total, modifier: advancement.wizard!.modifier };
        checks.push(check);
        advancement = calculate();
        db.prepare(
          "INSERT INTO dcc_wizard_studies (character_id,current_level,name,rank,die,modifier) VALUES (?,?,?,?,?,?)"
        ).run(character, level, check.name, check.rank, check.die, check.modifier);
        return res.json({
          ...advancement.wizard,
          diceAnimations: presentDice(room, account, die, "roller", "Learning check · " + check.name)
        });
      }
      return res.json(advancement.wizard);
    }
    const { patch, ...preview } = advancement;
    if (typeof patch.luckyWeapon === "string") {
      const types = dccLuckyWeaponTypes(characterItemsFor(accessible.row.system, room));
      const weapon = types.find((name) => name.toLowerCase() === patch.luckyWeapon?.toString().toLowerCase());
      if (!weapon) throw new Error("Choose a lucky weapon from the weapon types available in this room.");
      patch.luckyWeapon = weapon;
    }
    if (target === 2 && preview.level === 1) patch.xp = rules.xp[1];
    if (target !== undefined && preview.level === target) {
      const dice = rules.classes[choices.class].startingGold;
      if (!dice) throw new Error("This class has no starting gold rule.");
      const rollSum = (count: number, sides: number) =>
        Array.from({ length: count }, () => roll(sides)).reduce((a, b) => a + b, 0);
      let gold = rollSum(dice.count, dice.sides);
      let expression = `${dice.count}d${dice.sides}`;
      if (target === 2) {
        const bonus = dice.levelTwoBonus;
        if (bonus === undefined) throw new Error("This class has no level 2 starting gold rule.");
        gold += typeof bonus === "number" ? bonus : rollSum(bonus.count, bonus.sides) * bonus.multiplier;
        expression +=
          typeof bonus === "number" ? ` + ${bonus}` : ` + (${bonus.count}d${bonus.sides} × ${bonus.multiplier})`;
      }
      const unit = rules.creation.levelOneStart.goldUnit;
      patch.treasure = [gold + " " + unit, sheet.treasure].filter(Boolean).join(" + ");
      preview.notes.push(`Starting gold: ${expression} = ${gold} ${unit}.`);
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
          label: fields.find((f) => f.key === key)?.label ?? (key === "weaponTraining" ? "Trained weapons" : key),
          before: sheet[key] ?? null,
          after
        }));
      return res.json({
        ...preview,
        changes,
        fingerprint: fingerprint(),
        diceAnimations: rolls.flatMap((roll) => presentDice(room, account, roll, "roller", "Mercurial magic"))
      });
    }
    if (preview.wizard?.unresolvedPatron) throw new Error("Choose the spell granted by your patron.");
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
