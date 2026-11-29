import { CORE_HEAT_REASONS, coreResourceCounts, type CoreHeatEvent, type CoreHeatView } from "@devils-toys/shared";
import { z } from "zod";
import { readCoreParty, writeCoreHero, type CorePartyHero } from "./core-party.js";
import { db, one } from "./db.js";
import { roomHasFeature } from "./system-rules.js";

export const CORE_HEAT_STATE = "$director.core.heat-state";
const thresholds = [6, 9, 12];
const ledgerSchema = z.object({
  mission: z.string(),
  applied: z.array(z.number()),
  locked: z.boolean(),
  lastEvent: z.string()
});

function missionName(group: Record<string, unknown>) {
  return typeof group.mission === "string" ? group.mission.trim().toLowerCase() : "";
}

function ledgerFor(group: Record<string, unknown>) {
  const stored = ledgerSchema.safeParse(group[CORE_HEAT_STATE]);
  return stored.success ? stored.data : undefined;
}

export function readCoreMission(roomId: number) {
  const row = one<{ group_json: string; group_revision: number }>(
    "SELECT group_json, group_revision FROM room_state WHERE room_id = ?",
    roomId
  );
  return { group: JSON.parse(row?.group_json ?? "{}") as Record<string, unknown>, revision: row?.group_revision ?? 0 };
}

export function writeCoreMission(roomId: number, group: Record<string, unknown>) {
  db.prepare(
    `INSERT INTO room_state (room_id, group_json, group_revision) VALUES (?, ?, 1)
    ON CONFLICT(room_id) DO UPDATE SET group_json = excluded.group_json,
    group_revision = room_state.group_revision + 1, updated_at = CURRENT_TIMESTAMP`
  ).run(roomId, JSON.stringify(group));
}

export function coreHeatEnabled(roomId: number): boolean {
  return roomHasFeature(roomId, "core-mission-heat", true);
}

export function coreHeatStatus(roomId: number, group: Record<string, unknown>): CoreHeatView {
  if (!coreHeatEnabled(roomId)) {
    return { managed: false, needsStart: false, locked: false, featBonus: 0 };
  }
  const ledger = ledgerFor(group);
  const needsStart = Boolean(ledger && ledger.mission !== missionName(group));
  const value = group.heat;
  const heat =
    !needsStart && typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12
      ? value
      : undefined;
  return {
    heat,
    managed: Boolean(ledger),
    needsStart,
    locked: Boolean(!needsStart && ledger?.locked),
    featBonus: heat !== undefined && heat >= 9 ? 1 : 0,
    lastEvent: needsStart ? undefined : ledger?.lastEvent
  };
}

export class HeatError extends Error {}

function grantHeatEffects(roster: CorePartyHero[], crossed: number[]) {
  const bullets = Number(crossed.includes(6)) + Number(crossed.includes(12));
  const adrenaline = crossed.includes(12);
  if (!bullets && !adrenaline) return [];
  return roster.flatMap((hero) => {
    const { sheet, fields, definition } = hero;
    let changed = false;
    const track = fields.find(({ key, meter }) => key === "lethalBullets" && meter?.max === 6);
    const before = sheet.lethalBullets ?? track?.defaultValue;
    if (bullets && track && typeof before === "number" && Number.isInteger(before) && before >= 0 && before < 6) {
      const added = Math.min(bullets, 6 - before);
      sheet.lethalBullets = before + added;
      if (hero.pending)
        db.prepare("UPDATE core_roulette_outcomes SET heat_bullets = heat_bullets + ? WHERE check_id = ?").run(
          added,
          hero.pending
        );
      changed = true;
    }
    const current = coreResourceCounts(definition, sheet).adrenaline;
    if (adrenaline && current !== undefined && current < 6) {
      sheet.adrenaline = current + 1;
      changed = true;
    }
    if (!changed) return [];
    writeCoreHero(hero);
    return [hero.row];
  });
}

export function raiseCoreHeat(
  roomId: number,
  system: string,
  event: CoreHeatEvent | "start",
  options: {
    allowUnstarted?: boolean;
    skipUnavailable?: boolean;
    revision?: number;
  } = {}
) {
  if (!coreHeatEnabled(roomId)) return [];
  const { group, revision } = readCoreMission(roomId);
  if (options.revision !== undefined && revision !== options.revision)
    throw new HeatError("Mission data changed. Review the current Heat and try again.");
  const status = coreHeatStatus(roomId, group);
  const roster = readCoreParty(roomId, system);
  const start = event === "start";
  if (start && status.heat !== undefined) throw new HeatError("This mission’s Heat has already started.");
  if (start && group.heat !== undefined && !status.needsStart)
    throw new HeatError("Correct or clear the existing mission Heat before starting.");
  if (start && (roster.length < 1 || roster.length > 12))
    throw new HeatError("A mission starts with Heat equal to its 1–12 active Core Heroes.");
  const unavailable = status.locked || status.needsStart || (status.heat === 12 && event !== "showdown");
  if (
    !start &&
    (unavailable ||
      (status.heat === undefined &&
        (!options.allowUnstarted || group.heat !== undefined || roster.length < 1 || roster.length >= 12)))
  ) {
    if (options.skipUnavailable) return [];
    throw new HeatError(
      status.locked
        ? "Heat is locked for the Showdown."
        : status.heat === 12
          ? "Mission Heat is already 12."
          : "Set starting Heat for this mission first."
    );
  }
  const next = start ? roster.length : Math.min(12, (status.heat ?? roster.length) + 1);
  // A manually maintained mission may already have applied its lower thresholds.
  const applied = start ? [] : (ledgerFor(group)?.applied ?? thresholds.filter((level) => level <= (status.heat ?? 0)));
  const crossed = thresholds.filter((level) => level <= next && !applied.includes(level));
  const note = start ? "Mission began" : CORE_HEAT_REASONS[event];
  const changed = grantHeatEffects(roster, crossed);
  group.heat = next;
  group[CORE_HEAT_STATE] = {
    mission: missionName(group),
    applied: [...applied, ...crossed],
    locked: event === "showdown",
    lastEvent: note
  };
  writeCoreMission(roomId, group);
  return changed;
}
