import { z } from "zod";
export const sheetActions = {
  shop: z.object({
    name: z.string().trim().min(1).max(80).optional(),
    purchases: z.record(z.number().int().positive().safe())
  }),
  spend: z
    .object({
      field: z.string(),
      option: z.string(),
      expected: z.number().int().nonnegative().safe(),
      requestId: z.string().uuid()
    })
    .strict(),
  recovery: z
    .object({
      section: z.string(),
      option: z.string(),
      condition: z.string().optional(),
      bonuses: z.array(z.string()),
      lastReport: z.string(),
      requestId: z.string().uuid()
    })
    .strict(),
  "entry-marks": z
    .object({ field: z.string(), expected: z.array(z.unknown()), marked: z.array(z.number().int().nonnegative()) })
    .strict(),
  advancement: z
    .object({ section: z.string(), ratings: z.record(z.string(), z.number()), lastReport: z.string() })
    .strict()
} as const;
