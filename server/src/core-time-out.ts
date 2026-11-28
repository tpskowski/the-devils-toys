import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  assessCoreDifficulty,
  CORE_DIFFICULTIES,
  type CoreDifficulty,
  type CoreHeroHealingOption,
  type CoreHeroHealingTarget,
  type CoreRepairOption,
  type CoreRideRepairTarget,
  type CoreTimeOut,
  type CoreTimeOutView,
  type CoreTreatmentOption,
  type MatchingPoolResult
} from "@devils-toys/shared";
import { type CharacterRow } from "./characters.js";
import { db, one } from "./db.js";
import { readCoreParty, writeCoreHero, type CorePartyHero } from "./core-party.js";
import { coreHeatEnabled, coreHeatStatus, readCoreMission, raiseCoreHeat } from "./core-heat.js";
import { coreSupportingTargets, recoverSupportingParty, resolveSupportingTreatment } from "./core-supporting.js";
import { coreRepairableSharedRides, readCoreRideArmor, writeCoreSharedRide } from "./core-chase.js";
import { deliverCoreFeatContacts } from "./core-hero-feats.js";
import {
  authorizedCoreResaleRides,
  buyCoreShoppingOrder,
  canBuyPersonalRide,
  corePersonalRide,
  coreResaleRides,
  coreShoppingCash,
  coreShoppingCatalogue,
  coreShoppingOffers,
  coreShoppingResale,
  sellCoreShoppingOrder,
  ShoppingError
} from "./core-shopping.js";

interface TimeOutState {
  scene: CoreTimeOut | null;
  usedShots: string[];
  recoveryDay?: number;
  recoveries?: Record<number, { cleared: number; failed: string[] }>;
}

const rolledConditions = {
  hurt: { attribute: "focus", difficulty: "critical" },
  "like-a-fool": { attribute: "smooth", difficulty: "critical" },
  broken: { attribute: "focus", difficulty: "extreme" }
} as const;
const privateRest = new Set(["nervous", "distracted", "angry", "confused"]);
const needsListener = new Set(["scared", "disheartened"]);

function recoveryRule(state: TimeOutState, targetId: number, condition: string) {
  const attempts = state.recoveries?.[targetId];
  if ((attempts?.cleared ?? 0) >= 2) return "That Hero has already cleared two Conditions today.";
  if (attempts?.failed.includes(condition)) return "Wait until the next day to try clearing that Condition again.";
}

function recordRecovery(state: TimeOutState, hero: CorePartyHero, key: string, success: boolean) {
  const ledger = (state.recoveries ??= {});
  const day = (ledger[hero.row.id] ??= { cleared: 0, failed: [] });
  if (!success) {
    day.failed.push(key);
    return;
  }
  day.cleared += 1;
  hero.sheet[key] = false;
  writeCoreHero(hero);
}

function beginRecoveryDay(state: TimeOutState) {
  state.recoveryDay = (state.recoveryDay ?? 1) + 1;
  state.recoveries = {};
}

function savedTimeOut(roomId: number): TimeOutState {
  const row = one<{ state_json: string }>("SELECT state_json FROM core_time_outs WHERE room_id = ?", roomId);
  return row ? (JSON.parse(row.state_json) as TimeOutState) : { scene: null, usedShots: [] };
}

function saveTimeOut(roomId: number, state: TimeOutState) {
  db.prepare(
    `INSERT INTO core_time_outs (room_id, state_json) VALUES (?, ?)
    ON CONFLICT(room_id) DO UPDATE SET state_json = excluded.state_json`
  ).run(roomId, JSON.stringify(state));
}

export function coreRestingHeroes(roomId: number, system: string) {
  return readCoreParty(roomId, system).filter(({ pending }) => !pending);
}

export function recoverCoreParty(roster: CorePartyHero[]) {
  return roster.flatMap((hero) => {
    const { row, sheet, grit } = hero;
    const loss = sheet[grit.key] ?? grit.defaultValue;
    if (typeof loss !== "number" || !Number.isInteger(loss) || loss < 1 || loss > 12) return [];
    sheet[grit.key] = 0;
    writeCoreHero(hero);
    return [{ row, grit: loss }];
  });
}

function currentScene(scene: CoreTimeOut | null, roster: CorePartyHero[]) {
  if (!scene) return null;
  const heroes = scene.heroes.flatMap((hero) => {
    const current = roster.find(({ row }) => row.id === hero.id);
    return current ? [{ ...hero, name: current.row.name }] : [];
  });
  return {
    ...scene,
    heroes,
    confidences: scene.confidences?.filter(
      ({ speakerId, listenerId, condition }) =>
        heroes.some(({ id, remaining }) => id === speakerId && remaining > 0) &&
        heroes.some(({ id, remaining }) => id === listenerId && remaining > 0) &&
        roster.some(({ row, sheet }) => row.id === speakerId && sheet[condition] === true)
    )
  };
}

export function coreTimeOutView(roomId: number, system: string, accountId: number, director = false): CoreTimeOutView {
  const state = savedTimeOut(roomId);
  if (!state.scene) return { scene: null, healing: [] };
  const roster = coreRestingHeroes(roomId, system);
  const scene = currentScene(state.scene, roster)!;
  const participants = roster.filter(({ row }) => scene.heroes.some(({ id }) => id === row.id));
  const yourHeroId = participants.find(({ row }) => row.owner_account_id === accountId)?.row.id;
  const canAct = scene.heroes.some(({ id, remaining }) => id === yourHeroId && remaining > 0);
  const heatStatus = coreHeatStatus(roomId, readCoreMission(roomId).group);
  const buyer = canAct ? participants.find(({ row }) => row.id === yourHeroId) : undefined;
  const catalogue = director || (scene.shop && buyer) ? coreShoppingCatalogue(system, roomId) : [];
  const resaleShop = scene.shop?.acceptsResale ? scene.shop : undefined;
  const visibleOffer = ({ id, name, price, kind }: ReturnType<typeof coreShoppingCatalogue>[number]) => ({
    id,
    name,
    price,
    kind
  });
  return {
    scene,
    yourHeroId,
    hasSupportingTreatment: canAct && coreSupportingTargets(roomId).length > 0,
    hasRideRepair: canAct && rideRepairTargets(roomId, participants).length > 0,
    hasObjectRepairRoll:
      canAct && scene.repairs?.some(({ difficulty, repairedBy }) => Boolean(difficulty && !repairedBy)),
    hasHeroHealingRoll: Boolean(canAct && yourHeroId && heroHealingTargets(state, participants, yourHeroId).length),
    confide:
      canAct && yourHeroId
        ? participants
            .find(({ row }) => row.id === yourHeroId)
            ?.conditions.filter(
              ({ key }) => needsListener.has(key) && buyer?.sheet[key] === true && !recoveryRule(state, yourHeroId, key)
            )
        : undefined,
    shopping:
      director || (scene.shop && buyer)
        ? {
            cash: buyer ? coreShoppingCash(buyer) : undefined,
            catalogue: director ? catalogue.map(visibleOffer) : undefined,
            offers: scene.shop ? coreShoppingOffers(catalogue, scene.shop).map(visibleOffer) : [],
            resale: scene.shop?.acceptsResale && buyer ? coreShoppingResale(buyer, catalogue, scene.shop) : undefined,
            rideResale:
              scene.shop?.acceptsResale && buyer
                ? authorizedCoreResaleRides(roomId, scene.shop).map(({ id, name, revision, valueThirds }) => ({
                    id,
                    name,
                    revision,
                    valueThirds
                  }))
                : undefined,
            sharedRides:
              scene.shop?.acceptsResale && director
                ? coreResaleRides(roomId).map(({ id, name, originalPrice }) => ({ id, name, originalPrice }))
                : undefined,
            canBuyPersonalRide: buyer ? canBuyPersonalRide(buyer) : undefined,
            personalRide: resaleShop && buyer ? corePersonalRide(buyer, resaleShop) : undefined,
            personalRidesToPrice:
              resaleShop && director
                ? participants.flatMap((hero) => {
                    const ride = corePersonalRide(hero, resaleShop);
                    if (!ride || ride.originalPrice !== undefined) return [];
                    const { heroId, name, quote, valueThirds } = ride;
                    return [
                      {
                        heroId,
                        name,
                        quote,
                        heroName: hero.row.name,
                        price: valueThirds === undefined ? undefined : valueThirds / 3
                      }
                    ];
                  })
                : undefined
          }
        : undefined,
    heat: heatStatus.heat,
    heatEnabled: coreHeatEnabled(roomId),
    heatLocked: heatStatus.locked,
    healing: participants.flatMap(({ row, sheet, conditions }) => {
      const marked = conditions
        .filter(
          ({ key }) =>
            sheet[key] === true &&
            !Object.hasOwn(rolledConditions, key) &&
            !needsListener.has(key) &&
            (!privateRest.has(key) || row.id === yourHeroId) &&
            !recoveryRule(state, row.id, key)
        )
        .map(({ key, label }) => ({ key, label }));
      return marked.length ? [{ id: row.id, name: row.name, conditions: marked }] : [];
    })
  };
}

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

export class TimeOutError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

export interface CoreTreatmentRoll {
  sceneId: string;
  targetId: string;
  heroId: number;
  name: string;
}

export interface CoreHeroHealingRoll extends CoreHeroHealingTarget {
  sceneId: string;
  heroId: number;
  day: number;
}

function heroHealingTargets(
  state: TimeOutState,
  participants: CorePartyHero[],
  healerId: number
): CoreHeroHealingTarget[] {
  return participants.flatMap(({ row, sheet, conditions }) =>
    conditions.flatMap(({ key, label }) => {
      const rule = Object.hasOwn(rolledConditions, key)
        ? rolledConditions[key as keyof typeof rolledConditions]
        : undefined;
      const self = row.id === healerId;
      return rule && sheet[key] === true && (!self || key === "hurt") && !recoveryRule(state, row.id, key)
        ? [{ id: row.id, name: row.name, condition: key, label, ...rule, modifier: self ? -1 : 0 }]
        : [];
    })
  );
}

type RepairRef = Pick<CoreRideRepairTarget, "kind" | "id"> | { kind: "object"; id: string };

export interface CoreRepairRoll {
  sceneId: string;
  target: RepairRef;
  heroId: number;
  name: string;
  difficulty: CoreDifficulty;
}

function rideRepairTargets(roomId: number, participants: CorePartyHero[]) {
  const shared = coreRepairableSharedRides(roomId).map((ride) => ({
    kind: "shared" as const,
    id: ride.row.id,
    name: ride.row.name || "Shared Ride",
    armorLost: ride.lost,
    save: (remainingLoss: number) => writeCoreSharedRide(ride.row, { ...ride.sheet, "armor-lost": remainingLoss })
  }));
  const personal = participants.flatMap((hero) => {
    if (!hero.fields.some(({ key }) => key === "ride.armor-lost")) return [];
    const track = readCoreRideArmor(hero.sheet, "ride.");
    if (!track?.lost) return [];
    const savedName = hero.sheet["ride.name"];
    const name = typeof savedName === "string" && savedName.trim() ? savedName : `${hero.row.name}’s Ride`;
    return [
      {
        kind: "personal" as const,
        id: hero.row.id,
        name,
        armorLost: track.lost,
        owner: hero.row,
        save: (remainingLoss: number) => {
          hero.sheet["ride.armor-lost"] = remainingLoss;
          writeCoreHero(hero);
        }
      }
    ];
  });
  return [...shared, ...personal];
}

function treatingHero(roomId: number, system: string, accountId: number, scene: CoreTimeOut) {
  const hero = coreRestingHeroes(roomId, system).find(({ row }) => row.owner_account_id === accountId);
  return scene.heroes.find(({ id, remaining }) => id === hero?.row.id && remaining > 0);
}

export function coreTreatmentOptions(
  roomId: number,
  system: string,
  accountId: number
): CoreTreatmentOption | undefined {
  const scene = savedTimeOut(roomId).scene;
  if (!scene || !treatingHero(roomId, system, accountId, scene)) return;
  const targets = coreSupportingTargets(roomId);
  if (targets.length) return { sceneId: scene.id, targets };
}

export function prepareCoreTreatment(
  roomId: number,
  system: string,
  accountId: number,
  heroId: number,
  sceneId: string,
  targetId: string
): CoreTreatmentRoll | undefined {
  const options = coreTreatmentOptions(roomId, system, accountId);
  const target = options?.targets.find(({ id }) => id === targetId);
  if (target && options?.sceneId === sceneId) return { sceneId, targetId, heroId, name: target.name };
}

export function coreHeroHealingOptions(
  roomId: number,
  system: string,
  accountId: number
): CoreHeroHealingOption | undefined {
  const state = savedTimeOut(roomId);
  const scene = state.scene;
  const actor = scene && treatingHero(roomId, system, accountId, scene);
  if (!scene || !actor) return;
  const participants = coreRestingHeroes(roomId, system).filter(({ row }) =>
    scene.heroes.some(({ id }) => id === row.id)
  );
  const targets = heroHealingTargets(state, participants, actor.id);
  if (targets.length) return { sceneId: scene.id, targets };
}

export function prepareCoreHeroHealing(
  roomId: number,
  system: string,
  accountId: number,
  heroId: number,
  sceneId: string,
  targetId: number,
  condition: string
): CoreHeroHealingRoll | undefined {
  const options = coreHeroHealingOptions(roomId, system, accountId);
  const target = options?.targets.find(({ id, condition: key }) => id === targetId && key === condition);
  if (target && options?.sceneId === sceneId)
    return { ...target, sceneId, heroId, day: savedTimeOut(roomId).recoveryDay ?? 1 };
}

export function coreRepairOptions(roomId: number, system: string, accountId: number): CoreRepairOption | undefined {
  const scene = savedTimeOut(roomId).scene;
  if (!scene || !treatingHero(roomId, system, accountId, scene)) return;
  const participants = coreRestingHeroes(roomId, system).filter(({ row }) =>
    scene.heroes.some(({ id }) => id === row.id)
  );
  const targets = rideRepairTargets(roomId, participants).map(({ kind, id, name, armorLost }) => ({
    kind,
    id,
    name,
    armorLost
  }));
  const objects =
    scene.repairs?.flatMap(({ id, name, difficulty, repairedBy }) =>
      difficulty && !repairedBy ? [{ kind: "object" as const, id, name, difficulty }] : []
    ) ?? [];
  if (targets.length || objects.length) return { sceneId: scene.id, targets: [...targets, ...objects] };
}

export function prepareCoreRepair(
  roomId: number,
  system: string,
  accountId: number,
  heroId: number,
  sceneId: string,
  target: RepairRef
): CoreRepairRoll | undefined {
  const options = coreRepairOptions(roomId, system, accountId);
  const repair = options?.targets.find(({ kind, id }) => kind === target.kind && id === target.id);
  if (repair && options?.sceneId === sceneId)
    return {
      sceneId,
      target,
      heroId,
      name: repair.name,
      difficulty: repair.kind === "object" ? repair.difficulty : "critical"
    };
}

function spendTimeOutRoll(
  roomId: number,
  state: TimeOutState,
  actor: CoreTimeOut["heroes"][number],
  action: (typeof actor.actions)[number]
) {
  actor.remaining -= 1;
  actor.actions.push(action);
  state.scene!.revision += 1;
  saveTimeOut(roomId, state);
}

export function keepCoreTreatment(
  roomId: number,
  system: string,
  accountId: number,
  roll: CoreTreatmentRoll,
  result: MatchingPoolResult
) {
  const state = savedTimeOut(roomId);
  const scene = state.scene;
  const actor = scene && treatingHero(roomId, system, accountId, scene);
  if (!scene || scene.id !== roll.sceneId || actor?.id !== roll.heroId)
    throw new TimeOutError("This Hero no longer has an available Time-Out action.");
  const check = assessCoreDifficulty(result, "critical");
  const note = resolveSupportingTreatment(roomId, roll.targetId, check.met === check.required);
  spendTimeOutRoll(roomId, state, actor, { kind: "heal", detail: note });
  return note;
}

export function keepCoreHeroHealing(
  roomId: number,
  system: string,
  accountId: number,
  roll: CoreHeroHealingRoll,
  result: MatchingPoolResult
) {
  const state = savedTimeOut(roomId);
  const scene = state.scene;
  const actor = scene && treatingHero(roomId, system, accountId, scene);
  if (!scene || scene.id !== roll.sceneId || actor?.id !== roll.heroId || (state.recoveryDay ?? 1) !== roll.day)
    throw new TimeOutError("The Time-Out, recovery day, or available action changed.");
  const target = coreRestingHeroes(roomId, system).find(
    ({ row }) => row.id === roll.id && scene.heroes.some(({ id }) => id === row.id)
  );
  if (
    !target ||
    !heroHealingTargets(state, [target], roll.heroId).some(({ condition }) => condition === roll.condition)
  )
    throw new TimeOutError("This Condition is no longer available for Time-Out recovery.");
  const success = assessCoreDifficulty(result, roll.difficulty).met > 0;
  recordRecovery(state, target, roll.condition, success);
  const note = success
    ? `${target.row.name} cleared ${roll.label}.`
    : `Recovery from ${roll.label} failed for ${target.row.name}.`;
  spendTimeOutRoll(roomId, state, actor, { kind: "heal", detail: note });
  return { note, affected: success ? target.row : undefined };
}

export function keepCoreRepair(
  roomId: number,
  system: string,
  accountId: number,
  roll: CoreRepairRoll,
  result: MatchingPoolResult
) {
  const state = savedTimeOut(roomId);
  const scene = state.scene;
  const actor = scene && treatingHero(roomId, system, accountId, scene);
  if (!scene || scene.id !== roll.sceneId || actor?.id !== roll.heroId)
    throw new TimeOutError("This Hero no longer has an available Time-Out action.");
  if (roll.target.kind === "object") {
    const job = scene.repairs?.find(({ id }) => id === roll.target.id);
    if (!job || job.repairedBy || job.difficulty !== roll.difficulty)
      throw new TimeOutError("The object repair is no longer available.");
    const check = assessCoreDifficulty(result, roll.difficulty);
    const fixed = check.met === check.required;
    if (fixed) job.repairedBy = actor.name;
    const note = fixed ? `${actor.name} repaired ${job.name}.` : `Repair of ${job.name} failed.`;
    spendTimeOutRoll(roomId, state, actor, { kind: "fix", detail: note });
    return { note, owner: undefined };
  }
  const participants = coreRestingHeroes(roomId, system).filter(({ row }) =>
    scene.heroes.some(({ id }) => id === row.id)
  );
  const ride = rideRepairTargets(roomId, participants).find(
    ({ kind, id }) => kind === roll.target.kind && id === roll.target.id
  );
  if (!ride) throw new TimeOutError("The Ride is no longer available or needs no Armor repair.");
  const repair = assessCoreDifficulty(result, "impossible").met
    ? ride.armorLost
    : assessCoreDifficulty(result, "extreme").met
      ? 2
      : assessCoreDifficulty(result, "critical").met
        ? 1
        : 0;
  const restored = Math.min(ride.armorLost, repair);
  if (restored) ride.save(ride.armorLost - restored);
  const note = restored ? `${ride.name} recovered ${restored} Armor.` : `Repair of ${ride.name} failed.`;
  spendTimeOutRoll(roomId, state, actor, { kind: "fix", detail: note });
  return { note, owner: restored && "owner" in ride ? ride.owner : undefined };
}

export function applyCoreTimeOut(
  roomId: number,
  system: string,
  accountId: number,
  gm: boolean,
  input: z.infer<typeof timeOutInput>
) {
  const state = savedTimeOut(roomId);
  const roster = coreRestingHeroes(roomId, system);
  const scene = currentScene(state.scene, roster);
  const changed: CharacterRow[] = [];
  const soldPortraits: string[] = [];
  if (input.type === "start") {
    if (!gm) throw new TimeOutError("The Director calls a Time-Out.", 403);
    if (scene) throw new TimeOutError("A Time-Out is already underway.");
    if (!roster.length) throw new TimeOutError("The party needs an active Core Hero.");
    const { group } = readCoreMission(roomId);
    const shot = typeof group.shot === "string" ? group.shot.trim() : "";
    const missionName = typeof group.mission === "string" ? group.mission.trim() : "";
    const shotKey = JSON.stringify([missionName.toLowerCase(), shot.toLowerCase()]);
    if (shot && state.usedShots.includes(shotKey)) throw new TimeOutError("This Shot already had a Time-Out.");
    if (shot) state.usedShots.push(shotKey);
    if (input.newDay) beginRecoveryDay(state);
    state.scene = {
      id: randomUUID(),
      revision: 0,
      shot,
      showdown: input.showdown || coreHeatStatus(roomId, group).locked,
      allowance: 2,
      heroes: roster.map(({ row }) => ({ id: row.id, name: row.name, actions: [], remaining: 2, extend: false }))
    };
    changed.push(...recoverCoreParty(roster).map(({ row }) => row));
    recoverSupportingParty(roomId);
    for (const arrival of deliverCoreFeatContacts(roomId, roster)) {
      const hero = state.scene.heroes.find(({ id }) => id === arrival.heroId);
      if (hero) (hero.contactArrivals ??= []).push(arrival.detail);
      if (arrival.affected && !changed.some(({ id }) => id === arrival.heroId)) changed.push(arrival.affected);
    }
  } else {
    if (!scene || scene.id !== input.sceneId || scene.revision !== input.revision)
      throw new TimeOutError("The Time-Out changed. Review the current scene and try again.");
    const done = scene.heroes.every(({ remaining }) => remaining === 0);
    if (input.type === "extend" || input.type === "end") {
      if (!gm) throw new TimeOutError("The Director resolves the end of a Time-Out.", 403);
      if (!done) throw new TimeOutError("Each Hero must use or pass on their remaining actions first.");
      if (input.type === "end") {
        state.scene = null;
      } else {
        if (scene.showdown || !scene.heroes.length || !scene.heroes.every(({ extend }) => extend))
          throw new TimeOutError("The full party must agree to extend, and a Showdown Time-Out cannot be extended.");
        changed.push(...raiseCoreHeat(roomId, system, "delay", { allowUnstarted: true }));
        for (const hero of scene.heroes) {
          hero.remaining = 1;
          hero.extend = false;
        }
        scene.allowance += 1;
        state.scene = scene;
      }
    } else if (input.type === "new-recovery-day") {
      if (!gm) throw new TimeOutError("Only the Director advances the recovery day.", 403);
      beginRecoveryDay(state);
      scene.confidences = [];
      state.scene = scene;
    } else if (input.type === "add-repair" || input.type === "remove-repair") {
      if (!gm) throw new TimeOutError("Only the Director can list or withdraw object repairs.", 403);
      const repairs = (scene.repairs ??= []);
      if (input.type === "add-repair") {
        repairs.push({ id: randomUUID(), name: input.name, difficulty: input.difficulty });
      } else {
        const index = repairs.findIndex(({ id, repairedBy }) => id === input.id && !repairedBy);
        if (index < 0) throw new TimeOutError("That object repair is no longer open.");
        repairs.splice(index, 1);
      }
      state.scene = scene;
    } else if (input.type === "price-personal-ride") {
      if (!gm) throw new TimeOutError("Only the Director can set an unrecorded original Ride price.", 403);
      if (!scene.shop?.acceptsResale) throw new TimeOutError("Open access to a seller who buys used gear first.");
      const owner = roster.find(
        ({ row }) => row.id === input.ride.heroId && scene.heroes.some(({ id }) => id === row.id)
      );
      const ride = owner && corePersonalRide(owner, scene.shop);
      if (!ride || ride.quote !== input.ride.quote || ride.originalPrice !== undefined)
        throw new TimeOutError("Review the personal Ride before setting its original price.");
      (scene.shop.personalRidePrices ??= {})[ride.heroId] = { quote: ride.quote, price: input.originalPrice };
      state.scene = scene;
    } else if (input.type === "authorize-ride-sale" || input.type === "withdraw-ride-sale") {
      if (!gm) throw new TimeOutError("Only the Director can authorize sales of shared Rides.", 403);
      if (!scene.shop?.acceptsResale) throw new TimeOutError("Open access to a seller who buys used gear first.");
      if (input.type === "authorize-ride-sale") {
        const ride = coreResaleRides(roomId).find(({ id }) => id === input.id);
        if (!ride) throw new TimeOutError("This shared Ride is unavailable for resale.");
        const price = ride.originalPrice ?? input.originalPrice;
        if (price === undefined) throw new TimeOutError("Set the Ride’s original price in Cash.");
        (scene.shop.rideResale ??= {})[ride.id] = price;
      } else if (scene.shop.rideResale) {
        delete scene.shop.rideResale[input.id];
      }
      state.scene = scene;
    } else if (input.type === "set-shop" || input.type === "add-shop-offer" || input.type === "remove-shop-offer") {
      if (!gm) throw new TimeOutError("Only the Director can set the seller’s availability and prices.", 403);
      if (input.type === "set-shop") {
        if (input.shop?.stock?.length) {
          const available = new Set(coreShoppingCatalogue(system, roomId).map(({ id }) => id));
          if (input.shop.stock.some((id) => !available.has(id)))
            throw new TimeOutError("Choose stock from the available Core gear and Rides.");
        }
        const resale = input.shop?.acceptsResale && input.shop.seller === scene.shop?.seller ? scene.shop : undefined;
        scene.shop = input.shop
          ? {
              ...input.shop,
              custom: scene.shop?.custom ?? [],
              rideResale: resale?.rideResale,
              personalRidePrices: resale?.personalRidePrices
            }
          : undefined;
      } else {
        if (!scene.shop) throw new TimeOutError("Open access to a seller first.");
        if (input.type === "add-shop-offer") {
          if (scene.shop.custom.length >= 20) throw new TimeOutError("This seller has reached the custom offer limit.");
          scene.shop.custom.push({ ...input.offer, id: randomUUID() });
        } else {
          scene.shop.custom = scene.shop.custom.filter(({ id }) => id !== input.id);
        }
      }
      state.scene = scene;
    } else {
      const resting = roster.find(({ row }) => row.owner_account_id === accountId);
      const actor = scene.heroes.find(({ id }) => id === resting?.row.id);
      if (!actor || !resting) throw new TimeOutError("Only a participating Hero’s player can take their actions.", 403);
      if (input.type === "vote") {
        if (scene.showdown) throw new TimeOutError("A Showdown Time-Out cannot be extended.");
        actor.extend = input.agree;
      } else {
        if (!actor.remaining) throw new TimeOutError("This Hero has no actions left in this Time-Out.");
        if (input.type === "fix-object") {
          const job = scene.repairs?.find(({ id }) => id === input.id);
          if (!job || job.repairedBy || job.difficulty)
            throw new TimeOutError("Choose an open object repair that needs no roll.");
          job.repairedBy = actor.name;
          actor.actions.push({ kind: "fix", detail: `${actor.name} repaired ${job.name}.` });
          actor.remaining -= 1;
        } else if (input.type === "pass") {
          actor.remaining = 0;
        } else if (input.type === "ask-to-confide") {
          const condition = resting.conditions.find(
            ({ key }) => key === input.condition && needsListener.has(key) && resting.sheet[key] === true
          );
          const listener = scene.heroes.find(
            ({ id, remaining }) => id === input.listenerId && id !== actor.id && remaining > 0
          );
          if (!condition || !listener)
            throw new TimeOutError("Choose a marked Condition and another Hero with an action.");
          const unavailable = recoveryRule(state, actor.id, condition.key);
          if (unavailable) throw new TimeOutError(unavailable);
          const requests = scene.confidences ?? [];
          if (requests.some(({ speakerId }) => speakerId === actor.id))
            throw new TimeOutError("This Hero already invited a listener.");
          scene.confidences = [
            ...requests,
            {
              id: randomUUID(),
              speakerId: actor.id,
              listenerId: listener.id,
              condition: condition.key,
              label: condition.label
            }
          ];
        } else if (input.type === "answer-confide") {
          const invitation = scene.confidences?.find(({ id }) => id === input.id);
          if (!invitation || invitation.listenerId !== actor.id)
            throw new TimeOutError("Only the invited Hero can answer.", 403);
          if (input.accept) {
            const speaker = scene.heroes.find(({ id, remaining }) => id === invitation.speakerId && remaining > 0);
            const target = roster.find(({ row }) => row.id === speaker?.id);
            if (!speaker || !target || target.sheet[invitation.condition] !== true)
              throw new TimeOutError("The Hero’s recovery needs changed.");
            const unavailable = recoveryRule(state, speaker.id, invitation.condition);
            if (unavailable) throw new TimeOutError(unavailable);
            recordRecovery(state, target, invitation.condition, true);
            changed.push(target.row);
            speaker.remaining -= 1;
            actor.remaining -= 1;
            speaker.actions.push({
              kind: "heal",
              detail: `Confided in ${actor.name} and cleared ${invitation.label}.`
            });
            actor.actions.push({ kind: "heal", detail: `Listened to ${speaker.name}.` });
          }
          scene.confidences = scene.confidences?.filter(({ id }) => id !== invitation.id);
        } else if (input.type === "heal") {
          const target = roster.find(
            ({ row }) => row.id === input.targetId && scene.heroes.some(({ id }) => id === row.id)
          );
          const condition = target?.conditions.find(({ key }) => key === input.condition && target.sheet[key] === true);
          if (!target || !condition) throw new TimeOutError("Choose a marked Condition on a participating Hero.");
          if (Object.hasOwn(rolledConditions, condition.key))
            throw new TimeOutError("This Condition needs a Healing roll.");
          if (needsListener.has(condition.key))
            throw new TimeOutError("This Condition needs two Heroes to spend an action together.");
          if (privateRest.has(condition.key) && target.row.id !== actor.id)
            throw new TimeOutError("This recovery uses the affected Hero’s action.");
          const unavailable = recoveryRule(state, target.row.id, condition.key);
          if (unavailable) throw new TimeOutError(unavailable);
          recordRecovery(state, target, condition.key, true);
          changed.push(target.row);
          actor.actions.push({ kind: "heal", detail: `${target.row.name} cleared ${condition.label}` });
          actor.remaining -= 1;
        } else if (input.type === "buy" || input.type === "sell") {
          if (!scene.shop) throw new TimeOutError("The Director needs to open access to a seller.");
          try {
            const order =
              input.type === "buy"
                ? { detail: buyCoreShoppingOrder(roomId, system, resting, scene.shop, input), portraits: [] }
                : sellCoreShoppingOrder(roomId, system, resting, scene.shop, input);
            soldPortraits.push(...order.portraits);
            changed.push(resting.row);
            actor.actions.push({ kind: "shop", detail: order.detail });
            actor.remaining -= 1;
          } catch (error) {
            if (error instanceof ShoppingError) throw new TimeOutError(error.message);
            throw error;
          }
        } else {
          if (input.kind === "shop" && !scene.shop)
            throw new TimeOutError("The Director needs to open access to a seller.");
          actor.actions.push({ kind: input.kind, detail: input.detail || undefined });
          actor.remaining -= 1;
        }
      }
      state.scene = scene;
    }
    if (state.scene) state.scene.revision += 1;
  }
  saveTimeOut(roomId, state);
  return { changed, soldPortraits };
}
