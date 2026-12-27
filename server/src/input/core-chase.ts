import { z } from "zod";
import { CORE_DIFFICULTIES, CORE_CHASE_SPECIAL_IDS } from "@devils-toys/shared";

const id = z.number().int().positive();
const version = z.number().int().nonnegative();
const turns = z.number().int().min(2).max(4);
const crewInput = z.object({ rideId: id, driverId: id, heroes: z.array(id).min(1).max(24) }).strict();
export const crewSchema = crewInput.extend({ name: z.string(), status: z.enum(["stopped", "destroyed"]).optional() });
const chaseInput = z
  .object({
    type: z.literal("start"),
    name: z.string().trim().min(1).max(100),
    need: z.number().int().min(6).max(18),
    revealNeed: z.boolean(),
    rideId: id.optional(),
    driverId: id.optional(),
    rides: z.array(crewInput).max(24).optional(),
    heroes: z.array(id).min(1).max(24),
    speedModifier: z.number().int().min(-3).max(1),
    countdown: turns.optional(),
    hotBoxes: z.array(z.union([z.literal(3), z.literal(6), z.literal(9)])).max(3),
    eraseAtZero: z.boolean()
  })
  .strict();
const ref = { chaseId: z.string().uuid(), version };
const special = z.enum(CORE_CHASE_SPECIAL_IDS);
export const namedSpecialInput = z
  .object({ type: z.literal("special"), ...ref, action: special, rideId: id.optional(), heroId: id.optional() })
  .strict();
export const coreChaseInput = z.discriminatedUnion("type", [
  chaseInput,
  z.object({ type: z.literal("advance"), ...ref, reactionDifficulty: z.enum(CORE_DIFFICULTIES).optional() }).strict(),
  z.object({ type: z.literal("countdown"), ...ref, turns }).strict(),
  z.object({ type: z.literal("minimum-speed"), ...ref }).strict(),
  z
    .object({
      type: z.literal("spend"),
      ...ref,
      cost: z.number().int().min(1).max(3),
      label: z.string().trim().min(1).max(100)
    })
    .strict(),
  namedSpecialInput,
  z.object({ type: z.literal("driver-choice"), ...ref, choice: z.enum(["brake", "continue"]) }).strict(),
  z
    .object({ type: z.literal("save-ride"), ...ref, rideId: id, expectedSpotlight: z.number().int().min(1).max(3) })
    .strict(),
  z.object({ type: z.literal("confirm-ride-loss"), ...ref, rideId: id }).strict(),
  z
    .object({
      type: z.literal("car-jump"),
      ...ref,
      goal: z.enum(["speed", "barrier"]),
      expectedAdrenaline: z.number().int().min(1).max(6)
    })
    .strict(),
  z.object({ type: z.literal("crazy-stunt"), ...ref, expectedAdrenaline: z.number().int().min(1).max(6) }).strict(),
  z.object({ type: z.literal("resolve-special-manually"), ...ref }).strict(),
  z.object({ type: z.literal("withdraw"), ...ref }).strict(),
  z.object({ type: z.literal("stop-ride"), ...ref, rideId: id }).strict(),
  z.object({ type: z.literal("change-driver"), ...ref, rideId: id, driverId: id }).strict(),
  z.object({ type: z.literal("shortcut"), ...ref }).strict(),
  z.object({ type: z.literal("leave"), ...ref }).strict()
]);
export const sceneSchema = z.object({
  id: z.string().uuid(),
  version,
  name: z.string(),
  turn: z.enum(["action", "reaction"]),
  actionTurn: id,
  need: z.number().int().min(6).max(18),
  revealNeed: z.boolean(),
  filled: z.number().int().min(0).max(18),
  speed: z.number().int().min(0).max(6),
  highSpeed: z.boolean(),
  driverId: id.optional(),
  rideId: id.optional(),
  rides: z.array(crewSchema).optional(),
  heroes: z.array(id),
  rolled: z.array(id),
  countdown: z.number().int().min(0).max(4).optional(),
  hotBoxes: z.array(z.number()),
  adrenaline: version,
  minimumSpeed: z.boolean(),
  minimumRoll: z.number().int().min(1).max(6).optional(),
  minimumTarget: z.literal(4).optional(),
  actionDeadline: id.optional(),
  actionSkips: z.record(id).default({}),
  reactionPenalties: z.record(version).default({}),
  special: z
    .object({ id: z.string().uuid(), action: special, rideId: id, heroes: z.array(id).min(1).max(24) })
    .optional(),
  rideRescueId: id.optional(),
  fullThrottleAwarded: z.array(id).default([]),
  eraseAtZero: z.boolean(),
  reactionDifficulty: z.enum(CORE_DIFFICULTIES),
  result: z.enum(["won", "lost"]).optional(),
  note: z.string().optional()
});
