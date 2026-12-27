import { z } from "zod";
import { CORE_DIFFICULTIES } from "@devils-toys/shared";

const sceneRef = { sceneId: z.string().uuid(), revision: z.number().int().nonnegative() };
const offerId = z.string().trim().min(1).max(180);
const personalRideRef = z
  .object({ heroId: z.number().int().positive(), quote: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
const shopSettings = z
  .object({
    seller: z.string().trim().min(1).max(80),
    pricing: z.enum(["standard", "black-market"]),
    stock: z.array(offerId).max(150).optional(),
    usedArmorLost: z.number().int().min(0).max(2),
    acceptsResale: z.boolean().optional()
  })
  .strict();
export const timeOutInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), showdown: z.boolean(), newDay: z.boolean().optional() }).strict(),
  z
    .object({
      type: z.literal("record"),
      ...sceneRef,
      kind: z.enum(["investigate", "fix", "shop", "work"]),
      detail: z.string().trim().max(160).optional()
    })
    .strict(),
  z
    .object({
      type: z.literal("heal"),
      ...sceneRef,
      targetId: z.number().int().positive(),
      condition: z.string().min(1).max(80)
    })
    .strict(),
  z
    .object({
      type: z.literal("add-repair"),
      ...sceneRef,
      name: z.string().trim().min(1).max(100),
      difficulty: z.enum(CORE_DIFFICULTIES).optional()
    })
    .strict(),
  z.object({ type: z.literal("remove-repair"), ...sceneRef, id: z.string().uuid() }).strict(),
  z.object({ type: z.literal("fix-object"), ...sceneRef, id: z.string().uuid() }).strict(),
  z.object({ type: z.literal("new-recovery-day"), ...sceneRef }).strict(),
  z
    .object({
      type: z.literal("ask-to-confide"),
      ...sceneRef,
      listenerId: z.number().int().positive(),
      condition: z.string().min(1).max(80)
    })
    .strict(),
  z.object({ type: z.literal("answer-confide"), ...sceneRef, id: z.string().uuid(), accept: z.boolean() }).strict(),
  z.object({ type: z.literal("set-shop"), ...sceneRef, shop: shopSettings.nullable() }).strict(),
  z
    .object({
      type: z.literal("add-shop-offer"),
      ...sceneRef,
      offer: z
        .object({
          name: z.string().trim().min(1).max(100),
          kind: z.enum(["gear", "service"]),
          price: z.number().int().min(1).max(3)
        })
        .strict()
    })
    .strict(),
  z.object({ type: z.literal("remove-shop-offer"), ...sceneRef, id: z.string().uuid() }).strict(),
  z
    .object({
      type: z.literal("authorize-ride-sale"),
      ...sceneRef,
      id: z.number().int().positive(),
      originalPrice: z.number().int().min(1).max(3).optional()
    })
    .strict(),
  z.object({ type: z.literal("withdraw-ride-sale"), ...sceneRef, id: z.number().int().positive() }).strict(),
  z
    .object({
      type: z.literal("price-personal-ride"),
      ...sceneRef,
      ride: personalRideRef,
      originalPrice: z.number().int().min(1).max(3)
    })
    .strict(),
  z
    .object({
      type: z.literal("buy"),
      ...sceneRef,
      itemIds: z.array(offerId).min(1).max(5),
      destination: z.enum(["inventory", "storage"]),
      personalRide: z.boolean().optional(),
      expectedCash: z.number().int().min(0).max(5),
      expectedTotal: z.number().int().min(1).max(5)
    })
    .strict(),
  z
    .object({
      type: z.literal("sell"),
      ...sceneRef,
      slots: z
        .array(
          z
            .object({
              list: z.enum(["inventory", "storage"]),
              index: z.number().int().nonnegative(),
              label: z.string().min(1).max(500)
            })
            .strict()
        )
        .max(32),
      rides: z
        .array(z.object({ id: z.number().int().positive(), revision: z.number().int().nonnegative() }).strict())
        .max(15)
        .optional(),
      personalRide: personalRideRef.optional(),
      expectedCash: z.number().int().min(0).max(5),
      expectedPayout: z.number().int().min(1).max(5)
    })
    .strict(),
  z.object({ type: z.literal("pass"), ...sceneRef }).strict(),
  z.object({ type: z.literal("vote"), ...sceneRef, agree: z.boolean() }).strict(),
  z.object({ type: z.literal("extend"), ...sceneRef }).strict(),
  z.object({ type: z.literal("end"), ...sceneRef }).strict()
]);
