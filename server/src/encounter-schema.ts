import { z } from "zod";
// Shared with the native controller. Card limits come from the installed system.
export const combatantAdd = z.object({
  kind: z.enum(["character", "hireling", "npc"]),
  characterId: z.number().int().positive().optional(),
  hirelingId: z.number().int().positive().optional(),
  npcId: z.number().int().positive().optional(),
  catalogName: z.string().trim().min(1).max(200).optional(),
  catalogId: z.string().trim().min(1).max(240).optional(),
  newNpc: z
    .object({
      name: z.string().trim().min(1).max(100),
      notes: z.string().max(10000).default(""),
      statblock: z.record(z.union([z.string(), z.number()])).default({})
    })
    .optional(),
  name: z.string().trim().min(1).max(120).optional(),
  side: z.string().min(1).max(40).optional(),
  sortOrder: z.number().int().default(0)
});
export const combatantPatch = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    side: z.string().min(1).max(40).optional(),
    initiative: z.number().int().nullable().optional(),
    actsFirstTurn: z.boolean().nullable().optional(),
    sortOrder: z.number().int().optional(),
    included: z.boolean().optional(),
    conditions: z.string().max(2000).optional(),
    npcEdit: z
      .object({
        name: z.string().trim().min(1).max(120),
        current: z.number().int().min(0).nullable(),
        originalCurrent: z.number().nullable(),
        originalName: z.string(),
        originalFields: z.record(z.union([z.number(), z.string()])),
        fields: z.record(z.union([z.number(), z.string()]))
      })
      .optional(),
    statblockText: z
      .object({ key: z.string(), value: z.string().max(10000) })
      .strict()
      .optional(),
    hpCurrent: z.number().int().optional(),
    /** Manual values for meters explicitly offered by this Hero's sheet. */
    resourceValues: z
      .record(z.string(), z.number().finite())
      .refine((value) => Object.keys(value).length > 0)
      .describe("native:nonempty")
      .optional(),
    /** Scores spent past 0 HP, keyed by the system's attribute ids. */
    attributes: z.record(z.string(), z.number().int().min(0)).optional(),
    /** Which zone they are standing in, or null for none. */
    zoneId: z.number().int().positive().nullable().optional(),
    /** Normalized coordinates on the encounter map, or null to return to its roster. */
    mapPosition: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
      .nullable()
      .optional(),
    /** Monolith's mark for failing the save that follows a spent attribute. */
    criticalDamage: z.boolean().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
  .describe("native:nonempty");
export const initiativeCards = (size: number) =>
  z.discriminatedUnion("action", [
    z
      .object({
        action: z.literal("deal"),
        drawFor: z.number().int().positive().optional(),
        revision: z.number().int().nonnegative(),
        picks: z
          .array(
            z
              .object({
                combatantId: z.number().int().positive(),
                retain: z.literal(true).optional(),
                rank: z.number().int().positive()
              })
              .strict()
          )
          .max(size)
          .optional(),
        groups: z.array(z.array(z.number().int().positive()).min(2)).max(size).optional()
      })
      .strict(),
    z
      .object({
        action: z.literal("keep"),
        revision: z.number().int().nonnegative(),
        rank: z.number().int().positive()
      })
      .strict(),
    z
      .object({
        action: z.literal("wait"),
        revision: z.number().int().nonnegative(),
        rank: z.number().int().positive(),
        target: z.number().int().positive()
      })
      .strict(),
    z
      .object({
        action: z.literal("mark"),
        combatantId: z.number().int().positive().optional(),
        revision: z.number().int().nonnegative(),
        rank: z.number().int().positive(),
        used: z.enum(["turn", "reaction"]).nullable()
      })
      .strict()
  ]);
export const encounterCreate = z.object({
  name: z.string().trim().min(1).max(120),
  notes: z.string().max(10000).default(""),
  mediaId: z.number().int().positive().nullable().optional(),
  individualInitiative: z.boolean().default(false)
});
export const encounterEdit = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    notes: z.string().max(10000).optional(),
    mediaId: z.number().int().positive().nullable().optional(),
    display: z.enum(["map", "zones"]).optional(),
    individualInitiative: z.boolean().optional(),
    coreAdrenalineDelta: z.union([z.literal(-1), z.literal(1)]).optional()
  })
  .refine((value) => Object.keys(value).length > 0)
  .describe("native:nonempty");
