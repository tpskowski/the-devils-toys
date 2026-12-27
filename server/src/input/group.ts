import { z } from "zod";

export const groupSheetSchema = z
  .record(z.unknown())
  .refine((value) => JSON.stringify(value).length <= 100_000, {
    message: "That sheet is too large."
  })
  .describe("native:groupSheet");
export const groupStateSchema = z
  .record(z.unknown())
  .refine((value) => JSON.stringify(value).length <= 250_000, {
    message: "Group data is too large."
  })
  .describe("native:groupState");
export const obligationSchema = z.object({
  name: z.string().trim().max(120).optional(),
  owedTo: z.string().trim().max(120).optional(),
  amount: z.string().trim().max(60).optional(),
  details: z.string().max(4000).optional(),
  revision: z.number().int().min(0).optional()
});
export const sheetWriteSchema = z.object({
  name: z.string().trim().max(120).optional(),
  sheet: groupSheetSchema.optional(),
  /** Omit to write regardless; send the one you read to be told about a clash. */
  revision: z.number().int().min(0).optional()
});
export const groupWriteInput = z.object({
  state: groupStateSchema,
  revision: z.number().int().nonnegative().optional(),
  updatedAt: z.string().nullable().optional()
});
export const assetWriteInput = sheetWriteSchema.extend({ kind: z.string().trim().min(1).max(40).default("starship") });
export const orderInput = z.object({
  kind: z.enum(["hirelings", "assets", "obligations"]),
  ids: z.array(z.number().int().positive()).max(500)
});
