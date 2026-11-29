export const CORE_HEAT_REASONS = {
  "turning-point": "Turning Point",
  showdown: "Showdown",
  loss: "Sad Goodbye",
  defeat: "Stinging Defeat",
  delay: "It’s Too Late",
  mistake: "Fatal Mistake"
} as const;

export const CORE_HEAT_EVENTS = ["turning-point", "showdown", "loss", "defeat", "delay", "mistake"] as const;
export type CoreHeatEvent = (typeof CORE_HEAT_EVENTS)[number];

export interface CoreHeatView {
  heat?: number;
  managed: boolean;
  needsStart: boolean;
  locked: boolean;
  featBonus: number;
  lastEvent?: string;
}
