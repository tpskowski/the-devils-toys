import { coreSuccessValue, type CoreDifficulty } from "./core-difficulty.js";
import type { MatchingPoolResult } from "./index.js";

export type CoreChaseTurn = "action" | "reaction";
export const CORE_CHASE_SPECIALS = {
  bump: { label: "Bump", cost: 1, target: "any" },
  "fiery-rain": { label: "Fiery Rain", cost: 1, target: "all" },
  obstacle: { label: "Obstacle", cost: 1, target: "driver", attribute: "nerves", skill: "cool" },
  "rush-hour": { label: "Rush Hour", cost: 1, target: "driver", attribute: "focus", skill: "streetwise" },
  faster: { label: "Faster!", cost: 2, target: "all" },
  "jay-walker": { label: "Jay-Walker", cost: 2, target: "driver", attribute: "nerves", skill: "dexterity" },
  scramble: { label: "Scramble", cost: 2, target: "crew", attribute: "nerves", skill: "endure" },
  malfunction: { label: "Sudden Malfunction", cost: 2, target: "repair", attribute: "nerves", skill: "fix" },
  "explosive-weapons": { label: "Explosive Weapons", cost: 3, target: "driver" },
  "sixty-seconds": { label: "Gone in 60 Seconds", cost: 3, target: "all" }
} as const;
export type CoreChaseSpecial = keyof typeof CORE_CHASE_SPECIALS;
export const CORE_CHASE_SPECIAL_IDS = [
  "bump",
  "fiery-rain",
  "obstacle",
  "rush-hour",
  "faster",
  "jay-walker",
  "scramble",
  "malfunction",
  "explosive-weapons",
  "sixty-seconds"
] as const;

export interface CoreChaseRollOption {
  id: string;
  name: string;
  turn: CoreChaseTurn;
  actionTurn: number;
  gamble: boolean;
  modifier: number;
  ignoresNervous?: boolean;
  special?: { id: string; label: string; attribute: string; skill: string };
}

export interface CoreChaseView {
  id: string;
  version: number;
  name: string;
  turn: CoreChaseTurn;
  actionTurn: number;
  heroes: { id: number; name: string; rolled: boolean; driver: boolean; rideId?: number; skipsAction?: boolean }[];
  yourHeroId?: number;
  speed: number;
  filled: number;
  need?: number;
  countdown?: number;
  minimumSpeed: boolean;
  minimumRoll?: number;
  minimumTarget?: number;
  actionDeadline?: number;
  result?: "won" | "lost";
  note?: string;
  ride?: { name: string; armor: number };
  rides: {
    id: number;
    name: string;
    armor?: number;
    driverId: number;
    heroes: number[];
    status?: "stopped" | "destroyed";
  }[];
  special?: { label: string; rideId: number; heroes: number[]; driverChoice: boolean };
  rideRescue?: { rideId: number; name: string; spotlight?: number };
  driverFeats?: { adrenaline: number; carJump: boolean; crazyStunt: boolean; barrier: boolean };
  director?: { adrenaline: number; hotBoxes: number[]; reactionDifficulty: CoreDifficulty };
}

export interface CoreChaseSetup {
  heroes: { id: number; name: string }[];
  rides: { id: number; name: string; speed: number; armor: number }[];
}

export function hasCorePersonalRide(sheet: Record<string, unknown>, keys: readonly string[]) {
  return keys.some((key) => {
    const value = sheet[key];
    return (
      value === true ||
      (typeof value === "string" && value.trim() !== "") ||
      (typeof value === "number" && (key === "ride.speed" || value > 0))
    );
  });
}

export function coreRideArmorValues(sheet: Record<string, unknown>, prefix = "") {
  return {
    capacity: sheet[`${prefix}armor-capacity`] ?? (sheet[`${prefix}type.armored`] === true ? 6 : 3),
    lost: sheet[`${prefix}armor-lost`] ?? 0
  };
}

export function chaseActionChange(roll: MatchingPoolResult) {
  if (roll.successes.some(({ count }) => count >= 6)) return "win";
  const successes = coreSuccessValue(roll);
  if (successes >= 27) return 3;
  if (successes >= 9) return 2;
  if (successes >= 3) return 1;
  return successes ? 0 : -1;
}

export function chaseSpeedChange(speed: number, filled: number, change: number, eraseAtZero: boolean) {
  const next = speed + change;
  return {
    speed: Math.max(0, Math.min(6, next)),
    filled: eraseAtZero && next < 0 ? Math.max(0, filled + next) : filled
  };
}

export function chaseStartingSpeed(rides: number[], modifier: number) {
  const average = rides.length ? rides.reduce((total, speed) => total + speed, 0) / rides.length : 0;
  return Math.max(0, Math.floor(average) + modifier);
}
