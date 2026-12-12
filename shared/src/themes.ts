import type { DiceAppearance } from "./dice-3d.js";

export const THEME_API = 1;
export const themeColors = [
  "bg",
  "surface",
  "rail",
  "text",
  "muted",
  "line",
  "accent",
  "accent-soft",
  "button-text",
  "friendly",
  "hostile",
  "dice-match-1",
  "dice-match-2",
  "dice-match-3",
  "dice-match-4"
] as const;

export type StyleGroup = "base" | "fonts" | "cursors" | "effects" | "motion" | "graphics";
export interface ThemeLook {
  id: string;
  name: string;
  colors?: Partial<Record<(typeof themeColors)[number], string>>;
  scheme?: "light" | "dark";
  css: Partial<Record<StyleGroup, string>>;
}
export interface ThemeDesign {
  hash: string;
  version: string;
  author?: string;
  description?: string;
  homepage?: string;
  source?: string;
  license?: string;
  copyright?: string;
  notices: string[];
  preview?: string;
  faces: string;
  looks: ThemeLook[];
}
export interface ThemeListing {
  id: string;
  name: string;
  version: string;
  url: string;
  sha256: string;
  description?: string;
  author?: string;
  license?: string;
  preview?: string;
  minApi?: number;
  releaseNotes?: string;
}
export interface ThemeDesignRef extends Pick<ThemeDesign, "hash" | "version" | "author" | "preview"> {
  compiler: number;
}
export interface InstalledTheme {
  designRef?: ThemeDesignRef;
  design?: ThemeDesign;
  id: string;
  name: string;
  room?: {
    scheme: "light" | "dark";
    colors: Record<(typeof themeColors)[number], string>;
  };
  dice?: DiceAppearance;
}

function fields(value: unknown, keys: readonly string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a JSON object.");
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw new Error("Unexpected field: " + key);
}
function color(value: unknown, key: string) {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value))
    throw new Error("Set " + key + " to a six-digit hex color, e.g. #243444.");
}

// Both the preview and the install boundary validate the same closed format.
export function parseTheme(input: unknown): InstalledTheme {
  fields(input, ["id", "name", "room", "dice"]);
  const { id, name, room, dice } = input as InstalledTheme;
  if (typeof id !== "string" || !/^installed-[a-z][a-z0-9-]{0,47}$/.test(id))
    throw new Error("Use an id like installed-harbor with lowercase letters, digits and hyphens.");
  if (typeof name !== "string" || !name.trim() || name.length > 64)
    throw new Error("Give the theme a name of 1–64 characters.");
  if (!room && !dice) throw new Error("Include a room palette, dice or both.");
  if (room !== undefined) {
    fields(room, ["scheme", "colors"]);
    if (room.scheme !== "light" && room.scheme !== "dark") throw new Error("Choose a light or dark scheme.");
    fields(room.colors, themeColors);
    for (const key of themeColors) color(room.colors[key], key);
  }
  if (dice !== undefined) {
    fields(dice, ["body", "ink", "accent", "finish"]);
    for (const key of ["body", "ink", "accent"] as const) color(dice[key], key);
    if (!["matte", "satin", "gloss"].includes(dice.finish)) throw new Error("Choose a matte, satin or gloss finish.");
  }
  return { id, name: name.trim(), room, dice };
}

export function parseThemeBundle(value: unknown) {
  const themes = (Array.isArray(value) ? value : [value]).map(parseTheme);
  if (!themes.length) throw new Error("No themes in this file.");
  if (new Set(themes.map((t) => t.id)).size !== themes.length) throw new Error("Each theme needs a unique id.");
  return themes;
}

// Only for records read from the instance. Uploads always use parseTheme.
export function readInstalledTheme(input: unknown): InstalledTheme {
  const record = input as InstalledTheme;
  if (!record?.design && !record?.designRef) return parseTheme(input);
  return record;
}
export * from "./theme-styles.js";

// The room and config sockets signal changes immediately. Other windows
// (including the separate Tables app) catch up on focus and while visible.
export function watchInstalledThemes(onChange: (themes: InstalledTheme[]) => void, initial?: InstalledTheme[]) {
  let last = JSON.stringify(initial);
  let pending: AbortController | undefined;
  async function refresh() {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    try {
      const response = await fetch("/api/themes", { signal: controller.signal });
      if (!response.ok) return;
      const value: unknown = await response.json();
      if (controller.signal.aborted || !Array.isArray(value)) return;
      const themes = value.map(readInstalledTheme);
      const next = JSON.stringify(themes);
      if (next !== last) {
        last = next;
        onChange(themes);
      }
    } catch {
      // Keep the last good palettes until the next refresh or reconnect.
    }
  }
  if (!initial) void refresh();
  window.addEventListener("focus", refresh);
  window.addEventListener("themes-updated", refresh);
  const timer = window.setInterval(() => {
    if (!document.hidden) void refresh();
  }, 60000);
  return () => {
    pending?.abort();
    window.clearInterval(timer);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("themes-updated", refresh);
  };
}

export function handleThemeEvent(type: unknown) {
  if (type === "ready" || type === "themes-updated") {
    window.dispatchEvent(new Event("themes-updated"));
    return true;
  }
  return false;
}
