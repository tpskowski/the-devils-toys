import { characterRuleContextSchema } from "../system-schema.js";
import { z } from "zod";

export const sheetSchema = z
  .record(z.unknown())
  .refine((value) => JSON.stringify(value).length <= 250_000, {
    message: "Character data is too large."
  })
  .describe("native:characterSheet");
const coreHeroChoices = z
  .object({
    role: z.string().min(1).max(160),
    trope: z.string().min(1).max(160),
    tropeAttribute: z.string().min(1).max(40),
    age: z.enum(["Young", "Adult", "Old"]),
    job: z.string().trim().max(160),
    catchphrase: z.string().trim().max(240),
    flaw: z.string().trim().max(240),
    freeSkills: z.array(z.string().min(1).max(40)).length(2),
    roleFeats: z.array(z.string().min(1).max(160)).min(1).max(2),
    tropeFeat: z.string().min(1).max(160),
    oldFeat: z.string().min(1).max(160).optional(),
    experience: z.string().trim().max(160).optional(),
    gear: z
      .array(z.object({ choice: z.number().int().nonnegative(), name: z.string().trim().max(120).optional() }).strict())
      .max(16)
  })
  .strict();
const buildTarget = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const manualAnswers = z.record(z.string().max(200), z.union([z.string().max(200), z.number().int().safe()]));
export const manualCharacterInput = z.object({
  level: buildTarget,
  answers: manualAnswers,
  rollMercurialAt: z.union([z.literal(1), z.literal(2)]).optional()
});
export const newCharacterInput = z.object({
  name: z.string().trim().min(1).max(80),
  sheet: sheetSchema.default({}),
  startCreation: z.boolean().optional(),
  dccFunnel: z.boolean().optional(),
  dccBuildLevel: buildTarget.optional(),
  dccManual: manualAnswers.optional(),
  dccAlignment: z.string().trim().min(1).max(160).optional(),
  coreHero: coreHeroChoices.optional(),
  unassigned: z.boolean().default(false),
  ruleContext: characterRuleContextSchema.optional()
});
export const editCharacterInput = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    sheet: sheetSchema.optional(),
    revision: z.string().length(64).optional(),
    dccArmorTotalsApplied: z.boolean().optional(),
    startingAlignment: z.string().trim().min(1).max(160).optional(),
    expectedMeterCounts: sheetSchema.optional(),
    expectedEncounterValues: sheetSchema.optional(),
    expectedSharedFields: sheetSchema.optional(),
    ruleContext: characterRuleContextSchema.optional(),
    expectedRuleContext: characterRuleContextSchema.optional()
  })
  .refine(
    (value) =>
      value.startingAlignment !== undefined ||
      value.name !== undefined ||
      value.sheet !== undefined ||
      value.ruleContext !== undefined
  )
  .describe("native:edit");
export const creationRollSchema = z
  .object({
    revision: z.string().length(64).optional(),
    stepId: z.string().max(80).optional(),
    choice: z.string().max(200).optional(),
    expectedRuns: z.number().int().nonnegative().optional(),
    reviewedRatings: z.record(z.number().finite().nullable()).optional(),
    selectedRatings: z.array(z.string().max(120)).max(100).optional(),
    selectedEntries: z.array(z.string().max(120)).max(100).optional(),
    markedEntries: z.array(z.string().max(120)).max(100).optional(),
    deferIfFull: z.boolean().optional()
  })
  .default({});
export const creationChangeSchema = z
  .object({
    revision: z.string().length(64).optional(),
    stepId: z.string().max(80),
    assign: z.array(z.number().int().min(-100).max(1000)).max(20).optional(),
    array: z.array(z.number().int().min(-100).max(1000)).max(20).optional(),
    text: z.string().max(2000).optional(),
    take: z.array(z.string().max(400)).max(50).optional(),
    describe: z.array(z.string().max(400)).max(50).optional(),
    entry: z.array(z.string().max(400)).max(50).optional(),
    skip: z.boolean().optional()
  })
  .strict();
export const finishCreationSchema = z.object({
  manual: z.boolean().optional(),
  revision: z.string().max(64).optional()
});
export const linkedCharacterInput = z
  .object({
    modeId: z.string().min(1),
    name: z.string().trim().min(1).max(80),
    ruleContext: characterRuleContextSchema.optional(),
    sheet: z
      .record(z.unknown())
      .refine((value) => JSON.stringify(value).length <= 250_000)
      .describe("native:linkedSheet")
      .default({})
  })
  .strict();
