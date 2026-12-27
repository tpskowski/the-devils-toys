import { z } from "zod";

const id = z.number().int().positive();
const description = z.string().trim().min(1).max(160);
const contact = z.string().trim().min(1).max(80);
const request = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cash"), amount: z.number().int().min(1).max(3), contact }).strict(),
  z.object({ kind: z.literal("information"), detail: description, contact }).strict(),
  z.object({ kind: z.literal("favor"), detail: description, contact }).strict(),
  z.object({ kind: z.literal("ride"), detail: description, contact }).strict()
]);
export const stateSchema = z.object({
  sessionKeys: z.array(z.string()),
  session: z.object({ name: z.string(), grants: z.array(z.object({ hero: z.string(), cash: z.number() })) }).optional(),
  contacts: z.array(z.object({ id: z.string().uuid(), heroId: id, hero: z.string(), request }))
});
const revision = z.number().int().nonnegative();
const expectedAdrenaline = z.number().int().min(1).max(6);
export const coreFeatInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start-session"), revision, name: contact, excluded: z.array(id).max(100) }).strict(),
  z
    .object({
      type: z.literal("prepare"),
      revision,
      expectedAdrenaline,
      kind: z.enum(["gear", "information"]),
      detail: description
    })
    .strict(),
  z.object({ type: z.literal("phone"), revision, expectedAdrenaline, request }).strict()
]);
