import {
  THEME_IDS,
  BUILTIN_TABLE_TAGS,
  type CharacterSheetSection,
  type GroupViewOption,
  type GroupPageDefinition,
  HIRELINGS_VIEW,
  PARTY_VIEW,
  type AccountRole,
  type HelpGuideId,
  type MediaAsset,
  type RoomPlaylist,
  type MapNotation,
  type ServerEvent
} from "./wire.js";
export * from "./wire.js";
import type { DiceRules } from "./wire.js";
export * from "./capabilities.js";
export type ResultMode = "free" | "skill" | "save" | "sheet" | "separate";
export interface DiceResultRule {
  id: string;
  label: string;
  source: "total" | "natural";
  equals?: number;
  equalsField?: string;
  min?: number;
  max?: number;
  priority?: number;
  passed?: boolean;
  style?: "crit" | "success" | "failure";
}
/** Sheet buttons use canonical sums. Keep their displayed expression in sync with rolled limits. */
export function sheetRollExpression(expression: string, check?: DiceRules["skillCheck"]) {
  const limits = check?.modifierLimits ?? check?.tiers?.modifierLimits;
  const parts = /^(\d+d\d+)([+-]\d+)?$/.exec(expression);
  if (!limits || !check || !parts || parts[1] !== check.dice) return expression;
  const modifier = limitDiceModifier(Number(parts[2] ?? 0), limits);
  return check.dice + (modifier > 0 ? "+" + modifier : modifier || "");
}

import { groupAssetDefinitions } from "./group-assets.js";

export function refreshMaintenance() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("maintenance-change"));
}

/** A rejected GET may reach the client after maintenance has already ended. */
export function reportBlockedRead() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("maintenance-read-blocked"));
}

export * from "./character-items.js";
export * from "./character-warnings.js";
export * from "./item-traits.js";
export * from "./roll-tables.js";
export * from "./table-csv.js";
export * from "./table-markdown.js";
export * from "./table-tags.js";
export * from "./room-tags.js";
export * from "./system-rules.js";
export * from "./system-creation.js";
export * from "./system-versions.js";
export * from "./system-composition.js";
export * from "./group-composition.js";
export * from "./group-privacy.js";
export * from "./group-assets.js";
export * from "./character-context.js";
export * from "./sheet-field-values.js";
export * from "./calendar.js";
export * from "./dice-3d.js";
export * from "./core-dice-pool.js";
export * from "./core-difficulty.js";
export * from "./core-grit.js";
export * from "./core-spotlight.js";
export * from "./core-time-out.js";
export * from "./core-heat.js";
export * from "./core-plan-b.js";
export * from "./core-chase.js";
export * from "./core-supporting.js";
export * from "./core-hero-creation.js";
export * from "./core-hero-feats.js";
export * from "./core-advancement.js";
export * from "./core-combat.js";

export * from "./wiki-markdown.js";

/**
 * The systems compiled into the application: none. It ships a virtual tabletop,
 * and every game system it can run is installed at runtime from a repository of
 * its own.
 *
 * The list stays because the distinction is still meaningful and would be needed
 * again the moment a system did ship in the image. Nothing may read it to decide
 * what a server offers — ask the server, which reports that at `/api/status`.
 */
export const BUILTIN_SYSTEM_IDS = [] as const;

export type BuiltinSystemId = (typeof BUILTIN_SYSTEM_IDS)[number];

/**
 * A system's id. Deliberately a string rather than a union: an installed system
 * has an id this package cannot know, and every consumer resolves one through
 * the server's registry instead of matching it against a list.
 */
export type SystemId = string;

/**
 * What an installable system's id may look like. Lowercase, starts with a
 * letter, and short enough to sit in a URL and a filesystem path without
 * quoting. The same shape the built-in ids already have.
 */
export const SYSTEM_ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;

export function isSystemId(value: string): boolean {
  return SYSTEM_ID_PATTERN.test(value);
}

export type BuiltinThemeId = (typeof THEME_IDS)[number];
export type ThemeId = string;
export * from "./themes.js";
export * from "./theme-sample.js";
export * from "./theme-loader.js";

/** The guide an account sees first. Roles and guides share their names but not their meaning. */
export function helpGuideForRole(role: AccountRole): HelpGuideId {
  return role === "admin" ? "admin" : role === "gm" ? "gm" : "player";
}

export type NewMapNotation = MapNotation extends infer Notation
  ? Notation extends MapNotation
    ? Omit<Notation, "id">
    : never
  : never;
/** Incremental changes to a single map. */
export type MapNotationEvent = Extract<
  ServerEvent,
  { type: "map-notation-added" | "map-notation-removed" | "map-notations-cleared" }
>;

/**
 * What the room plays through: the chosen playlist in its own order, or every
 * track when none is chosen. A playlist naming a track that has since gone is
 * simply shorter, so a deleted track never leaves a hole in the running order.
 */
export function playlistTracks(
  tracks: readonly MediaAsset[],
  playlists: readonly RoomPlaylist[],
  playlistId: number | null
) {
  const chosen = playlistId ? playlists.find((entry) => entry.id === playlistId) : undefined;
  if (!chosen) return [...tracks];
  return chosen.trackIds.flatMap((id) => tracks.filter((track) => track.id === id));
}

/** A restricted rest can only restore pools allowed by every active limit. */
export function recoveryOption(
  recovery: NonNullable<CharacterSheetSection["recovery"]>,
  choice: NonNullable<NonNullable<CharacterSheetSection["recovery"]>["partial"]>["options"][number],
  sheet: Record<string, unknown>
) {
  const limits = recovery.limits?.filter((limit) => sheet[limit.field] === true);
  if (!limits?.length) return choice;
  const rolls = choice.rolls.filter((roll) => limits.every((limit) => limit.allow.includes(roll.current)));
  return rolls.length ? { ...choice, rolls, clearOne: false } : undefined;
}

/** A full recovery edits only the listed fields. Incomplete maxima leave the sheet untouched. */
export function fullRecoveryChanges(
  recovery: NonNullable<CharacterSheetSection["recovery"]>,
  sheet: Record<string, unknown>
) {
  const changes: Record<string, unknown> = {};
  const limits = recovery.limits?.filter((limit) => sheet[limit.field] === true) ?? [];
  for (const { current, maximum } of recovery.pools) {
    if (limits.some((limit) => !limit.allow.includes(current))) continue;
    const raw = sheet[maximum];
    if ((typeof raw !== "number" && typeof raw !== "string") || !String(raw).trim()) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return undefined;
    if (sheet[current] !== value) changes[current] = value;
  }
  if (!limits.length) for (const key of recovery.clear) if (sheet[key] === true) changes[key] = false;
  for (const option of recovery.partial?.options ?? [])
    if (sheet[option.usedField] === true) changes[option.usedField] = false;
  return changes;
}

/**
 * The tabs a group page offers, read from what the system declares rather than
 * from its name. A system with only hirelings gets two, as Cairn does; one that
 * also tracks obligations and owns ships gets a tab for each, as Monolith does.
 *
 * Every kind of shared property contributes a tab, so a system that declares a
 * stronghold beside its ships gets one with no change here — and an installed
 * system gets whatever it declares, which a list of Monolith's own tabs could
 * never have given it.
 */
export function groupViewsForDefinition(definition: GroupPageDefinition | undefined): GroupViewOption[] {
  const views = [PARTY_VIEW];
  if (definition?.hirelings || definition?.sections.length)
    views.push({ id: HIRELINGS_VIEW, label: definition.label ?? definition.hirelings?.label ?? "Group" });
  if (definition?.obligations) views.push({ id: "obligations", label: definition.obligations.label });
  for (const asset of groupAssetDefinitions(definition)) views.push({ id: asset.kind, label: asset.label });
  return views;
}

/** One kept d20 after opposing extra dice cancel. */
export function savePoolExpression(success: "equal-or-under" | "equal-or-over", net: number) {
  if (!net) return "1d20";
  const keepLow = (success === "equal-or-under") === net > 0;
  return `${1 + Math.abs(net)}d20${keepLow ? "kl1" : "kh1"}`;
}

/**
 * How a table is named in chat and in the roller. Many source headings already
 * carry their die, as "Character Traits (d10)" does, so it is not repeated.
 */
export function rollTableLabel(name: string, dice: string) {
  return new RegExp(`\\(\\s*${dice}\\s*\\)`, "i").test(name) ? name : `${name} (${dice})`;
}

/** @deprecated Use `BUILTIN_TABLE_TAGS`; kept while callers migrate. */
export const TABLE_TAGS = BUILTIN_TABLE_TAGS;

export type BuiltinTableTag = (typeof BUILTIN_TABLE_TAGS)[number];

/** A tag is identified by its slug, so tags added by an instance are first class. */
export type TableTag = string;

/** Lower-case words joined by single hyphens, matching the built-in vocabulary. */
export const TABLE_TAG_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export * from "./dcc-abilities.js";
export * from "./dcc-check.js";
export * from "./dcc-advancement.js";
export * from "./attack-maneuver.js";
export * from "./dcc-attack.js";
export * from "./dcc-inventory.js";
export * from "./dcc-spell-entries.js";
export * from "./dcc-cleric-roll.js";
export * from "./dcc-mercurial-actions.js";

export function limitDiceModifier(value: number, limits?: { min: number; max: number }) {
  return limits ? Math.max(limits.min, Math.min(limits.max, value)) : value;
}
