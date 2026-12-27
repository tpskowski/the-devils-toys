import { z } from "zod";
import { CORE_MILESTONES } from "@devils-toys/shared";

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
