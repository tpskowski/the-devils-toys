import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  assessCoreDifficulty,
  chaseActionChange,
  chaseSpeedChange,
  chaseStartingSpeed,
  CORE_DIFFICULTIES,
  coreGritLoss,
  coreResourceCounts,
  CORE_CHASE_SPECIAL_IDS,
  CORE_CHASE_SPECIALS,
  GROUP_ASSET_PROFILE_KEY,
  hasCoreHeroFeat,
  type CoreChaseSetup,
  type CoreChaseTurn,
  type CoreChaseView,
  type CoreDifficulty,
  type MatchingPoolResult
} from "@devils-toys/shared";
import { coreHeatStatus, readCoreMission, writeCoreMission } from "./core-heat.js";
import { readCoreParty, writeCoreHero, type CorePartyHero } from "./core-party.js";
import { db } from "./db.js";
import { assetsFor, type AssetRow } from "./group-rows.js";

export const CORE_CHASE_STATE = "$director.core.active-chase";
const destroyedRideKey = "core.ride-destroyed";
const hotBoxes = [3, 6, 9];
const stateFields = [
  "need",
  "speed",
  "core.chase-filled",
  "core.chase-countdown",
  "core.chase-action-turn",
  "core.chase-minimum-speed",
  "$director.core.chase-need",
  "$director.core.chase-adrenaline",
  ...hotBoxes.map((box) => `$director.core.chase-hot-${box}`)
];
const id = z.number().int().positive();
const version = z.number().int().nonnegative();
const turns = z.number().int().min(2).max(4);
const crewInput = z.object({ rideId: id, driverId: id, heroes: z.array(id).min(1).max(24) }).strict();
const crewSchema = crewInput.extend({ name: z.string(), status: z.enum(["stopped", "destroyed"]).optional() });
type Crew = z.infer<typeof crewSchema>;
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
const namedSpecialInput = z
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

const sceneSchema = z.object({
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
type Chase = Omit<z.infer<typeof sceneSchema>, "rides" | "rideId" | "driverId"> & { rides: Crew[] };
export interface CoreChaseRoll {
  id: string;
  name: string;
  actionTurn: number;
  turn: CoreChaseTurn;
  sceneTurn: CoreChaseTurn;
  heroId: number;
  driverRideId?: number;
  difficulty?: CoreDifficulty;
  gamble: boolean;
  modifier: number;
  ignoresNervous?: boolean;
  rainPenalty: number;
  special?: { id: string; label: string; attribute: string; skill: string };
}

export class ChaseError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

function chasesFor(group: Record<string, unknown>): Chase[] {
  const saved = group[CORE_CHASE_STATE];
  return (Array.isArray(saved) ? saved : [saved]).flatMap((candidate) => {
    const parsed = sceneSchema.safeParse(candidate);
    if (!parsed.success) return [];
    const { rides, rideId, driverId, ...chase } = parsed.data;
    const legacy = rideId && driverId ? [{ rideId, driverId, heroes: chase.heroes, name: "Ride" }] : [];
    return [{ ...chase, rides: rides ?? legacy }];
  });
}

function primaryChase(chases: Chase[]) {
  return chases.find(({ result }) => !result) ?? chases.at(-1);
}

function activeRides(chase: Chase) {
  return chase.rides.filter(({ status }) => !status);
}

export function readCoreRideArmor(sheet: Record<string, unknown>, prefix = "") {
  const capacity = sheet[`${prefix}armor-capacity`] ?? (sheet[`${prefix}type.armored`] === true ? 6 : 3);
  const lost = sheet[`${prefix}armor-lost`] ?? 0;
  if (
    typeof capacity !== "number" ||
    !Number.isInteger(capacity) ||
    capacity < 1 ||
    typeof lost !== "number" ||
    !Number.isInteger(lost) ||
    lost < 0 ||
    lost > capacity
  )
    return;
  return { lost, armor: capacity - lost };
}

function ridesFor(roomId: number) {
  return assetsFor(roomId).flatMap((row) => {
    if (row.kind !== "ride") return [];
    const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
    if (sheet[GROUP_ASSET_PROFILE_KEY] && sheet[GROUP_ASSET_PROFILE_KEY] !== "core") return [];
    const track = readCoreRideArmor(sheet);
    const speed = sheet.speed ?? 0;
    if (!track || typeof speed !== "number" || !Number.isInteger(speed) || speed < 0 || speed > 3) return [];
    return [{ row, sheet, ...track, speed }];
  });
}

function unavailableRides(chases: Chase[]) {
  return new Set(
    chases.flatMap((chase) =>
      chase.rides
        .filter(({ status }) => status === "destroyed" || (!status && !chase.result))
        .map(({ rideId }) => rideId)
    )
  );
}

export function coreAvailableSharedRides(roomId: number) {
  const unavailable = unavailableRides(chasesFor(readCoreMission(roomId).group));
  return ridesFor(roomId).filter(({ row, sheet }) => sheet[destroyedRideKey] !== true && !unavailable.has(row.id));
}

export function coreRepairableSharedRides(roomId: number) {
  return coreAvailableSharedRides(roomId).filter(({ lost }) => lost > 0);
}

export function writeCoreSharedRide(row: AssetRow, sheet: Record<string, unknown>) {
  db.prepare(
    "UPDATE group_assets SET sheet_json = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
  ).run(JSON.stringify(sheet), row.id);
}

export function coreChaseSetup(roomId: number, system: string): CoreChaseSetup {
  const chases = chasesFor(readCoreMission(roomId).group);
  const active = chases.filter(({ result }) => !result);
  const busyHeroes = new Set(active.flatMap(({ heroes }) => heroes));
  const busyRides = unavailableRides(chases);
  return {
    heroes: readCoreParty(roomId, system)
      .filter(({ row, pending }) => !pending && !busyHeroes.has(row.id))
      .map(({ row }) => ({ id: row.id, name: row.name })),
    rides: ridesFor(roomId)
      .filter(({ row, sheet }) => sheet[destroyedRideKey] !== true && !busyRides.has(row.id))
      .map(({ row, armor, speed }) => ({ id: row.id, name: row.name, armor, speed }))
  };
}

function activeChaseHeroes(roomId: number, system: string, chase: Chase) {
  return readCoreParty(roomId, system).filter(({ row, pending }) => chase.heroes.includes(row.id) && !pending);
}

function driverReady(chase: Chase, hero: CorePartyHero) {
  if (
    chase.result ||
    chase.rideRescueId ||
    chase.turn !== "action" ||
    chase.rolled.includes(hero.row.id) ||
    chase.actionSkips[hero.row.id] === chase.actionTurn
  )
    return;
  return activeRides(chase).find(({ driverId }) => driverId === hero.row.id);
}

function obstacleFor(chase: Chase, crew: Crew) {
  return chase.special?.action === "obstacle" && chase.special.rideId === crew.rideId;
}

function heroSpotlight(hero: CorePartyHero) {
  return coreResourceCounts(hero.definition, hero.sheet).spotlight ?? 0;
}

function chaseView(roomId: number, system: string, accountId: number, director: boolean, chase: Chase): CoreChaseView {
  const assets = ridesFor(roomId);
  const rides = chase.rides.map((crew) => {
    const asset = assets.find(({ row }) => row.id === crew.rideId);
    return {
      id: crew.rideId,
      name: asset?.row.name ?? crew.name,
      armor: asset?.armor,
      driverId: crew.driverId,
      heroes: crew.heroes,
      status: crew.status
    };
  });
  const ride =
    rides.length === 1 && rides[0].armor !== undefined ? { name: rides[0].name, armor: rides[0].armor } : undefined;
  const activeHeroes = activeChaseHeroes(roomId, system, chase);
  const ownHero = activeHeroes.find(({ row }) => row.owner_account_id === accountId);
  const driving = ownHero && driverReady(chase, ownHero);
  const drivenAsset = assets.find(({ row }) => row.id === driving?.rideId);
  const adrenaline = ownHero && coreResourceCounts(ownHero.definition, ownHero.sheet).adrenaline;
  const obstacle = Boolean(driving && obstacleFor(chase, driving));
  const imperiledRide = rides.find(({ id }) => chase.rideRescueId === id);
  const moving = activeRides(chase);
  const heroes = activeHeroes.map(({ row }) => {
    const crew = moving.find(({ heroes }) => heroes.includes(row.id));
    return {
      id: row.id,
      name: row.name,
      rolled: chase.rolled.includes(row.id),
      driver: crew?.driverId === row.id,
      rideId: crew?.rideId,
      skipsAction: chase.turn === "action" && chase.actionSkips[row.id] === chase.actionTurn
    };
  });
  return {
    id: chase.id,
    version: chase.version,
    name: chase.name,
    turn: chase.turn,
    actionTurn: chase.actionTurn,
    heroes,
    speed: chase.speed,
    filled: chase.filled,
    need: director || chase.revealNeed ? chase.need : undefined,
    yourHeroId: ownHero?.row.id,
    countdown: chase.countdown,
    minimumSpeed: chase.minimumSpeed,
    minimumRoll: chase.minimumRoll,
    minimumTarget: chase.minimumTarget,
    actionDeadline: chase.actionDeadline,
    special: chase.special && {
      label: CORE_CHASE_SPECIALS[chase.special.action].label,
      rideId: chase.special.rideId,
      heroes: chase.special.heroes,
      driverChoice: chase.special.action === "explosive-weapons"
    },
    rideRescue: imperiledRide && {
      rideId: imperiledRide.id,
      name: imperiledRide.name,
      spotlight: ownHero ? heroSpotlight(ownHero) || undefined : undefined
    },
    driverFeats:
      driving && drivenAsset && ownHero && adrenaline !== undefined
        ? {
            adrenaline,
            barrier: obstacle,
            carJump:
              drivenAsset.sheet["type.flying"] !== true &&
              (!chase.special || obstacle) &&
              hasCoreHeroFeat(ownHero.sheet, "car-jump"),
            crazyStunt: !chase.special && hasCoreHeroFeat(ownHero.sheet, "crazy-stunt")
          }
        : undefined,
    result: chase.result,
    note: chase.note,
    ride,
    rides,
    director: director
      ? { adrenaline: chase.adrenaline, hotBoxes: chase.hotBoxes, reactionDifficulty: chase.reactionDifficulty }
      : undefined
  };
}

export function coreChaseView(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean
): CoreChaseView | undefined {
  const chase = primaryChase(chasesFor(readCoreMission(roomId).group));
  if (chase) return chaseView(roomId, system, accountId, director, chase);
}

export function coreChaseViews(roomId: number, system: string, accountId: number, director: boolean) {
  return chasesFor(readCoreMission(roomId).group).map((chase) => chaseView(roomId, system, accountId, director, chase));
}

export function preserveChaseState(current: Record<string, unknown>, proposed: Record<string, unknown>) {
  delete proposed[CORE_CHASE_STATE];
  const chases = chasesFor(current);
  if (!chases.length) return;
  proposed[CORE_CHASE_STATE] = current[CORE_CHASE_STATE];
  if (chases.every(({ result }) => result)) return;
  for (const key of stateFields) {
    if (key in current) proposed[key] = current[key];
    else delete proposed[key];
  }
}

function saveChase(roomId: number, group: Record<string, unknown>, updated: Chase) {
  const chases = chasesFor(group);
  const index = chases.findIndex(({ id }) => id === updated.id);
  if (index < 0) chases.push(updated);
  else chases[index] = updated;
  // The retained single-chase fields mirror the first active pursuit.
  const chase = primaryChase(chases)!;
  const recent = new Set(
    chases
      .filter(({ result }) => result)
      .slice(-6)
      .map(({ id }) => id)
  );
  group[CORE_CHASE_STATE] = chases.filter(({ id, result }) => !result || recent.has(id));
  group.speed = chase.speed;
  group["core.chase-filled"] = chase.filled;
  group["core.chase-action-turn"] = chase.actionTurn;
  group["core.chase-minimum-speed"] = chase.minimumSpeed;
  if (chase.countdown === undefined) delete group["core.chase-countdown"];
  else group["core.chase-countdown"] = chase.countdown;
  if (chase.revealNeed) {
    group.need = chase.need;
    delete group["$director.core.chase-need"];
  } else {
    delete group.need;
    group["$director.core.chase-need"] = chase.need;
  }
  group["$director.core.chase-adrenaline"] = chase.adrenaline;
  for (const box of hotBoxes) group[`$director.core.chase-hot-${box}`] = chase.hotBoxes.includes(box);
  writeCoreMission(roomId, group);
}

function lose(chase: Chase, note: string) {
  chase.result = "lost";
  chase.note = note;
}

function fillNeed(chase: Chase, amount: number) {
  const next = Math.min(chase.need, chase.filled + amount);
  chase.adrenaline += chase.hotBoxes.filter((box) => box > chase.filled && box <= next).length;
  chase.filled = next;
  if (chase.filled === chase.need) {
    chase.result = "won";
    chase.note = "The Heroes filled their Need.";
  }
}

function activeDrivers(chase: Chase, heroes: CorePartyHero[]) {
  return activeRides(chase).every(({ driverId }) => heroes.some(({ row }) => row.id === driverId));
}

function stopRide(chase: Chase, crew: Crew, status: NonNullable<Crew["status"]>, note: string) {
  crew.status = status;
  chase.heroes = chase.heroes.filter((id) => !crew.heroes.includes(id));
  chase.note = note;
  if (!activeRides(chase).length && !chase.result) lose(chase, note);
}

function loseWithNoHeroes(chase: Chase, heroes: CorePartyHero[]) {
  if (!heroes.some(({ sheet }) => sheet.gritLost !== 12)) lose(chase, "No Heroes with Grit remain in the chase.");
}

function clearDepartedSpecial(chase: Chase) {
  if (!chase.special) return;
  chase.special.heroes = chase.special.heroes.filter((id) => chase.heroes.includes(id));
  if (!chase.special.heroes.length) delete chase.special;
}

function damageRide(roomId: number, chase: Chase, crew: Crew, amount: number | "explosive", heroes: CorePartyHero[]) {
  const ride = ridesFor(roomId).find(({ row }) => row.id === crew.rideId);
  if (!ride) throw new ChaseError("The selected Ride is no longer available.");
  const affected: CorePartyHero["row"][] = [];
  if (ride.armor) {
    const lost =
      amount === "explosive"
        ? ride.sheet["type.armored"] === true
          ? Math.min(3, ride.armor)
          : ride.armor
        : Math.min(amount, ride.armor);
    ride.sheet["armor-lost"] = ride.lost + lost;
    writeCoreSharedRide(ride.row, ride.sheet);
    return { affected, text: `${ride.row.name} lost ${lost} Armor.` };
  }
  if (heroes.some((hero) => heroSpotlight(hero) > 0)) {
    chase.rideRescueId = crew.rideId;
    return { affected, text: `${ride.row.name} is about to explode. A Hero can save it with a Spotlight.` };
  }
  return destroyRide(chase, crew, ride, heroes);
}

function destroyRide(
  chase: Chase,
  crew: Crew,
  ride: { row: AssetRow; sheet: Record<string, unknown> } | undefined,
  heroes: CorePartyHero[]
) {
  const affected: CorePartyHero["row"][] = [];
  if (ride) writeCoreSharedRide(ride.row, { ...ride.sheet, [destroyedRideKey]: true });
  const text = `${ride?.row.name ?? crew.name} exploded. Each Hero aboard loses 6 Grit.`;
  stopRide(chase, crew, "destroyed", text);
  for (const hero of heroes.filter(({ row }) => crew.heroes.includes(row.id))) {
    const grit = hero.sheet.gritLost ?? hero.grit.defaultValue;
    const adrenaline = coreResourceCounts(hero.definition, hero.sheet).adrenaline;
    if (typeof grit !== "number" || !Number.isInteger(grit) || grit < 0 || grit > 12 || adrenaline === undefined)
      continue;
    const loss = coreGritLoss(grit, adrenaline, 6);
    hero.sheet.gritLost = loss.after;
    hero.sheet.adrenaline = loss.adrenalineAfter;
    writeCoreHero(hero);
    affected.push(hero.row);
  }
  return { affected, text };
}

function applyNamedSpecial(chase: Chase, heroes: CorePartyHero[], input: z.infer<typeof namedSpecialInput>) {
  const definition = CORE_CHASE_SPECIALS[input.action];
  if (definition.cost > chase.adrenaline) throw new ChaseError("The Director has insufficient chase Adrenaline.");
  const rides = activeRides(chase);
  const crew = input.rideId
    ? rides.find(({ rideId }) => rideId === input.rideId)
    : rides.length === 1
      ? rides[0]
      : undefined;
  if (input.rideId && !crew) throw new ChaseError("Choose a Ride still taking part in this chase.");
  const eligible = heroes.filter(({ row, sheet }) => chase.rides.length || sheet.gritLost !== 12).map(({ row }) => row);
  if (!eligible.length) throw new ChaseError("No Heroes can be affected by this Special Action.");
  const aboard = crew ? eligible.filter(({ id }) => crew.heroes.includes(id)) : [];
  const label = definition.label;

  if (input.action === "bump") {
    let tied = crew ? aboard : eligible;
    if (!tied.length) throw new ChaseError("Choose a Ride with an active crew.");
    while (tied.length > 1) {
      const dice = tied.map((hero) => ({ hero, face: randomInt(1, 7) }));
      const lowest = Math.min(...dice.map(({ face }) => face));
      tied = dice.filter(({ face }) => face === lowest).map(({ hero }) => hero);
    }
    const hero = tied[0];
    chase.actionSkips[hero.id] = chase.actionTurn + 1;
    chase.note = `${label} · ${hero.name} skips Action Turn ${chase.actionTurn + 1}.`;
  } else if (input.action === "fiery-rain") {
    for (const { id } of eligible) chase.reactionPenalties[id] = (chase.reactionPenalties[id] ?? 0) + 1;
    chase.note = `${label} · Each Hero takes −1 on their next Reaction Roll.`;
  } else if (input.action === "faster") {
    if (chase.minimumTarget) throw new ChaseError("This chase already has the fixed Minimum Speed of 4.");
    chase.minimumSpeed = true;
    chase.minimumTarget = 4;
    chase.minimumRoll = undefined;
    chase.note = `${label} · Minimum Speed 4.`;
  } else if (input.action === "sixty-seconds") {
    const deadline = chase.actionTurn + 1;
    if (chase.actionDeadline !== undefined) throw new ChaseError("This Action Turn deadline is already in effect.");
    chase.actionDeadline = deadline;
    chase.note = `${label} · Win by the end of Action Turn ${deadline}.`;
  } else {
    if (chase.special) throw new ChaseError("Resolve the current Special Action first.");
    if (!crew) throw new ChaseError("Choose the Ride affected by this Special Action.");
    const actors =
      definition.target === "crew"
        ? aboard
        : aboard.filter(({ id }) => id === (definition.target === "repair" ? input.heroId : crew.driverId));
    if (!actors.length)
      throw new ChaseError(
        definition.target === "repair"
          ? "Choose a Hero aboard that Ride to make the repair roll."
          : "The target Ride needs an active crew."
      );
    chase.special = { id: randomUUID(), action: input.action, rideId: crew.rideId, heroes: actors.map(({ id }) => id) };
    chase.note = `${label} · ${crew.name}`;
  }
  chase.adrenaline -= definition.cost;
}

function applyDriverChoice(
  roomId: number,
  chase: Chase,
  heroes: CorePartyHero[],
  accountId: number,
  choice: "brake" | "continue"
) {
  if (chase.special?.action !== "explosive-weapons") throw new ChaseError("There is no pending driver choice.");
  const crew = activeRides(chase).find(({ rideId }) => rideId === chase.special?.rideId);
  if (!crew || !heroes.some(({ row }) => row.id === crew.driverId && row.owner_account_id === accountId))
    throw new ChaseError("Only the affected Ride’s active driver can choose.", 403);
  delete chase.special;
  if (choice === "brake") {
    chase.speed = Math.min(1, chase.speed);
    chase.note = `Explosive Weapons · ${crew.name} braked.`;
    return [];
  }
  const result = damageRide(roomId, chase, crew, "explosive", heroes);
  chase.note = `Explosive Weapons · ${result.text}`;
  return result.affected;
}

function fullThrottleAwards(chase: Chase, previousSpeed: number, heroes: CorePartyHero[]) {
  const affected: CorePartyHero["row"][] = [];
  if (previousSpeed >= 6 || chase.speed !== 6) return { affected };
  const drivers = activeRides(chase).map(({ driverId }) => driverId);
  for (const hero of heroes) {
    const id = hero.row.id;
    if (
      !drivers.includes(id) ||
      chase.fullThrottleAwarded.includes(id) ||
      !hasCoreHeroFeat(hero.sheet, "full-throttle")
    )
      continue;
    const { adrenaline } = coreResourceCounts(hero.definition, hero.sheet);
    if (adrenaline === undefined) continue;
    chase.fullThrottleAwarded.push(id);
    if (adrenaline === 6) continue;
    hero.sheet.adrenaline = adrenaline + 1;
    writeCoreHero(hero);
    affected.push(hero.row);
  }
  const note = affected.length
    ? `Full Throttle! · ${affected.map(({ name }) => `${name} gained 1 Adrenaline`).join(", ")}.`
    : undefined;
  return { affected, note };
}

function applyDriverFeat(
  roomId: number,
  chase: Chase,
  heroes: CorePartyHero[],
  accountId: number,
  input: Extract<z.infer<typeof coreChaseInput>, { type: "car-jump" | "crazy-stunt" }>
) {
  const hero = heroes.find(({ row }) => row.owner_account_id === accountId);
  if (!hero || !hasCoreHeroFeat(hero.sheet, input.type))
    throw new ChaseError("The participating driver needs this Feat.", 403);
  const crew = driverReady(chase, hero);
  if (!crew) throw new ChaseError("Use this Feat before the driver rolls on their Action Turn.");
  if (chase.special && !(input.type === "car-jump" && input.goal === "barrier" && obstacleFor(chase, crew)))
    throw new ChaseError("Resolve the pending Special Action first.");
  const ride = ridesFor(roomId).find(({ row }) => row.id === crew.rideId);
  if (!ride) throw new ChaseError("The driver’s Ride is unavailable.");
  if (input.type === "car-jump" && ride.sheet["type.flying"] === true)
    throw new ChaseError("Car Jump requires a land or water Ride.");
  const { adrenaline } = coreResourceCounts(hero.definition, hero.sheet);
  if (adrenaline === undefined || adrenaline !== input.expectedAdrenaline)
    throw new ChaseError("Review the driver’s Adrenaline before spending it.");

  hero.sheet.adrenaline = adrenaline - 1;
  writeCoreHero(hero);
  chase.rolled.push(hero.row.id);
  if (input.type === "crazy-stunt") {
    const tails = randomInt(2) === 1;
    const before = chase.filled;
    fillNeed(chase, tails ? 5 : 1);
    const filled = chase.filled - before;
    writeCoreSharedRide(ride.row, { ...ride.sheet, [destroyedRideKey]: true });
    const outcome = chase.result === "won" ? " The Heroes won the chase." : "";
    stopRide(
      chase,
      crew,
      "destroyed",
      `Crazy Stunt · ${ride.row.name} was destroyed. ${tails ? "Tails" : "Heads"} · Filled ${filled} Need.${outcome}`
    );
    return [hero.row];
  }
  const previousSpeed = chase.speed;
  if (input.goal === "speed") Object.assign(chase, chaseSpeedChange(chase.speed, chase.filled, 2, chase.eraseAtZero));
  else if (obstacleFor(chase, crew)) delete chase.special;
  const award = fullThrottleAwards(chase, previousSpeed, heroes);
  const damage = damageRide(roomId, chase, crew, 1, heroes);
  const result = input.goal === "speed" ? `Speed ${previousSpeed} → ${chase.speed}.` : "Passed the barrier.";
  chase.note = ["Car Jump", result, damage.text, award.note].filter(Boolean).join(" · ");
  return [hero.row, ...award.affected, ...damage.affected];
}

export function applyChaseCommand(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean,
  input: z.infer<typeof coreChaseInput>
) {
  const { group } = readCoreMission(roomId);
  let chase = input.type === "start" ? undefined : chasesFor(group).find(({ id }) => id === input.chaseId);
  let affected: CorePartyHero["row"][] = [];
  if (input.type === "start") {
    if (!director) throw new ChaseError("The Director starts the chase.", 403);
    const setup = coreChaseSetup(roomId, system);
    const heroes = [...new Set(input.heroes)];
    if (heroes.some((id) => !setup.heroes.some((hero) => hero.id === id)))
      throw new ChaseError("Choose active Core Heroes who are free to join this chase.");
    if ((input.rides && (input.rideId || input.driverId)) || Boolean(input.rideId) !== Boolean(input.driverId))
      throw new ChaseError("Choose a Ride and a participating driver for each crew.");
    const requested =
      input.rides ??
      (input.rideId && input.driverId ? [{ rideId: input.rideId, driverId: input.driverId, heroes }] : []);
    const assigned = requested.flatMap(({ heroes }) => heroes);
    if (
      requested.length &&
      (new Set(requested.map(({ rideId }) => rideId)).size !== requested.length ||
        assigned.length !== heroes.length ||
        new Set(assigned).size !== heroes.length ||
        assigned.some((id) => !heroes.includes(id)))
    )
      throw new ChaseError("Assign each participating Hero to exactly one Ride.");
    const rides = requested.map((crew) => {
      const ride = setup.rides.find(({ id }) => id === crew.rideId);
      if (!ride || !crew.heroes.includes(crew.driverId))
        throw new ChaseError("Choose an available Core Ride and a driver from its crew.");
      return { ...crew, name: ride.name, speed: ride.speed };
    });
    if (!rides.length && input.speedModifier < 0)
      throw new ChaseError("A chase without a Ride starts at Speed 0 or 1 and has no driver.");
    const startingSpeed = chaseStartingSpeed(
      rides.map(({ speed }) => speed),
      input.speedModifier
    );
    chase = {
      id: randomUUID(),
      version: 0,
      name: input.name,
      turn: "action",
      actionTurn: 1,
      need: input.need,
      revealNeed: input.revealNeed,
      filled: 0,
      speed: startingSpeed,
      highSpeed: false,
      rides: rides.map(({ speed: _speed, ...crew }) => crew),
      heroes,
      rolled: [],
      countdown: input.countdown,
      hotBoxes: [...new Set(input.hotBoxes)].filter((box) => box <= input.need),
      adrenaline: 0,
      minimumSpeed: false,
      eraseAtZero: input.eraseAtZero,
      reactionDifficulty: "critical",
      actionSkips: {},
      reactionPenalties: {},
      fullThrottleAwarded: []
    };
  } else {
    if (!chase || chase.result || chase.id !== input.chaseId || chase.version !== input.version)
      throw new ChaseError("The chase changed. Review the current turn and try again.");
    if (
      !director &&
      input.type !== "leave" &&
      input.type !== "driver-choice" &&
      input.type !== "save-ride" &&
      input.type !== "car-jump" &&
      input.type !== "crazy-stunt"
    )
      throw new ChaseError("The Director controls the chase turn.", 403);
    const active = activeChaseHeroes(roomId, system, chase);
    const able = chase.rides.length ? active : active.filter(({ sheet }) => sheet.gritLost !== 12);
    if (chase.rideRescueId && input.type !== "save-ride" && input.type !== "confirm-ride-loss")
      throw new ChaseError("Resolve the pending Ride rescue before continuing the chase.");
    if (input.type === "save-ride" || input.type === "confirm-ride-loss") {
      const crew = activeRides(chase).find(({ rideId }) => rideId === input.rideId && rideId === chase?.rideRescueId);
      if (!crew) throw new ChaseError("That Ride has no pending Spotlight rescue.");
      const ride = ridesFor(roomId).find(({ row }) => row.id === crew.rideId);
      const name = ride?.row.name ?? crew.name;
      if (input.type === "save-ride") {
        if (!ride) throw new ChaseError("The Ride is no longer available to save.");
        const hero = active.find(({ row }) => row.owner_account_id === accountId);
        if (!hero) throw new ChaseError("Only a participating Hero can save this Ride.", 403);
        const spotlight = heroSpotlight(hero);
        if (spotlight !== input.expectedSpotlight) throw new ChaseError("Spotlight changed. Review the Hero’s sheet.");
        const showdown = coreHeatStatus(roomId, group).locked;
        const refund = !showdown && randomInt(2) === 1;
        hero.sheet.spotlight = spotlight - Number(!refund);
        writeCoreHero(hero);
        affected = [hero.row];
        const result = showdown
          ? "Showdown · Spotlight spent"
          : refund
            ? "Tails · Regained 1 Spotlight"
            : "Heads · Spotlight spent";
        chase.note = `${hero.row.name} saved ${name} with a Spotlight. ${result}.`;
      } else {
        const loss = destroyRide(chase, crew, ride, active);
        affected = loss.affected;
        chase.note = loss.text;
        if (!chase.result) loseWithNoHeroes(chase, activeChaseHeroes(roomId, system, chase));
      }
      delete chase.rideRescueId;
    } else if (input.type === "car-jump" || input.type === "crazy-stunt") {
      affected = applyDriverFeat(roomId, chase, active, accountId, input);
    } else if (input.type === "special") {
      applyNamedSpecial(chase, active, input);
    } else if (input.type === "driver-choice") {
      affected = applyDriverChoice(roomId, chase, active, accountId, input.choice);
    } else if (input.type === "resolve-special-manually") {
      if (!chase.special) throw new ChaseError("There is no pending Special Action.");
      chase.note = `${CORE_CHASE_SPECIALS[chase.special.action].label} resolved at the table.`;
      delete chase.special;
    } else if (input.type === "leave") {
      const hero = active.find(({ row }) => row.owner_account_id === accountId);
      if (!hero) throw new ChaseError("Only a participating Hero can leave.", 403);
      const crew = activeRides(chase).find(({ heroes }) => heroes.includes(hero.row.id));
      if (crew?.driverId === hero.row.id) {
        stopRide(chase, crew, "stopped", `${crew.name} withdrew from the chase.`);
      } else {
        chase.heroes = chase.heroes.filter((id) => id !== hero.row.id);
        if (crew) crew.heroes = crew.heroes.filter((id) => id !== hero.row.id);
      }
      if (!chase.result) loseWithNoHeroes(chase, activeChaseHeroes(roomId, system, chase));
    } else if (input.type === "stop-ride" || input.type === "change-driver") {
      const crew = activeRides(chase).find(({ rideId }) => rideId === input.rideId);
      if (!crew) throw new ChaseError("That Ride is no longer in the chase.");
      if (input.type === "stop-ride") {
        stopRide(chase, crew, "stopped", `${crew.name} stopped.`);
        if (!chase.result) loseWithNoHeroes(chase, activeChaseHeroes(roomId, system, chase));
      } else {
        if (chase.special?.rideId === crew.rideId)
          throw new ChaseError("Resolve this Ride’s Special Action before changing the driver.");
        if (chase.turn !== "action" || chase.rolled.length)
          throw new ChaseError("Change drivers before anyone rolls on an Action Turn.");
        if (!crew.heroes.includes(input.driverId) || !able.some(({ row }) => row.id === input.driverId))
          throw new ChaseError("Choose an active Hero from that Ride.");
        crew.driverId = input.driverId;
      }
    } else if (input.type === "withdraw") {
      lose(chase, "The Heroes withdrew.");
    } else if (input.type === "shortcut") {
      if (chase.special) throw new ChaseError("Resolve the pending Special Action before ending this turn.");
      if (chase.turn !== "action" || chase.rolled.length || chase.speed <= chase.need - chase.filled)
        throw new ChaseError(
          "An early win requires starting an Action Turn with Speed greater than the unfilled Need."
        );
      fillNeed(chase, chase.need - chase.filled);
    } else if (input.type === "countdown") {
      if (chase.countdown !== undefined) throw new ChaseError("The countdown is already running.");
      chase.countdown = input.turns;
    } else if (input.type === "minimum-speed") {
      if (chase.actionTurn < 3 || (chase.actionTurn === 3 && chase.turn === "action"))
        throw new ChaseError("Minimum Speed becomes available after the third Action Turn.");
      chase.minimumSpeed = true;
    } else if (input.type === "spend") {
      if (input.cost > chase.adrenaline) throw new ChaseError("The Director has insufficient chase Adrenaline.");
      chase.adrenaline -= input.cost;
      chase.note = input.label;
    } else {
      if (chase.special) throw new ChaseError("Resolve the pending Special Action before ending this turn.");
      if (!activeDrivers(chase, able))
        throw new ChaseError("Each moving Ride needs an active driver. Change drivers or stop the Ride.");
      loseWithNoHeroes(chase, able);
      if (!chase.result) {
        const needsRoll = chase.turn === "reaction" || !chase.rides.length;
        const rolled = chase.rolled;
        const skipped = chase.actionSkips;
        const currentAction = chase.turn === "action" ? chase.actionTurn : undefined;
        if (
          needsRoll &&
          able.some(({ row }) => !rolled.includes(row.id) && !(currentAction && skipped[row.id] === currentAction))
        )
          throw new ChaseError("Each participating Hero must keep a roll or leave before this turn can end.");
        if (chase.turn === "action") {
          fillNeed(chase, chase.speed);
          if (!chase.result && chase.actionDeadline === chase.actionTurn)
            lose(chase, "Gone in 60 Seconds · The Action Turn deadline expired.");
          chase.reactionDifficulty = input.reactionDifficulty ?? "critical";
          if (!chase.result) chase.turn = "reaction";
        } else {
          if (chase.minimumSpeed) {
            const minimum = chase.minimumTarget ?? randomInt(1, 7);
            chase.minimumRoll = chase.minimumTarget ? undefined : minimum;
            if (minimum > chase.speed) lose(chase, `The Heroes fell below Minimum Speed ${minimum}.`);
          }
          if (!chase.result) {
            chase.turn = "action";
            chase.actionTurn += 1;
          }
        }
        if (!chase.result && chase.countdown !== undefined) {
          chase.countdown -= 1;
          if (!chase.countdown) lose(chase, "The countdown ran out.");
        }
        chase.rolled = [];
      }
    }
    clearDepartedSpecial(chase);
    chase.highSpeed ||= chase.speed >= 5;
    chase.version += 1;
  }
  saveChase(roomId, group, chase);
  return [...new Map(affected.map((row) => [row.id, row])).values()];
}

function markChaseCondition(hero: CorePartyHero, key: string) {
  if (!hero.conditions.some((condition) => condition.key === key) || hero.sheet[key] === true) return false;
  hero.sheet[key] = true;
  writeCoreHero(hero);
  return true;
}

function keepSpecialReaction(
  roomId: number,
  chase: Chase,
  heroId: number,
  result: MatchingPoolResult,
  heroes: CorePartyHero[]
) {
  const special = chase.special!;
  const crew = activeRides(chase).find(({ rideId }) => rideId === special.rideId);
  const hero = heroes.find(({ row }) => row.id === heroId);
  if (!crew || !hero) throw new ChaseError("The Special Action’s Hero or Ride is no longer available.");
  const check = assessCoreDifficulty(result, "critical");
  const affected: CorePartyHero["row"][] = [];
  const text = [
    CORE_CHASE_SPECIALS[special.action].label,
    check.met === check.required ? "Reaction succeeded." : "Reaction failed."
  ];
  if (check.met < check.required) {
    if (special.action === "rush-hour" || special.action === "malfunction") {
      Object.assign(chase, chaseSpeedChange(chase.speed, chase.filled, -1, chase.eraseAtZero));
    }
    const condition =
      special.action === "jay-walker"
        ? "nervous"
        : special.action === "scramble"
          ? hero.sheet.confused === true
            ? "tired"
            : "confused"
          : undefined;
    if (condition && markChaseCondition(hero, condition)) {
      affected.push(hero.row);
      text.push(`${hero.row.name} became ${condition}.`);
    }
    if (
      special.action === "obstacle" ||
      special.action === "malfunction" ||
      (special.action === "scramble" && crew.driverId === heroId)
    ) {
      const damage = damageRide(roomId, chase, crew, 1, heroes);
      affected.push(...damage.affected);
      text.push(damage.text);
    }
  }
  special.heroes = special.heroes.filter((id) => id !== heroId);
  clearDepartedSpecial(chase);
  chase.note = text.join(" · ");
  return { affected, text: chase.note };
}

export function activeChaseRoll(roomId: number, system: string, accountId: number): CoreChaseRoll | undefined {
  const hero = readCoreParty(roomId, system).find(({ row, pending }) => row.owner_account_id === accountId && !pending);
  if (!hero) return;
  const chase = chasesFor(readCoreMission(roomId).group).find(
    ({ result, heroes }) => !result && heroes.includes(hero.row.id)
  );
  if (!chase || chase.rideRescueId || (!chase.rides.length && hero.sheet.gritLost === 12)) return;
  const pending = chase.special?.heroes.includes(hero.row.id) ? chase.special : undefined;
  const definition = pending && CORE_CHASE_SPECIALS[pending.action];
  const special =
    pending && definition && "attribute" in definition
      ? { id: pending.id, label: definition.label, attribute: definition.attribute, skill: definition.skill }
      : undefined;
  if (
    (pending && !special) ||
    (!special &&
      (chase.rolled.includes(hero.row.id) ||
        (chase.turn === "action" && chase.actionSkips[hero.row.id] === chase.actionTurn)))
  )
    return;
  const turn = special ? "reaction" : chase.turn;
  const driverRideId = activeRides(chase).find(({ driverId }) => hero.row.id === driverId)?.rideId;
  const fullThrottle = Boolean(driverRideId && hasCoreHeroFeat(hero.sheet, "full-throttle"));
  const rainPenalty = turn === "reaction" ? (chase.reactionPenalties[hero.row.id] ?? 0) : 0;
  return {
    id: chase.id,
    name: chase.name,
    actionTurn: chase.actionTurn,
    turn,
    sceneTurn: chase.turn,
    heroId: hero.row.id,
    driverRideId,
    difficulty: special ? "critical" : turn === "reaction" ? chase.reactionDifficulty : undefined,
    gamble: Boolean(driverRideId && chase.highSpeed && turn === "action"),
    special,
    rainPenalty,
    modifier: (driverRideId && chase.speed === 6 && !fullThrottle ? -1 : 0) - rainPenalty,
    ignoresNervous: fullThrottle || undefined
  };
}

export function keepChaseRoll(
  roomId: number,
  system: string,
  accountId: number,
  roll: CoreChaseRoll,
  result: MatchingPoolResult
) {
  const { group } = readCoreMission(roomId);
  const chase = chasesFor(group).find(({ id }) => id === roll.id);
  if (!chase || chase.result || chase.actionTurn !== roll.actionTurn || chase.turn !== roll.sceneTurn)
    throw new ChaseError("The chase turn changed.");
  if (chase.rideRescueId) throw new ChaseError("Resolve the pending Ride rescue before keeping this roll.");
  if (roll.special) {
    if (!chase.special || chase.special.id !== roll.special.id || !chase.special.heroes.includes(roll.heroId))
      throw new ChaseError("The Special Action changed or this Hero already kept their reaction.");
  } else if (chase.rolled.includes(roll.heroId) || (roll.difficulty && roll.difficulty !== chase.reactionDifficulty)) {
    throw new ChaseError("The chase turn changed or this Hero already kept a roll.");
  }
  const heroes = activeChaseHeroes(roomId, system, chase);
  if (!heroes.some(({ row }) => row.id === roll.heroId && row.owner_account_id === accountId))
    throw new ChaseError("The active chase Hero changed.");
  const crew = activeRides(chase).find(({ driverId }) => roll.heroId === driverId);
  if (crew?.rideId !== roll.driverRideId) throw new ChaseError("The driver changed. Roll again for this turn.");

  let affected: CorePartyHero["row"][] = [];
  let event: string | undefined;
  const previousSpeed = chase.speed;
  if (roll.rainPenalty) {
    const remaining = (chase.reactionPenalties[roll.heroId] ?? 0) - roll.rainPenalty;
    if (remaining > 0) chase.reactionPenalties[roll.heroId] = remaining;
    else delete chase.reactionPenalties[roll.heroId];
  }
  if (roll.special) {
    const resolved = keepSpecialReaction(roomId, chase, roll.heroId, result, heroes);
    affected = resolved.affected;
    event = resolved.text;
  } else {
    if (roll.turn === "action") {
      const change = chaseActionChange(result);
      if (change === "win") {
        fillNeed(chase, chase.need - chase.filled);
        chase.note = "The Heroes won the chase with a Jackpot.";
      } else Object.assign(chase, chaseSpeedChange(chase.speed, chase.filled, change, chase.eraseAtZero));
    } else {
      const check = assessCoreDifficulty(result, chase.reactionDifficulty);
      if (check.met < check.required) {
        Object.assign(chase, chaseSpeedChange(chase.speed, chase.filled, -1, chase.eraseAtZero));
        if (crew) {
          const damage = damageRide(roomId, chase, crew, 1, heroes);
          affected = damage.affected;
          event = damage.text;
        }
      }
    }
    chase.rolled.push(roll.heroId);
  }
  chase.highSpeed ||= chase.speed >= 5;
  const award = fullThrottleAwards(chase, previousSpeed, heroes);
  affected.push(...award.affected);
  clearDepartedSpecial(chase);
  if (!chase.result && !chase.rideRescueId) loseWithNoHeroes(chase, activeChaseHeroes(roomId, system, chase));
  chase.version += 1;
  saveChase(roomId, group, chase);
  const outcome = chase.result && chase.note !== event ? chase.note : undefined;
  return {
    affected: [...new Map(affected.map((row) => [row.id, row])).values()],
    detail: [chase.name, `Chase Speed: ${chase.speed}`, event, outcome, award.note].filter(Boolean).join(" · ")
  };
}
