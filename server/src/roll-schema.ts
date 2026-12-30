// One validation contract for the TypeScript and Rust roll controllers.
import { checkLabelSchema } from "./system-schema.js";
import { z } from "zod";
import {
  CORE_CAREFREE_WEAPONS,
  CORE_COMBAT_RANGES,
  CORE_DIFFICULTIES,
  CORE_COVER_LEVELS,
  CORE_SUPPORT_ATTRIBUTES
} from "@devils-toys/shared";

const sheetRollSource = z
  .object({
    characterId: z.number().int().positive(),
    field: z.string().min(1).max(120),
    use: z.string().min(1).max(120).optional()
  })
  .strict();

export const rollSchema = z.object({
  expression: z.string().min(1).max(24).optional(),
  sheetRoll: z
    .object({ id: z.string().max(40), characterId: z.number().int().positive() })
    .strict()
    .optional(),
  crewCharacterId: z.number().int().positive().optional(),
  crewApproach: z.enum(["emotions", "swords"]).optional(),
  resultMode: z.enum(["separate", "kh1", "kl1", "dh1", "dl1"]).optional(),
  customDie: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .optional(),
  count: z.number().int().min(1).max(20).optional(),
  private: z.boolean().default(false),
  /** Stricter than private: the room is not even told a roll happened. */
  invisible: z.boolean().default(false),
  matchingPool: z
    .object({
      turn: z.enum(["action", "reaction"]),
      gamble: z.boolean().default(false),
      dangerous: z.boolean().optional(),
      targetId: z.number().int().positive().optional(),
      shootingRisk: z
        .object({
          melee: z.array(z.number().int().positive()).max(32),
          nearby: z.array(z.number().int().positive()).max(32)
        })
        .strict()
        .optional(),
      chaseId: z.string().uuid().optional(),
      chaseActionTurn: z.number().int().positive().optional(),
      chaseSpecialId: z.string().uuid().optional(),
      treatment: z.object({ sceneId: z.string().uuid(), targetId: z.string().uuid() }).strict().optional(),
      heroHealing: z
        .object({
          sceneId: z.string().uuid(),
          targetId: z.number().int().positive(),
          condition: z.string().min(1).max(80)
        })
        .strict()
        .optional(),
      repair: z
        .object({
          sceneId: z.string().uuid(),
          target: z.union([
            z.object({ kind: z.enum(["shared", "personal"]), id: z.number().int().positive() }).strict(),
            z.object({ kind: z.literal("object"), id: z.string().uuid() }).strict()
          ])
        })
        .strict()
        .optional(),
      supporting: z
        .object({ id: z.string().uuid(), attribute: z.enum(CORE_SUPPORT_ATTRIBUTES) })
        .strict()
        .optional(),
      difficulty: z.enum(CORE_DIFFICULTIES).optional(),
      hero: z
        .object({
          id: z.number().int().positive(),
          attribute: z.string().min(1).max(32),
          skill: z.string().min(1).max(32),
          modifier: z.number().int().min(-20).max(20),
          reckless: z.boolean(),
          jamWeapon: z
            .object({
              index: z.number().int().nonnegative(),
              label: z.string().min(1),
              requestId: z.string().uuid()
            })
            .strict()
            .optional(),
          shot: z
            .object({
              index: z.number().int().nonnegative(),
              label: z.string().min(1),
              requestId: z.string().uuid(),
              range: z.enum(CORE_COMBAT_RANGES).optional(),
              carefree: z.enum(CORE_CAREFREE_WEAPONS).optional(),
              fullAutoRange: z.enum(CORE_COMBAT_RANGES).optional(),
              second: z
                .object({ index: z.number().int().nonnegative(), label: z.string().min(1) })
                .strict()
                .optional()
            })
            .strict()
            .optional(),
          coveringFire: z
            .object({
              index: z.number().int().nonnegative(),
              label: z.string().min(1),
              requestId: z.string().uuid(),
              range: z.enum(CORE_COMBAT_RANGES),
              carefree: z.boolean().optional()
            })
            .strict()
            .optional(),
          aimWeapon: z
            .object({
              index: z.number().int().nonnegative(),
              label: z.string().min(1),
              requestId: z.string().uuid()
            })
            .strict()
            .optional(),
          reactionRequestId: z.string().uuid().optional(),
          sacrifice: z
            .object({
              index: z.number().int().nonnegative(),
              label: z.string().min(1),
              requestId: z.string().uuid()
            })
            .strict()
            .optional(),
          adrenaline: z
            .object({
              dice: z.number().int().min(0).max(6),
              clearDistracted: z.boolean(),
              expected: z.number().int().min(0).max(6),
              requestId: z.string().uuid()
            })
            .strict()
            .optional()
        })
        .strict()
        .optional()
    })
    .strict()
    .optional(),
  matchingFollowUp: z
    .object({
      token: z.string().uuid(),
      rollerId: z.number().int().positive().optional(),
      move: z.enum(["reroll", "free-reroll", "all-in"]),
      riskFace: z.number().int().min(1).max(6).optional()
    })
    .strict()
    .optional(),
  save: z
    .object({
      target: z.number().int().min(1).max(20),
      label: z.string().trim().min(1).max(40),
      position: z.enum(["normal", "advantage", "disadvantage"]),
      opposition: z
        .object({
          mode: z.enum(["active", "open"]),
          label: z.string().trim().min(1).max(40),
          target: z.number().int().min(1).max(20),
          netDice: z.number().int().min(-19).max(19),
          source: sheetRollSource.optional()
        })
        .strict()
        .optional(),
      source: sheetRollSource.optional(),
      pool: z
        .object({
          favorable: z.number().int().nonnegative().safe(),
          unfavorable: z.number().int().nonnegative().safe()
        })
        .strict()
        .optional()
    })
    .optional(),
  check: z
    .object({
      difficulty: z.number().int(),
      label: checkLabelSchema
    })
    .optional(),
  /**
   * A weapon's damage as the book writes it. The system decides what that
   * means — Cairn and Monolith count only the highest die of an attack — so
   * the caller sends the notation rather than an expression it worked out.
   */
  attack: z
    .object({
      // Long enough for a holder, a weapon, its die, and what the book says
      // the weapon does: "Captain · Laser Rifle (D8) [thermal]".
      label: z.string().trim().min(1).max(100),
      damage: z.string().trim().min(1).max(24)
    })
    .optional()
});

export const keepMatchingSchema = z
  .object({
    token: z.string().uuid(),
    difficulty: z.enum(CORE_DIFFICULTIES).optional(),
    applyGamble: z.boolean().optional(),
    applyShootingGamble: z.boolean().optional(),
    applyDanger: z.boolean().optional(),
    damageControl: z.number().int().min(0).max(18).optional(),
    applyAttack: z.boolean().optional(),
    attackHitLimit: z.number().int().min(1).max(27).optional(),
    combo: z.number().int().min(1).max(6).optional(),
    punchReload: z.boolean().optional(),
    coverMove: z
      .object({ level: z.enum(CORE_COVER_LEVELS), recipients: z.array(z.number().int().positive()).min(1).max(2) })
      .strict()
      .optional(),
    supportingLoss: z.boolean().optional(),
    protect: z
      .array(z.object({ id: z.string().uuid(), count: z.number().int().min(1).max(2) }).strict())
      .max(27)
      .optional(),
    rollerId: z.number().int().positive().optional(),
    useDefaults: z.boolean().optional()
  })
  .strict();

export const coverInput = z
  .object({
    targetId: z.number().int().positive(),
    recipientId: z.number().int().positive(),
    actionTurn: z.number().int().nonnegative(),
    level: z.enum(CORE_COVER_LEVELS)
  })
  .strict();
export const protectionInput = z.object({ token: z.string().uuid(), request: z.boolean().optional() }).strict();
