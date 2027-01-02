import type { ThemeId } from "@devils-toys/shared";

// Compatibility for saved content only. New selections use the active enums.
export const retiredThemes = new Map<string, ThemeId>([
  ["heroic", "used"],
  ["digital", "grim"]
]);

export const retiredDiceThemes = new Set([...retiredThemes.keys(), "midnight-gold", "sea-glass"]);
