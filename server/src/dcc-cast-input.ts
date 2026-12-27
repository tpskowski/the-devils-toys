import { z } from "zod";
export const mercurialInput = z
  .object({
    spell: z.string().trim().min(1).max(200),
    index: z.number().int().nonnegative(),
    draftId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional(),
    sourceId: z.number().int().positive().optional(),
    option: z.number().int().nonnegative(),
    expectedEffect: z.string().max(200).optional(),
    targetBonus: z.number().int().min(-100).max(100).default(0),
    creature: z.string().trim().max(100).default(""),
    lacksSpell: z.boolean().default(false),
    expression: z
      .string()
      .regex(/^\d{0,2}d\d{1,3}([+-]\d{1,2})?$/)
      .default("1d6")
  })
  .strict();
export const castInput = z
  .object({
    spell: z.string().trim().min(1).max(200),
    sides: z.number().int().positive(),
    adjustment: z.number().int().min(-100).max(100),
    target: z.string().trim().min(1).max(160).optional(),
    reverse: z.boolean().default(false),
    draftId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional(),
    karmic: z.record(z.string().regex(/^\d+$/), z.number().int().min(-5).max(5)).optional(),
    burn: z
      .object({
        strength: z.number().int().min(0).max(100),
        agility: z.number().int().min(0).max(100),
        stamina: z.number().int().min(0).max(100)
      })
      .strict()
      .optional()
  })
  .strict();
