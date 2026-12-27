import { z } from "zod";
import { dccChecks, trainingOptions, DIE_SIDES_PATTERN } from "@devils-toys/shared";

export const die = z
  .string()
  .regex(new RegExp(`^(?:[1-9]|1[0-9]|20)?d(?:${DIE_SIDES_PATTERN})(?:[+-]\\d{1,2})?$`, "i"));
export const damageValue = z.union([die, z.string().regex(/^\d{1,3}$/)]);
export const attackRequest = z.object({
  itemId: z.string().min(1).max(100).optional(),
  weapon: z.string().trim().min(1).max(500),
  sides: z.number().int(),
  mode: z.enum(["melee", "missile"]),
  adjustment: z.number().int().min(-100).max(100),
  damage: damageValue,
  backstab: z.boolean().default(false),
  mightyDeed: z
    .object({
      name: z.string().trim().min(1).max(160),
      description: z.string().trim().min(1).max(300).optional()
    })
    .strict()
    .optional(),
  sameRound: z.boolean().default(false),
  offhand: z
    .object({
      itemId: z.string().min(1).max(100).optional(),
      weapon: z.string().trim().min(1).max(500),
      sides: z.number().int(),
      damage: damageValue
    })
    .optional(),
  closeRange: z.boolean().default(false),
  ac: z.number().int().min(-100).max(100).optional()
});
export const checkRequest = z.object({
  key: z.enum(dccChecks),
  actionSides: z.number().int().optional(),
  twoHanded: z.boolean().optional(),
  applyArmor: z.boolean().optional(),
  training: z.enum(trainingOptions).optional(),
  adjustment: z.number().int().min(-100).max(100).optional(),
  dc: z.number().int().min(-100).max(100).optional()
});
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
export const levelRequest = z
  .object({
    choices,
    rollMercurial: z.boolean().optional(),
    studySpell: z.object({ name: z.string().min(1).max(160), rank: z.number().int().min(1).max(5) }).optional(),
    confirm: z.string().length(64).optional()
  })
  .strict();
