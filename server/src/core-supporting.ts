import { randomUUID } from "node:crypto";
import { z } from "zod";
import { coreResourceCounts, type CoreSupportingCharacter, type CoreSupportingView } from "@devils-toys/shared";
import type { CharacterRow } from "./characters.js";
import { readCoreMission, raiseCoreHeat, writeCoreMission } from "./core-heat.js";
import { readCoreParty, writeCoreHero } from "./core-party.js";

export const CORE_SUPPORTING_STATE = "$director.core.supporting-roster";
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
  }, "Allocate one to six additional Attribute points.");
const profile = z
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
type Supporting = z.infer<typeof supportingSchema>;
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

export class SupportingError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

function rosterFor(group: Record<string, unknown>): Supporting[] {
  const parsed = z.array(supportingSchema).max(200).safeParse(group[CORE_SUPPORTING_STATE]);
  return parsed.success ? parsed.data : [];
}

function availableForTreatment(entry: Supporting) {
  return entry.introduced && entry.withParty && entry.fate === "active";
}

export function coreSupportingRollSource(roomId: number, id: string) {
  return rosterFor(readCoreMission(roomId).group).find((entry) => entry.id === id && entry.fate === "active");
}

export function coreSupportingTargets(roomId: number) {
  return rosterFor(readCoreMission(roomId).group)
    .filter((entry) => availableForTreatment(entry) && entry.grit < 3)
    .map(({ id, name, grit }) => ({ id, name, grit }));
}

function actingHero(roomId: number, system: string, accountId: number) {
  return readCoreParty(roomId, system).find(({ row, pending }) => row.owner_account_id === accountId && !pending);
}

function rescuer(hero: ReturnType<typeof actingHero>) {
  if (!hero) return;
  const { spotlight } = coreResourceCounts(hero.definition, hero.sheet);
  if (spotlight) return { hero, spotlight };
}

export function coreSupportingView(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean
): CoreSupportingView {
  const { group, revision } = readCoreMission(roomId);
  const hero = actingHero(roomId, system, accountId);
  const available = rescuer(hero);
  const characters = rosterFor(group).flatMap<CoreSupportingCharacter>((entry) => {
    if (director) return [entry];
    if (!entry.introduced) return [];
    const { id, name, help, introduced, withParty, grit, fate } = entry;
    return [{ id, name, help, introduced, withParty, grit, fate, flaw: entry.flawRevealed ? entry.flaw : undefined }];
  });
  return { characters, revision, rescueSpotlight: available?.spotlight, canSacrifice: director || Boolean(hero) };
}

export function recoverSupportingParty(roomId: number) {
  const { group } = readCoreMission(roomId);
  const roster = rosterFor(group);
  const recovered = roster.filter((entry) => availableForTreatment(entry) && entry.grit < 3);
  for (const entry of recovered) entry.grit += 1;
  if (recovered.length) {
    group[CORE_SUPPORTING_STATE] = roster;
    writeCoreMission(roomId, group);
  }
  return recovered.map(({ name }) => ({ name, grit: 1 }));
}

export function resolveSupportingTreatment(roomId: number, supportingId: string, success: boolean) {
  const { group } = readCoreMission(roomId);
  const roster = rosterFor(group);
  const target = roster.find(({ id }) => id === supportingId);
  if (!target || !availableForTreatment(target))
    throw new SupportingError("That Supporting Character is no longer available for treatment.");
  if (success && target.grit < 3) {
    target.grit += 1;
    group[CORE_SUPPORTING_STATE] = roster;
    writeCoreMission(roomId, group);
    return `${target.name} recovered 1 Grit.`;
  }
  return success ? `${target.name} already has full Grit.` : `Treatment of ${target.name} failed.`;
}

function applyProfile(record: z.infer<typeof profile>) {
  const introduced = record.introduced || record.withParty;
  return { ...record, introduced, flawRevealed: introduced && record.flawRevealed };
}

export function applyCoreSupporting(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean,
  input: z.infer<typeof coreSupportingInput>
) {
  const { group, revision } = readCoreMission(roomId);
  if (revision !== input.revision)
    throw new SupportingError("The party changed. Review the Supporting Characters and try again.");
  if (!director && input.type !== "rescue" && input.type !== "sacrifice")
    throw new SupportingError("Only the Director maintains Supporting Characters.", 403);
  if (!director && input.type === "sacrifice" && !actingHero(roomId, system, accountId))
    throw new SupportingError("Only the Director or an active Core Hero can call for a sacrifice.", 403);
  const roster = rosterFor(group);
  let affected: CharacterRow[] = [];
  let note: string | undefined;
  if (input.type === "add") {
    if (roster.length >= 200) throw new SupportingError("The Supporting Character roster is full.");
    roster.push({ ...applyProfile(input.profile), id: randomUUID(), grit: 3, fate: "active" });
  } else {
    const target = roster.find(({ id }) => id === input.id);
    if (!target) throw new SupportingError("Supporting Character not found.", 404);
    if (input.type === "edit") {
      Object.assign(target, applyProfile(input.profile));
    } else if (input.type === "sacrifice") {
      if (!target.introduced || target.fate !== "active")
        throw new SupportingError("Choose an introduced Supporting Character who is still active.");
      target.fate = "left-for-dead";
      const benefit = input.benefit === "extreme" ? "Extreme Success" : "Spotlight benefit";
      note = `${target.name} sacrificed themselves for a Spotlight and is Left for Dead. ${benefit} — ${input.deed}`;
    } else if (input.type === "lose-grit" && target.fate === "active") {
      if (target.grit > 0) {
        target.grit -= 1;
        if (target.introduced) note = `${target.name} lost 1 Grit.`;
      } else {
        target.fate = "awaiting-rescue";
        if (target.introduced) note = `${target.name} needs a Spotlight rescue.`;
      }
    } else {
      if (target.fate !== "awaiting-rescue" || input.type === "lose-grit")
        throw new SupportingError("This Supporting Character has no pending rescue decision.");
      if (input.type === "left-for-dead") {
        target.fate = "left-for-dead";
        if (target.introduced) note = `${target.name} was Left for Dead.`;
      } else {
        const available =
          target.introduced && target.withParty ? rescuer(actingHero(roomId, system, accountId)) : undefined;
        if (!available)
          throw new SupportingError(
            "An active Core Hero with Spotlight can rescue a Supporting Character with the party.",
            403
          );
        if (available.spotlight !== input.expectedSpotlight)
          throw new SupportingError("Spotlight changed. Review the Hero sheet.");
        available.hero.sheet.spotlight = available.spotlight - 1;
        writeCoreHero(available.hero);
        affected = [available.hero.row];
        target.fate = "active";
        note = `${available.hero.row.name} spent a Spotlight to save ${target.name}.`;
      }
    }
  }
  group[CORE_SUPPORTING_STATE] = roster;
  writeCoreMission(roomId, group);
  if (input.type === "left-for-dead" || input.type === "sacrifice")
    affected = raiseCoreHeat(roomId, system, "loss", { skipUnavailable: true });
  return { affected, note };
}
