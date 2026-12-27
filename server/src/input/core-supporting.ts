import { z } from "zod";

const attribute = z.number().int().min(3).max(5);
const attributes = z
  .object({
    brawn: attribute,
    nerves: attribute,
    smooth: attribute,
    focus: attribute,
    crime: attribute
  })
  .strict()
  .refine((values) => {
    const total = Object.values(values).reduce((sum, value) => sum + value, 0);
    return total >= 16 && total <= 21;
  }, "Allocate one to six additional Attribute points.")
  .describe("native:attributes");
export const profile = z
  .object({
    name: z.string().trim().min(1).max(100),
    help: z.string().trim().min(1).max(280),
    flaw: z.string().trim().min(1).max(280),
    introduced: z.boolean(),
    flawRevealed: z.boolean(),
    withParty: z.boolean(),
    attributes
  })
  .strict();
export const supportingSchema = profile.extend({
  id: z.string().uuid(),
  grit: z.number().int().min(0).max(3),
  fate: z.enum(["active", "awaiting-rescue", "left-for-dead"])
});
const ref = { id: z.string().uuid(), revision: z.number().int().nonnegative() };
export const coreSupportingInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), revision: ref.revision, profile }).strict(),
  z.object({ type: z.literal("edit"), ...ref, profile }).strict(),
  z.object({ type: z.literal("lose-grit"), ...ref }).strict(),
  z.object({ type: z.literal("left-for-dead"), ...ref }).strict(),
  z
    .object({
      type: z.literal("sacrifice"),
      ...ref,
      benefit: z.enum(["extreme", "narrative"]),
      deed: z.string().trim().min(1).max(400)
    })
    .strict(),
  z.object({ type: z.literal("rescue"), ...ref, expectedSpotlight: z.number().int().min(1).max(3) }).strict()
]);
