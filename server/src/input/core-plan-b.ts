import { z } from "zod";
import { CORE_PLAN_B_OPTIONS } from "@devils-toys/shared";

const option = z.enum(CORE_PLAN_B_OPTIONS);
const identity = z.string().uuid();
const description = z.string().trim().min(1).max(280);
const revision = z.number().int().nonnegative();
export const use = z.object({
  option,
  description,
  shot: z.string(),
  heroIdentity: identity.optional(),
  beneficiary: z.string().optional()
});
const proposalSchema = z.object({
  option,
  description,
  shotKey: z.string(),
  owner: identity,
  voters: z.array(identity),
  agreed: z.array(identity)
});
export const savedCampaign = z.object({
  key: z.string(),
  legacy: z.array(option),
  uses: z.array(use).max(3),
  proposal: proposalSchema.optional()
});
export const planBInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("propose"), option, description, revision }).strict(),
  z.object({ type: z.literal("solo"), option, description, revision }).strict(),
  z.object({ type: z.literal("vote"), agree: z.boolean(), revision }).strict(),
  z.object({ type: z.literal("cancel"), revision }).strict()
]);
