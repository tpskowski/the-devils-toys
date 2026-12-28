import { diceForRoll, hasDiceTheme } from "./themes.js";
import express from "express";
import { retiredDiceThemes } from "./retired-themes.js";
import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  DEFAULT_DICE_PREFERENCES,
  diceAppearance,
  standardDie,
  type DicePreferences,
  type DicePose,
  type DicePresentation,
  type FixedDice,
  type MatchingPoolResult,
  type ThemeId,
  type DiceThemeId
} from "@devils-toys/shared";
import { requireAuth, roomRole, type AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { broadcastRoom, sendToRoomGms, sendToRoomAccount } from "./realtime.js";
import { findSystem } from "./systems.js";
import type { DiceResult } from "./dice.js";
import { withPhysicalDice } from "./dice-physics.js";

export async function withRoomDice<T>(
  roomId: number,
  accountId: number,
  action: () => T,
  fixed?: FixedDice
): Promise<T> {
  const role = roomRole(accountId, roomId);
  if (!role) throw new Error("Room access is no longer available.");
  const enabled = one<{ enabled: number }>(
    "SELECT dice_3d_enabled AS enabled FROM rooms WHERE id = ?",
    roomId
  )?.enabled;
  const evaluate = () => {
    if (roomRole(accountId, roomId) !== role) throw new Error("Room access changed while the dice were rolling.");
    return action();
  };
  const result = enabled ? await withPhysicalDice(evaluate, fixed) : evaluate();
  if (roomRole(accountId, roomId) !== role) throw new Error("Room access changed while the dice were rolling.");
  return result;
}

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const diceTheme = z.string().refine((id) => id === "custom" || hasDiceTheme(id));
export const dicePreferencesSchema = z
  .object({
    enabled: z.boolean(),
    theme: diceTheme,
    custom: z.object({ body: color, ink: color, accent: color, finish: z.enum(["matte", "satin", "gloss"]) }).strict()
  })
  .strict();
export function readDicePreferences(accountId: number): DicePreferences {
  const row = one<{ settings_json: string }>(
    "SELECT settings_json FROM dice_preferences WHERE account_id = ?",
    accountId
  );
  if (!row) return DEFAULT_DICE_PREFERENCES;
  try {
    const saved = JSON.parse(row.settings_json);
    if (retiredDiceThemes.has(saved?.theme) || (saved?.theme?.startsWith("installed-") && !hasDiceTheme(saved.theme)))
      saved.theme = "room";
    return dicePreferencesSchema.parse(saved);
  } catch {
    return DEFAULT_DICE_PREFERENCES;
  }
}

function writeDicePreferences(accountId: number, preferences: DicePreferences) {
  db.prepare(
    "INSERT INTO dice_preferences (account_id, settings_json) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET settings_json = excluded.settings_json"
  ).run(accountId, JSON.stringify(preferences));
}

const diceThemeUpdate = z.object({ theme: diceTheme }).strict();
export const dice3dRouter = express.Router();
dice3dRouter.get("/me/dice", requireAuth, (req: AuthedRequest, res) =>
  res.json({ preferences: readDicePreferences(req.account!.id) })
);
dice3dRouter.put("/me/dice", requireAuth, (req: AuthedRequest, res) => {
  const parsed = dicePreferencesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose valid dice colors and a finish." });
  writeDicePreferences(req.account!.id, parsed.data);
  res.json({ preferences: parsed.data });
});
dice3dRouter.patch("/me/dice", requireAuth, (req: AuthedRequest, res) => {
  const parsed = diceThemeUpdate.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid dice theme." });
  const accountId = req.account!.id;
  db.exec("BEGIN IMMEDIATE");
  let preferences: DicePreferences;
  try {
    preferences = { ...readDicePreferences(accountId), theme: parsed.data.theme };
    writeDicePreferences(accountId, preferences);
    db.exec("COMMIT");
  } catch (cause) {
    db.exec("ROLLBACK");
    throw cause;
  }
  res.json({ preferences });
});
dice3dRouter.get("/rooms/:roomId/dice", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (!roomRole(req.account!.id, roomId)) return res.status(404).json({ error: "Room not found." });
  const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId)!;
  res.json({ dice: findSystem(room.system)?.dice3d?.dice ?? [] });
});

export type DiceAudience = "room" | "roller" | "roller-and-gms";
export type DiceContinuation = { id: string; fixed: FixedDice };

export function keepDiceOnTray(
  animation: DicePresentation | undefined,
  result: MatchingPoolResult
): DiceContinuation | undefined {
  const physics = animation?.physics;
  if (!animation || !physics) return;
  const { width, height, radius, frames } = physics;
  const final = frames.at(-1)!;
  return {
    id: animation.id,
    fixed: {
      width,
      height,
      radius,
      dice: animation.dice.flatMap((die, index) =>
        result.successes.some(({ face }) => face === die.value)
          ? [{ die, pose: final.slice(index * 7, index * 7 + 7) as DicePose }]
          : []
      )
    }
  };
}

type RollPresentationInput = Pick<
  DiceResult,
  "dice" | "total" | "separateValues" | "modifier" | "expression" | "physics" | "outcome"
>;

/** Resolve the appearance and allowed dice once, before storing a public result.
 * The caller publishes only after the message has been saved. */
export function prepareDicePresentation(
  roomId: number,
  accountId: number,
  roll: RollPresentationInput,
  label = roll.expression,
  continuation?: DiceContinuation,
  overlapGroup?: string
): DicePresentation | undefined {
  const room = one<{ dice_3d_enabled: number; theme: ThemeId; dice_3d_theme: DiceThemeId | "room"; system: string }>(
    "SELECT dice_3d_enabled, theme, dice_3d_theme, system FROM rooms WHERE id = ?",
    roomId
  );
  if (!room?.dice_3d_enabled || !roll.dice.length) return;
  const fixed = roll.physics ? (continuation?.fixed.dice ?? []) : [];
  const fixedPoses = fixed.flatMap(({ pose }) => pose);
  const policy = findSystem(room.system)?.dice3d?.presentation;
  let dice = [...fixed.map(({ die }) => die), ...roll.dice];
  let physics =
    roll.physics && fixed.length
      ? { ...roll.physics, frames: roll.physics.frames.map((frame) => [...fixedPoses, ...frame]) }
      : roll.physics;
  if (policy) {
    const allowed = dice.map((die) => {
      if (die.custom) return policy.customDice !== false;
      return policy.shapes === "standard"
        ? standardDie(die) !== undefined
        : (policy.shapes?.includes(die.shape) ?? true);
    });
    const excludedGroups = new Set(dice.flatMap((die, index) => (die.role && !allowed[index] ? [die.group] : [])));
    const indexes = dice.flatMap((die, index) => (allowed[index] && !excludedGroups.has(die.group) ? [index] : []));
    if (!indexes.length) return;
    if (indexes.length !== dice.length) {
      dice = indexes.map((index) => dice[index]);
      if (physics)
        physics = {
          ...physics,
          frames: physics.frames.map((frame) => indexes.flatMap((index) => frame.slice(index * 7, index * 7 + 7)))
        };
    }
  }
  const preferences = readDicePreferences(accountId);
  const roomDice = room.dice_3d_theme === "room" ? room.theme : room.dice_3d_theme;
  return {
    version: 1,
    id: randomUUID(),
    roomId,
    accountId,
    createdAt: Date.now(),
    seed: randomInt(2 ** 32),
    label,
    ...(roll.outcome && "tier" in roll.outcome && { outcomeLabel: roll.outcome.label }),
    total: roll.total,
    separateValues: roll.separateValues,
    modifier: roll.modifier,
    appearance: diceAppearance(
      preferences,
      roomDice,
      true,
      diceForRoll(preferences.theme === "room" ? roomDice : preferences.theme)
    ),
    dice,
    ...(overlapGroup && { overlapGroup }),
    ...(physics ? { physics, continues: continuation?.id } : {})
  };
}

/** This must be called at the route's visibility boundary, never by the RNG. */
export function publishDicePresentation(
  animation: DicePresentation | undefined,
  audience: DiceAudience
): DicePresentation[] {
  if (!animation) return [];
  const { roomId, accountId } = animation;
  const event = { type: "dice-roll", animation };
  if (audience === "room") broadcastRoom(roomId, event);
  else {
    sendToRoomAccount(roomId, accountId, event);
    if (audience === "roller-and-gms") sendToRoomGms(roomId, event);
  }
  return [animation];
}

export function presentDice(
  roomId: number,
  accountId: number,
  roll: RollPresentationInput,
  audience: DiceAudience,
  label = roll.expression,
  continuation?: DiceContinuation,
  overlapGroup?: string
): DicePresentation[] {
  return publishDicePresentation(
    prepareDicePresentation(roomId, accountId, roll, label, continuation, overlapGroup),
    audience
  );
}
