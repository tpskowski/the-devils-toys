import { randomUUID } from "node:crypto";
import { z } from "zod";
import { coreResourceCounts, hasCoreHeroFeat, type CoreFeatView } from "@devils-toys/shared";
import { stowCoreGear } from "./core-gear.js";
import { readCoreMission, writeCoreMission } from "./core-heat.js";
import { readCoreParty, writeCoreHero, type CorePartyHero } from "./core-party.js";
import { coreShoppingCash } from "./core-shopping.js";
import { characterItemsFor } from "./character-items.js";
import type { CharacterRow } from "./characters.js";

export const CORE_FEAT_STATE = "$director.core.hero-feats";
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

export class CoreFeatError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

function featState(group: Record<string, unknown>): z.infer<typeof stateSchema> {
  const parsed = stateSchema.safeParse(group[CORE_FEAT_STATE]);
  return parsed.success ? parsed.data : { sessionKeys: [], contacts: [] };
}

function readyHeroes(roomId: number, system: string) {
  return readCoreParty(roomId, system).filter(({ pending }) => !pending);
}

function cashFlowHeroes(roster: CorePartyHero[]) {
  return roster.flatMap((hero) => {
    const cash = hasCoreHeroFeat(hero.sheet, "cash-flow") ? coreShoppingCash(hero) : undefined;
    return cash !== undefined ? [{ hero, cash }] : [];
  });
}

export function coreFeatView(roomId: number, system: string, accountId: number, director: boolean): CoreFeatView {
  const { group, revision } = readCoreMission(roomId);
  const state = featState(group);
  const roster = readyHeroes(roomId, system);
  const actor = roster.find(({ row }) => row.owner_account_id === accountId);
  const adrenaline = actor && coreResourceCounts(actor.definition, actor.sheet).adrenaline;
  return {
    revision,
    session: state.session,
    cashFlow: director
      ? cashFlowHeroes(roster).map(({ hero, cash }) => ({ id: hero.row.id, name: hero.row.name, cash }))
      : undefined,
    yourHero:
      actor && adrenaline !== undefined
        ? {
            adrenaline,
            alwaysPrepared: hasCoreHeroFeat(actor.sheet, "always-prepared"),
            phoneCall: hasCoreHeroFeat(actor.sheet, "ill-make-a-phone-call")
          }
        : undefined,
    contacts: state.contacts
      .filter(({ heroId }) => director || heroId === actor?.row.id)
      .map(({ id, hero, request }) => ({ id, hero, request }))
  };
}

export function applyCoreFeat(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean,
  input: z.infer<typeof coreFeatInput>
) {
  const current = readCoreMission(roomId);
  if (current.revision !== input.revision)
    throw new CoreFeatError("Party data changed. Review the Feat controls and try again.");
  const state = featState(current.group);
  const roster = readyHeroes(roomId, system);
  const affected: CharacterRow[] = [];
  let note: string;
  if (input.type === "start-session") {
    if (!director) throw new CoreFeatError("The Director starts the session.", 403);
    const key = input.name.toLowerCase().replace(/\s+/g, " ");
    if (state.sessionKeys.includes(key)) throw new CoreFeatError("This session has already started.");
    const eligible = cashFlowHeroes(roster);
    if (input.excluded.some((id) => !eligible.some(({ hero }) => hero.row.id === id)))
      throw new CoreFeatError("Review the current Cash Flow Heroes before starting.");
    const excluded = new Set(input.excluded);
    const grants = eligible.flatMap(({ hero, cash }) => {
      if (excluded.has(hero.row.id) || cash === 5) return [];
      hero.sheet.cash = cash + 1;
      writeCoreHero(hero);
      affected.push(hero.row);
      return [{ hero: hero.row.name, cash: 1 }];
    });
    state.sessionKeys.push(key);
    state.session = { name: input.name, grants };
    note = `${input.name} began.${grants.length ? ` Cash Flow: ${grants.map(({ hero }) => `${hero} gained 1 Cash`).join(", ")}.` : ""}`;
  } else {
    const hero = roster.find(({ row }) => row.owner_account_id === accountId);
    const feat = input.type === "prepare" ? "always-prepared" : "ill-make-a-phone-call";
    if (!hero || !hasCoreHeroFeat(hero.sheet, feat)) throw new CoreFeatError("The active Hero needs this Feat.", 403);
    const { adrenaline } = coreResourceCounts(hero.definition, hero.sheet);
    if (adrenaline === undefined || adrenaline !== input.expectedAdrenaline)
      throw new CoreFeatError("Review the Hero’s Adrenaline before using this Feat.");
    if (input.type === "prepare") {
      if (input.kind === "gear") {
        const item = characterItemsFor(system, roomId).inventory?.find(
          ({ name, label }) =>
            input.detail.toLowerCase() === name.toLowerCase() || input.detail.toLowerCase() === label.toLowerCase()
        );
        const weapon = item?.weapon
          ? { weapon: true, damage: item.damage, range: item.range, traits: item.traits }
          : undefined;
        try {
          stowCoreGear(hero.definition, hero.sheet, "inventory", [{ label: item?.label ?? input.detail, weapon }]);
        } catch (error) {
          throw new CoreFeatError((error as Error).message);
        }
      }
      note = `${hero.row.name} used Always Prepared (Quick Action), spent 1 Adrenaline, and ${input.kind === "gear" ? "retrieved" : "revealed information about"} ${input.detail}.`;
    } else {
      if (state.contacts.length >= 120) throw new CoreFeatError("Resolve pending contacts at the next Time-Out.");
      state.contacts.push({ id: randomUUID(), heroId: hero.row.id, hero: hero.row.name, request: input.request });
      note = `${hero.row.name} used I’ll Make a Phone Call (Full Turn) and spent 1 Adrenaline. The contact is due at the next Time-Out.`;
    }
    hero.sheet.adrenaline = adrenaline - 1;
    writeCoreHero(hero);
    affected.push(hero.row);
  }
  writeCoreMission(roomId, { ...current.group, [CORE_FEAT_STATE]: state });
  return { affected, note };
}

export function deliverCoreFeatContacts(roomId: number, roster: CorePartyHero[]) {
  const { group } = readCoreMission(roomId);
  const state = featState(group);
  const arrivals = state.contacts.flatMap((entry) => {
    const hero = roster.find(({ row }) => row.id === entry.heroId);
    if (!hero) return [];
    const request = entry.request;
    if (request.kind !== "cash") {
      return [
        {
          id: entry.id,
          heroId: entry.heroId,
          affected: undefined,
          detail: `${request.contact} is ready to deliver ${request.kind}: ${request.detail}`
        }
      ];
    }
    const cash = coreShoppingCash(hero);
    if (cash === undefined) return [];
    const gained = Math.min(5 - cash, request.amount);
    if (gained) {
      hero.sheet.cash = cash + gained;
      writeCoreHero(hero);
    }
    return [
      {
        id: entry.id,
        heroId: entry.heroId,
        affected: gained ? hero.row : undefined,
        detail: gained
          ? `${request.contact} delivered ${gained} Cash.`
          : `${request.contact} called back. Cash is already full.`
      }
    ];
  });
  if (arrivals.length) {
    const delivered = new Set(arrivals.map(({ id }) => id));
    state.contacts = state.contacts.filter(({ id }) => !delivered.has(id));
    writeCoreMission(roomId, { ...group, [CORE_FEAT_STATE]: state });
  }
  return arrivals;
}
