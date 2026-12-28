import type { RangedWeaponIcon, WeaponRangeRules } from "./character-items.js";
import type { CharacterWarningRule } from "./character-warnings.js";
import type { CharacterCreationDefinition } from "./system-creation.js";
import type { RoomRuleSettings, SystemOptionalRule } from "./system-rules.js";
import { groupAssetDefinitions } from "./group-assets.js";

export interface MaintenanceState {
  enabled: boolean;
  message: string;
}

export const MAINTENANCE_MESSAGE_LIMIT = 500;
export const DEFAULT_MAINTENANCE_MESSAGE = "The server is temporarily unavailable for maintenance.";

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

export interface CoreRoulettePending {
  checkId: string;
  characterId: number;
  messageId?: number;
  rescuerName?: string;
  rescuers?: { characterId: number; name: string }[];
}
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
export const THEME_IDS = [
  "used",
  "grim",
  "shinji",
  "production-type",
  "roanapur-1995",
  "chinese-cigarettes",
  "classic-dungeons",
  "christmas-town",
  "paper",
  "jacaranda"
] as const;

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
export type RoomRole = "gm" | "player";
export type AccountRole = "admin" | "gm" | "player";

export interface Account {
  id: number;
  username: string;
  isAdmin: boolean;
  role: AccountRole;
}

export interface RoomSummary {
  id: number;
  name: string;
  slug: string;
  system: SystemId;
  /** What that system calls itself, so nothing has to keep its own list of names. */
  systemName: string;
  theme: ThemeId;
  role: RoomRole;
  assumedAdmin?: boolean;
  archived: boolean;
  calendarEnabled: boolean;
  mapNotationEnabled: boolean;
  musicEnabled: boolean;
  wikiEnabled: boolean;
  affectedCharacterCount?: number;
  showOtherRoomCharacters?: boolean;
  /** Absent when the system has no character wizard. */
  characterWizardOnEntry?: boolean;
  dice3dEnabled?: boolean;
  /** Default set used when a person follows the room dice theme. */
  dice3dTheme?: import("./dice-3d.js").DiceThemeId | "room";
  dice3dPresentation?: import("./dice-3d.js").DicePresentationPolicy;
  /**
   * Where this room stands on each of its system's optional rules, already
   * resolved: the room's own setting, the rule's default, or on regardless for a
   * rule the system requires. A client never has to work that out for itself.
   */
  rules: RoomRuleSettings;
}

/**
 * Room Config: the GM control panel that opens in its own tab. Its sections are
 * named here because the server decides which of them a room has and the client
 * deep-links to them by name, so the two must agree on the spelling.
 */
export const ROOM_CONFIG_SECTIONS = [
  "books",
  "module-cleanup",
  "library",
  "wiki",
  "npcs",
  "items",
  "calendar",
  "playlists",
  "hirelings",
  "assets",
  "campaign"
] as const;

export type RoomConfigSectionId = (typeof ROOM_CONFIG_SECTIONS)[number];

/**
 * How an account reaches a room's configuration. This is not a membership role:
 * an admin configures a room without belonging to it, and is never a member of
 * it as a result.
 */
export type RoomConfigAccess = "gm" | "admin";

/** The room setting a switched-off section is waiting on. */
export type RoomConfigToggle = "calendarEnabled" | "musicEnabled" | "wikiEnabled";

export interface RoomConfigSection {
  id: RoomConfigSectionId;
  label: string;
  hint: string;
  /**
   * False for a section the room has switched off. It is still listed, carrying
   * the setting that turns it on, because the panel is where a GM goes looking
   * for it. A section the system does not have at all is left out entirely.
   */
  enabled: boolean;
  enabledBy?: RoomConfigToggle;
}

export interface RoomConfigRoom {
  id: number;
  name: string;
  system: SystemId;
  theme: ThemeId;
  archived: boolean;
  calendarEnabled: boolean;
  mapNotationEnabled: boolean;
  musicEnabled: boolean;
  wikiEnabled: boolean;
  characterWizardOnEntry?: boolean;
  rules: RoomRuleSettings;
  access: RoomConfigAccess;
  requiresPrivacyScreen?: boolean;
}

export interface RoomConfigPayload {
  room: RoomConfigRoom;
  system: {
    id: SystemId;
    name: string;
    shortName: string;
    glyph: string;
    partyLabel: string;
    /** The fields an NPC of this system has, so the panel edits a real statblock. */
    npcStatblock: NpcStatblockDefinition;
    /** What the system offers rather than imposes, so the panel can say why a section is there. */
    optionalRules: readonly SystemOptionalRule[];
  };
  sections: RoomConfigSection[];
  /**
   * The room's calendar, sent whether or not the room has switched it on, so the
   * panel can show what is already configured behind a switch that is off.
   */
  calendar: RoomCalendar;
}

/**
 * The written guides. Three are one per account role, and a fourth covers The
 * Devil's Tables, the table editor that runs beside the game. The ids are the
 * addresses the help pages are reached at, so the server and the client must
 * spell them the same way — and an account's role only picks which one opens
 * first. Any of them can be read by anyone signed in.
 */
export const HELP_GUIDES = ["player", "gm", "admin", "tables"] as const;

export type HelpGuideId = (typeof HELP_GUIDES)[number];

export interface HelpPage {
  /** Its address within the guide; "overview" is the guide's own README. */
  slug: string;
  title: string;
  markdown: string;
}

export interface HelpGuide {
  id: HelpGuideId;
  label: string;
  pages: HelpPage[];
}

export interface HelpPayload {
  /** The guide that opens first, from the reader's own account role. */
  viewerRole: AccountRole;
  guides: HelpGuide[];
}

/** The guide an account sees first. Roles and guides share their names but not their meaning. */
export function helpGuideForRole(role: AccountRole): HelpGuideId {
  return role === "admin" ? "admin" : role === "gm" ? "gm" : "player";
}

export const MAP_NOTATION_COLORS = ["#e53935", "#ffb300", "#43a047", "#1e88e5", "#8e24aa", "#f5f5f5"] as const;
export type MapNotationColor = (typeof MAP_NOTATION_COLORS)[number];

interface MapNotationBase {
  id: number;
  color: MapNotationColor;
}

export type MapNotation =
  | (MapNotationBase & { kind: "line"; points: { x: number; y: number }[] })
  | (MapNotationBase & {
      kind: "label";
      x: number;
      y: number;
      /** Optional for labels created before drag-sized text boxes were introduced. */
      width?: number;
      height?: number;
      text: string;
      fontSize: number;
    })
  | (MapNotationBase & { kind: "box" | "circle"; x: number; y: number; width: number; height: number });

export type NewMapNotation = MapNotation extends infer Notation
  ? Notation extends MapNotation
    ? Omit<Notation, "id">
    : never
  : never;

/** Incremental room events keep map clients synchronized without reloading every notation after each edit. */
export type MapNotationEvent =
  | { type: "map-notation-added"; mediaId: number; notation: MapNotation; clientMutationId?: string }
  | { type: "map-notation-removed"; mediaId: number; notationId: number }
  | { type: "map-notations-cleared"; mediaId: number };

export type CalendarEventCadence = "once" | "holiday" | "weekly" | "biweekly" | "monthly" | "interval";

export interface CalendarEvent {
  id: string;
  name: string;
  cadence: CalendarEventCadence;
  /**
   * One-based day of the week for a weekly event. For every other kind it is
   * the day of the month: a one-time event's, holiday's, or monthly event's
   * day, and the day of the date a biweekly or interval event counts its cycle
   * from.
   */
  day: number;
  /** Month of a one-time event or holiday, and of a counted event's anchor. */
  month?: number;
  /**
   * Year of a one-time event or of the date a biweekly or interval event is
   * anchored to. For a counted event it fixes one real day the cycle passes
   * through, which lets a GM choose which week it lands on.
   */
  startYear?: number;
  /** How many days apart an interval event's occurrences are. Only an interval event reads it. */
  intervalDays: number;
  /** How many days the event runs from the day it starts on. One is a single day. */
  durationDays: number;
  /** Kept from the players. A hidden event is taken out of the calendar before it leaves the server. */
  hidden: boolean;
}

export interface RoomCalendar {
  /** Monotonic server revision used to reject stale editor saves. */
  revision: number;
  year: number;
  month: number;
  day: number;
  /** Number of advances in one day. One means each advance moves to the next day. */
  segmentsPerDay: number;
  /** Zero-based segment currently in progress. */
  segment: number;
  daysPerWeek: number;
  daysPerMonth: number;
  dayNames: string[];
  monthNames: string[];
  segmentNames: string[];
  events: CalendarEvent[];
}

export type MediaKind = "map" | "scene" | "reference" | "audio";

export interface MediaAsset {
  id: number;
  roomId: number;
  kind: MediaKind;
  filename: string;
  displayName?: string | null;
  artist?: string | null;
  title?: string | null;
  album?: string | null;
  /** The track's place on its album, which is the order an album plays in. */
  trackNo?: number | null;
  mimeType: string;
  size: number;
  visible: boolean;
  createdAt: string;
  url: string;
  /** A small cached image for lists and pickers. Absent for non-image media. */
  thumbnailUrl?: string;
}

export type AudioRepeatMode = "off" | "all" | "one";

export interface AudioPlaybackState {
  /** The server advances CLI playback, even when a GM browser is open. */
  serverManaged?: boolean;
  trackId: number | null;
  playing: boolean;
  position: number;
  repeat: AudioRepeatMode;
  shuffle: boolean;
  /** The playlist being played through, or null for the room's whole library. */
  playlistId: number | null;
  updatedAt: string;
}

/** A named, ordered selection of the room's music. */
export interface RoomPlaylist {
  id: number;
  name: string;
  sortOrder: number;
  trackIds: number[];
}

export interface RoomAudioState {
  tracks: MediaAsset[];
  playback: AudioPlaybackState;
  playlists: RoomPlaylist[];
}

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

export interface MeterCheckResult {
  characterName: string;
  label: string;
  roll: number;
  before: number;
  after: number;
  maximum: number;
  passed: boolean;
  outcome: string;
  spinSound?: string;
  resultSound: string;
}

export interface PrivateRollClearPreview {
  roomId: number;
  roomName: string;
  privateCount: number;
  invisibleCount: number;
  lastId: number;
}

/** A public 2d6 result retains its original faces and appearance, without replay frames. */
export interface ChatDicePair {
  values: [number, number];
  appearance: import("./dice-3d.js").DiceAppearance;
  check: boolean;
}

export interface ChatMessage {
  pushReview?: boolean;
  pushSourceId?: number;
  rollClass?: DiceResultRule["style"];
  dicePair?: ChatDicePair;
  id: number;
  roomId: number;
  accountId: number;
  username: string;
  displayName: string;
  kind: "chat" | "roll" | "system";
  body: string;
  detail?: string;
  private?: boolean;
  rollVisibility?: "private" | "invisible";
  mercurialSource?: { messageId: number; index: number; option: number; target?: string; noSpellLost?: boolean };
  dccSkill?: import("./dcc-check.js").ThiefRoll;
  dccAttack?: import("./dcc-attack.js").DccAttackRecord;
  dccCast?: { characterId: number; spell: string; effects: number[]; rolledSteps?: string[] };
  meterCheck?: MeterCheckResult;
  keptMatchingResult?: KeptMatchingResult;
  createdAt: string;
}

export interface PresenceMember {
  accountId: number;
  username: string;
  displayName: string;
  activeCharacterId: number | null;
  role: RoomRole;
  online: boolean;
}
export type CharacterFieldKind = "text" | "number" | "checkbox" | "textarea" | "entries" | "vices";

/** One item of an `entries` field: a short title and free-form rules text. */
export interface CharacterEntry {
  /** Identifies a wizard grant independently of mutable text and manual copies. */
  creationGrant?: string;
  spellSource?: string;
  lostForDay?: boolean;
  catalogueId?: string;
  title: string;
  text: string;
}

export interface CharacterEntryOption {
  /** Also offer this catalogue entry during creation, optionally tied to a trained rating. */
  startingChoice?: { step: string; rating?: string };
  id: string;
  title: string;
  text: string;
  sourceLabel?: string;
  requires?: string[];
  /** Any one provider suffices: a whole book or an isolated Role offering this entry. */
  providers?: string[];
}

/** A declarative bestiary entry; its effects are resolved by the GM. */
export interface NpcCatalogueEntry {
  id: string;
  name: string;
  markdown: string;
  statblock: Record<string, string | number>;
  requires?: string[];
}

/** A Monolith vice, retaining each column of the authoritative VICES table. */
export interface CharacterVice {
  name: string;
  triggers: string;
  satisfying: string;
  custom?: boolean;
}

export interface CharacterFieldDefinition {
  key: string;
  label: string;
  kind: CharacterFieldKind;
  rulesQuery?: string;
  placeholder?: string;
  spendOptions?: readonly { label: string; cost: number }[];
  entryMarking?: {
    label: string;
    action: string;
    categories: readonly string[];
    field: string;
    ladder: readonly { atLeast: number; value: number }[];
  };
  /** Fixed text choices declared by the system; an empty value remains allowed. */
  options?: readonly { value: string; label: string; rulesQuery?: string }[];
  /** Starting value for a new character, never reapplied to existing sheets. */
  defaultValue?: string | number | boolean;
  /** Offer this clickable numeric meter as a manual encounter resource. */
  inEncounter?: boolean;
  /** Visual counter only; direct numeric editing remains available. */
  meter?: {
    max: number;
    /** Optional number field holding usable boxes. Missing/disabled fields leave the full track available. */
    capacityKey?: string;
    /** Allow direct track edits while keeping the numeric editor hidden. */
    clickable?: boolean;
    /** Hide the visible field label when the section already identifies the track. */
    hideLabel?: boolean;
    shape: "diamond" | "box" | "circle" | "shield" | "bolt" | "dollar";
    presentation?: "badge" | "strip" | "cylinder";
    /** Id of an imported sound to play while a cylinder spins. */
    spinSound?: string;
    /** Roll one die above the current count, then increment the counter once. */
    check?: {
      label: string;
      sides: number;
      successLabel: string;
      failureLabel: string;
      successSound: string;
      failureSound: string;
    };
    caption?: string;
    hint?: string;
    markers?: readonly { at: number; label: string; reminder?: string }[];
  };
  /** A number field that can open a configured system roll with this value as its target. */
  roll?: {
    kind: "save";
    label: string;
    /** A checked field adds one unfavorable die to a save from this sheet field. */
    unfavorableWhen?: string;
  };
}

export interface CharacterSheetSection {
  id: string;
  label: string;
  rulesQuery?: string;
  layout?: "paired-current-max" | "meters";
  hideHeader?: boolean;
  fields: readonly CharacterFieldDefinition[];
  advancement?: {
    label: string;
    sides: number;
    maximum: number;
    ratings: readonly string[];
    markSuffix: string;
    reportField: string;
    rewardField: string;
  };
  recovery?: {
    label: string;
    limits?: readonly { field: string; allow: readonly string[] }[];
    pools: readonly { current: string; maximum: string }[];
    clear: readonly string[];
    partial?: {
      reportField: string;
      options: readonly {
        label: string;
        usedField: string;
        clearOne?: boolean;
        rolls: readonly { current: string; sides: number; bonusDice?: readonly string[] }[];
      }[];
    };
  };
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

export interface CharacterListDefinition {
  key: string;
  label: string;
  rulesQuery?: string;
  slots: readonly string[];
  /** Stable type for each slot, used when catalogue entries name compatible slots. */
  slotTypes?: readonly string[];
  /** Slot indexes that begin a new group of slots, drawn starting on a fresh row. */
  groupStarts?: readonly number[];
  /** Show only filled slots on the sheet and edit the full set in a dialog. */
  editInDialog?: boolean;
  /** Rules headings whose priced tables stock this list's picker. */
  itemHeadings?: readonly string[];
  /** Categories under those headings that are not things a character carries. */
  skipCategories?: readonly string[];
  /**
   * Categories the book files as weapons. Everything under one is a weapon even
   * without a damage die, which is how a stun gun and a grenade qualify.
   *
   * Read when seeding `items.json` from the book and never again; an entry that
   * comes out wrong is fixed in the catalogue, which is the authority thereafter.
   */
  weaponCategories?: readonly string[];
  /** How this system states a weapon's reach, for reading one off its notation. */
  weaponRange?: WeaponRangeRules;
}

/** One entry from a system's priced tables, offered when filling a slot. */
export interface CharacterItem {
  requires?: string[];
  /**
   * Stable across regenerations, so anything that needs to point at an item —
   * a combatant's weapon, a shop, a loot table — has something to point at that
   * a reformatted rulebook cannot move. Derived from the system and the item's
   * name, because a rename is a content change worth noticing.
   */
  id: string;
  category: string;
  name: string;
  /** The parenthetical the book gives, such as "D8, bulky" or "Armor 2". */
  spec: string;
  detail: string;
  cost: string;
  bulky: boolean;
  /** Something a character attacks with, so combat can offer it as one. */
  weapon: boolean;
  /** The damage the item's parenthetical states, when it states any. */
  damage?: string;
  /** What else that parenthetical says of a weapon, in the book's own words. */
  traits?: readonly string[];
  /** Its reach: `Melee`, the system's own notation, or `unknown`. */
  range?: string;
  /** Slot types named by the item's authoritative parenthetical, when present. */
  allowedSlotTypes?: readonly string[];
  /** What goes in the slot: the name with its spec, as the book writes it. */
  label: string;
}

/**
 * How a sheet is arranged on a wide screen.
 *
 * Omit it and sections fall into bands — stats together, short fields together,
 * wide ones below — which is what most sheets want and what every system had
 * before Monolith's four-rail arrangement was written in by name.
 *
 * `rails` is that arrangement, said in data: a narrow left rail, a highlighted
 * column, a right rail, and everything not named in the middle. The client
 * knows how to draw it; a system chooses it and says what goes where, the same
 * way it picks a theme rather than shipping one.
 */
export interface CharacterSheetRailsLayout {
  kind: "rails";
  /** When declared, the sheet opens in play mode. These fields stay editable. */
  playFields?: readonly string[];
  /** Section displayed beneath the character name beside the portrait. */
  headerSection?: string;
  /** Entry field keys rendered as separate, full-width sections above the sheet footer. */
  fullWidthEntries?: readonly string[];
  /** Section ids on the narrow left rail. */
  left?: readonly string[];
  /** Section ids in the highlighted column beside the middle. */
  feature?: readonly string[];
  /** What sits on the right rail. Lists named here are drawn there rather than below. */
  right?: {
    sections?: readonly string[];
    lists?: readonly string[];
  };
}

export interface CharacterSheetDefinition {
  /** Runtime-only save baselines, including optional fields that may appear between two edits. */
  protectedFields?: readonly { key: string; label: string }[];
  sections: readonly CharacterSheetSection[];
  lists: readonly CharacterListDefinition[];
  layout?:
    | CharacterSheetRailsLayout
    | {
        kind: "folio";
        title: string;
        identity: string;
        stats: readonly string[];
        main: readonly string[];
        aside: readonly string[];
      };
}

/**
 * A system's gear, resolved once and committed as `systems/<id>/items.json`
 * rather than re-read from the rulebook on every start.
 *
 * The book seeds it, but the generated file is authoritative afterwards: the
 * application loads it directly, and unusual readings are corrected there.
 * Parsing at runtime meant a reformatted heading could silently change the
 * catalogue in production; now a catalogue edit is explicit and every item has
 * an id that survives the reformat.
 *
 * Hand edits are intentional. `build:items` leaves an existing catalogue alone,
 * and its additive merge preserves entries already recorded there.
 *
 * Reached as `@devils-toys/system-<id>/items` rather than through the system
 * definition, because the generator reads those definitions to decide what to
 * write — a definition that carried its own catalogue could not be loaded until
 * the catalogue already existed.
 */
export interface SystemItemCatalog {
  system: SystemId;
  /** The rulebook the entries were read out of. */
  source: string;
  /** Items by the sheet list they stock, matching `CharacterListDefinition.key`. */
  lists: Readonly<Record<string, readonly CharacterItem[]>>;
  /**
   * Ids the catalogue has deliberately dropped — a book row replaced by better
   * entries, say — so seeding never brings them back. Removing an entry without
   * retiring it only lasts until the next `build:items`.
   */
  retired?: readonly string[];
}

export interface GroupFieldDefinition extends CharacterFieldDefinition {
  rulesQuery?: string;
}

export interface GroupSheetSection {
  id: string;
  label: string;
  /** Director-only group controls. Their keys must use the reserved $director. prefix. */
  visibility?: "gm";
  fields: readonly GroupFieldDefinition[];
}

/** A hull class a ship can be built at, and the stats that class fixes. */
export interface StarshipSizeDefinition {
  id: string;
  label: string;
  /** Holds of this size, which is its capacity for parts and cargo. */
  holds: number;
  /** Sheet values the size decides, reapplied whenever the size changes. */
  fixed: Readonly<Record<string, string | number>>;
  /** A short reminder of the class, shown once it is chosen. */
  note?: string;
}

/** One installable part, read from the system's own parts list. */
export interface StarshipPart {
  category: string;
  name: string;
  /** The parenthetical the book gives, such as "D10, bulky" or "+2 HUL". */
  spec: string;
  detail: string;
  cost: string;
  /** Bulky parts take two holds. */
  bulky: boolean;
  /** What goes in the hold: the name with its spec, as the book writes it. */
  label: string;
}

export interface StarshipSheetDefinition extends CharacterSheetDefinition {
  sizes?: readonly StarshipSizeDefinition[];
  /**
   * What every ship of any size starts with. Applied only where the sheet is
   * blank, so choosing a size never discards scores raised by modules.
   */
  baseValues?: Readonly<Record<string, string | number>>;
  /** Which list holds installable parts, and the parts on offer for it. */
  partsList?: string;
  parts?: readonly StarshipPart[];
}

/**
 * One kind of property a party shares. Ships are the only kind any system
 * declares today; a stronghold would be a second, and needs nothing but an entry
 * here — the storage keeps the kind on the row and the editors are drawn from
 * whatever sheet the kind names.
 */
export interface GroupAssetDefinition {
  /** Stable, and stored on every row of this kind. */
  kind: string;
  label: string;
  singularLabel: string;
  /** What an empty roster of them says. */
  emptyHint?: string;
  rulesQuery?: string;
  /** Alternative rules for this asset; the selected id lives in sheet.$profile. */
  profiles?: { id: string; label: string; requires: string[]; sheet: StarshipSheetDefinition }[];
  defaultProfile?: string;
  defaultProfilesByBase?: Record<string, string>;
  sheet: StarshipSheetDefinition;
}

/** One tab of the group page. */
export interface GroupViewOption {
  id: string;
  label: string;
}

/** The party roster, which every group page opens on. */
export const PARTY_VIEW: GroupViewOption = { id: "party", label: "Party Members" };

/** The hirelings roster, whatever a system calls the people on it. */
export const HIRELINGS_VIEW = "group";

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

export interface GroupPageDefinition {
  label?: string;
  sections: readonly GroupSheetSection[];
  hirelings?: {
    label: string;
    singularLabel: string;
    rulesQuery: string;
    creationHint: string;
    creationRoll?: {
      abilities: readonly {
        currentKey: string;
        maximumKey: string;
        dice: string;
      }[];
      hitProtection: {
        currentKey: string;
        maximumKey: string;
        dice: string;
      };
      weapon: string;
      finishingTouches?: {
        section: string;
        details: readonly string[];
        firstNames: readonly string[];
        lastName: string;
      };
    };
    sheet: CharacterSheetDefinition;
    levelUpHint: string;
  };
  /**
   * Standing debts, favours, and other things owed by the party as a whole.
   *
   * Declared rather than assumed, because the roster existed before anything
   * said which systems have one: the client showed it for Monolith by name and
   * for nobody else. A system that omits this has no obligations tab, and the
   * storage is untouched either way.
   */
  obligations?: {
    label: string;
    singularLabel: string;
    /** What an empty roster says, and the rules heading it points at. */
    emptyHint?: string;
    rulesQuery?: string;
  };
  /**
   * The one asset kind that predates `groupAssets`. Kept because every system
   * package states it, and because `groupAssetDefinitions` reads it as the
   * `starship` kind; a system gaining a second kind states `groupAssets` instead.
   */
  starshipSheet?: StarshipSheetDefinition;
  /** Every kind of shared property this system's party can own. */
  groupAssets?: readonly GroupAssetDefinition[];
}

export type SavePosition = "normal" | "advantage" | "disadvantage";

export interface SaveOutcomeLabels {
  success: string;
  failure: string;
}

/** One kept d20 after opposing extra dice cancel. */
export function savePoolExpression(success: "equal-or-under" | "equal-or-over", net: number) {
  if (!net) return "1d20";
  const keepLow = (success === "equal-or-under") === net > 0;
  return `${1 + Math.abs(net)}d20${keepLow ? "kl1" : "kh1"}`;
}

export type MatchingRollMove = "reroll" | "free-reroll" | "all-in";

export interface MatchingPoolResult {
  successes: { face: number; count: number; level: string }[];
  label: string;
  snakeEyes: number;
}

export interface MatchingRollProgress extends MatchingPoolResult {
  pool: number[];
  moves: MatchingRollMove[];
  nextToken?: string;
  expiresAt?: number;
  gamble: boolean;
  improved?: boolean;
  lostFace?: number;
  assessment?: import("./core-difficulty.js").CoreDifficultyAssessment;
  gambleHero?: string;
  shootingGamble?: { melee: string[]; nearby: string[] };
  dangerous?: boolean;
  dangerHero?: string;
  attackTarget?: import("./core-combat.js").CoreAttackTarget & {
    defenseDifficulty: import("./core-difficulty.js").CoreDifficulty;
  };
  encounterReaction?: boolean;
  combatFeats?: { combo?: boolean; punchReload?: boolean };
  coverMove?: { actionTurn: number; budget: number; options: import("./core-combat.js").CoreCoverOptions };
  protection?: boolean;
  chase?: { turn: import("./core-chase.js").CoreChaseTurn; actionTurn: number; special?: string };
  treatment?: { name: string };
  heroHealing?: { name: string; condition: string };
  repair?: { name: string };
  supporting?: { name: string };
}

export interface PendingMatchingResult extends MatchingPoolResult {
  token: string;
  accountId: number;
  displayName: string;
  turn: "action" | "reaction";
  pool: number[];
  moves: MatchingRollMove[];
  expiresAt: number;
  gamble: boolean;
  assessment?: import("./core-difficulty.js").CoreDifficultyAssessment;
}

export interface KeptMatchingResult extends MatchingPoolResult {
  turn: "action" | "reaction";
  pool: number[];
  gamble: boolean;
  automatic: boolean;
  assessment?: import("./core-difficulty.js").CoreDifficultyAssessment;
  remaining?: string[];
  notes?: string;
}

export interface FreeRollRules {
  allDiceByDefault?: boolean;
  sides?: Record<string, boolean>;
}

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
export interface DiceRules {
  sheetRolls?: { id: string; label: string; expression: string }[];
  /** Rules outside a preset must specify both the die and applicable roll modes. */
  results?: (DiceResultRule & { sides: number; count?: number; modes: ResultMode[] })[];

  freeRoll?: FreeRollRules;
  /** Default free-roll die and guidance, without interpreting a game's results. */
  defaultSides?: number;
  rollHint?: string;
  /** Optional d6 pool mode that reads each group of matching faces as a success. */
  matchingPool?: "directors-cut";
  /** Omit for systems without d20 saving throws. */
  save?: {
    sides: 20;
    success: "equal-or-under" | "equal-or-over";
    automaticSuccess: number;
    automaticFailure: number;
    automaticLabels?: SaveOutcomeLabels;
    poolLabels?: { favorable: string; unfavorable: string };
    opposedBest?: "lower" | "higher";
    push?: { module: string; conditions: readonly string[]; excludedUses: Record<string, string[]> };
    /** Save choices shown by the dice builder when a roll is not launched from the sheet. */
    types: readonly { id: string; label: string }[];
    outcomes: {
      normal: SaveOutcomeLabels;
      advantage?: SaveOutcomeLabels;
      disadvantage?: SaveOutcomeLabels;
    };
  };
  /** Cairn-family damage positions. Omit for systems that roll ordinary weapon damage. */
  damage?: {
    impairedSides: 4;
    enhancedSides: 12;
    multipleRolls: "keep-highest";
  };
  /** A named check preset in addition to the free-form dice builder. */
  skillCheck?: {
    dice: string;
    results?: DiceResultRule[];
    modifierLimits?: { min: number; max: number };
    success: "equal-or-over";
    defaultDifficulty: number;
    label: string;
    /** Fixed outcome bands for this preset and summed rolls of the same dice.
     * The weak hit starts at defaultDifficulty and the strong hit at strongHitAt. */
    tiers?: {
      miss: string;
      weakHit: string;
      strongHit: string;
      strongHitAt: number;
      /** Applied to the final modifier after all bonuses and penalties are combined. */
      modifierLimits?: { min: number; max: number };
    };
  };
}

export function limitDiceModifier(value: number, limits?: { min: number; max: number }) {
  return limits ? Math.max(limits.min, Math.min(limits.max, value)) : value;
}

/** Sheet buttons use canonical sums. Keep their displayed expression in sync with rolled limits. */
export function sheetRollExpression(expression: string, check?: DiceRules["skillCheck"]) {
  const limits = check?.modifierLimits ?? check?.tiers?.modifierLimits;
  const parts = /^(\d+d\d+)([+-]\d+)?$/.exec(expression);
  if (!limits || !check || !parts || parts[1] !== check.dice) return expression;
  const modifier = limitDiceModifier(Number(parts[2] ?? 0), limits);
  return check.dice + (modifier > 0 ? "+" + modifier : modifier || "");
}

export interface SystemSourceDocument {
  /** Stable within the owning system package. */
  id: string;
  /** Runtime source read by the application. */
  markdownFile: string;
  /** Canonical source used to audit the Markdown conversion. */
  canonicalFile?: string;
  /** Human-readable ledger of intentional differences from the canonical source. */
  correctionsFile?: string;
  /** Extracted rollable tables for this document, under raw/tables/. */
  tablesFile?: string;
  /** Modules required by every table in this document. */
  tablesRequires?: string[];
  license: string;
}

export interface SystemCompatibility {
  family: string;
  version: number;
}

/**
 * A compiled, provenance-aware slice of a system. Imports are deliberately
 * declarations rather than runtime installation: a future system can reference
 * a compatible module and the application can compose it at build time.
 */
export interface GameSystemContentModule {
  /** Globally stable, namespaced id such as "cwn/cyberware". */
  id: string;
  label: string;
  sourceDocumentId: string;
  /** Root headings owned by this module in its source document. */
  rootHeadings: readonly string[];
  classification: RoomRole;
  compatibility?: SystemCompatibility;
  /** Namespace reserved for module-owned character data and anchors. */
  storageNamespace: string;
  provides: readonly string[];
  requires: readonly string[];
  conflictsWith?: readonly string[];
  /** Native sheet fragments this module contributes; useful to a future composer. */
  characterSheet?: {
    sections?: readonly CharacterSheetSection[];
    lists?: readonly CharacterListDefinition[];
  };
}

/** One row of a random table: the die values it covers and its result cells. */
export interface RollTableRow {
  /** The die column exactly as the source writes it, such as "4-14" or "11". */
  label: string;
  min: number;
  max: number;
  cells: readonly string[];
  /** A table in the same set to roll immediately after this result. */
  nextTableId?: string;
}

/**
 * Where a table sits in the document it was parsed from, so an editor can rewrite
 * one table without re-emitting — and reformatting — everything around it.
 * Line numbers are zero-based and `tableEnd` is inclusive.
 */
export interface RollTableSource {
  /** The heading that owns the table, when the table has one above it. */
  heading: { line: number; level: number; text: string } | null;
  /** Full heading path above the table, used for provenance and access classification. */
  headingPath: readonly string[];
  /** The line holding this table's `<!-- tags: ... -->` comment, when it has one. */
  tagsLine: number | null;
  /** The table's header row. */
  tableStart: number;
  /** The table's last row. */
  tableEnd: number;
  /** The die column heading as written, kept so an untouched die is not restyled. */
  dieColumn: string;
  /** The die this table parsed as, for noticing when an edit changes it. */
  dice: string;
  /** Whether the owning heading has exactly one table, so renaming it is unambiguous. */
  soleTable: boolean;
}

export interface RollTable {
  /** Stable within its set; derived from the table's heading path. */
  id: string;
  name: string;
  /** The heading path above the table, for disambiguating repeated names. */
  section: string;
  /** The part of the book this table belongs to, such as "Character Creation". */
  category: string;
  /** A dice expression the server can roll, such as "d20" or "d44". */
  dice: string;
  /** Result column headings; the die column is not included. */
  columns: readonly string[];
  /** Controlled discovery tags applied by the system or custom-set metadata. */
  tags: readonly TableTag[];
  rows: readonly RollTableRow[];
  /** Only present on a freshly parsed table; never sent to the roller. */
  source?: RollTableSource;
}

export type RollTableSummary = Omit<RollTable, "rows" | "source"> & {
  rowCount: number;
  /** Rows written past what the stated die can roll, reported rather than hidden. */
  unreachableRows: number;
};

/**
 * How a table is named in chat and in the roller. Many source headings already
 * carry their die, as "Character Traits (d10)" does, so it is not repeated.
 */
export function rollTableLabel(name: string, dice: string) {
  return new RegExp(`\\(\\s*${dice}\\s*\\)`, "i").test(name) ? name : `${name} (${dice})`;
}

export type RollTableSetOrigin = "system" | "repository" | "custom";

/**
 * The discovery tags every instance starts with. They are seed data rather than
 * law: the vocabulary lives in the database and is editable, so a tag is any slug
 * the instance knows about.
 */
export const BUILTIN_TABLE_TAGS = [
  "fantasy",
  "scifi",
  "cyberpunk",
  "real-world",
  "character-building",
  "world-building",
  "random-encounter",
  "names",
  "gear",
  "loot"
] as const;

/** @deprecated Use `BUILTIN_TABLE_TAGS`; kept while callers migrate. */
export const TABLE_TAGS = BUILTIN_TABLE_TAGS;

export type BuiltinTableTag = (typeof BUILTIN_TABLE_TAGS)[number];

/** A tag is identified by its slug, so tags added by an instance are first class. */
export type TableTag = string;

/** Lower-case words joined by single hyphens, matching the built-in vocabulary. */
export const TABLE_TAG_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface TableTagDefinition {
  slug: TableTag;
  label: string;
  /** Seeded with the application and protected from deletion. */
  builtin: boolean;
  sortOrder: number;
}

export interface RollTableSet {
  /** "system:cairn", "repository:weather-omens", or "custom:12". */
  id: string;
  name: string;
  origin: RollTableSetOrigin;
  tables: readonly RollTableSummary[];
}

export type InitiativeModel = "none" | "side" | "individual" | "cards";

export interface InitiativeRules {
  model: InitiativeModel;
  cards?: {
    size: number;
    slotsFrom: string;
    firstRoundPicks?: boolean;
    waiting?: boolean;
    npcGroups?: boolean;
    retainLabel?: string;
    drawTwoLabel?: string;
  };
  sides?: readonly { id: string; label: string }[];
  sideOrder?: "fixed" | "roll";
  roll?: { dice: string; modifierFrom?: "best-dex" | "dex"; label: string };
  entrySave?: {
    label: string;
    appliesTo: "party";
    onFailure: "after-opponents" | "skip-first-turn";
    description: string;
  };
  tieBreak?: "party-wins";
  allowIndividualVariant?: boolean;
  note?: string;
}

export interface NpcStatblockField {
  key: string;
  label: string;
  kind: "number" | "text";
  inSummary?: boolean;
  /** Allows the GM to revise this text on an individual encounter snapshot. */
  editableInEncounter?: boolean;
}

/**
 * How a bestiary writes its creatures' numbers, and so which reader takes them
 * apart.
 *
 * `inline` is Cairn's and Monolith's shape — one comma-separated line, each part
 * a number and the word it belongs to, with anything left over read as an
 * attack: `8 HP, 1 ARMOR, 12 STR, bite (d8)`.
 *
 * `labelled` is CWN's — labels paired with values across a column-aligned block,
 * `HD 2 (9 HP)  AC 14/12  Atk +3`, where the spacing is what separates one pair
 * from the next.
 */
export const NPC_STATBLOCK_PARSERS = ["inline", "labelled"] as const;

export type NpcStatblockParser = (typeof NPC_STATBLOCK_PARSERS)[number];

export interface NpcStatblockDefinition {
  hitPointsKey: string;
  attackTables?: { preventRepeat?: boolean; field: string; byValue: Record<string, string> };
  armorKey?: string;
  /** Defaults to `inline`, which is what most of these books write. */
  parser?: NpcStatblockParser;
  /**
   * The fields holding what the creature fights with, in the order it brings
   * them to bear. The first is what it leads with and the second is its other
   * hand, which is the pair a character carries and the pair the rail draws.
   * A system that states one weapon and no more names one key.
   */
  weaponKeys?: readonly string[];
  /** How the statblock states an attack's reach, in the system's own words. */
  weaponRange?: WeaponRangeRules;
  fields: readonly NpcStatblockField[];
}

/**
 * The scores damage moves to once hit points run out, as Cairn and Monolith both
 * work. A system that does not spend attributes this way omits the block, and
 * nothing offers to damage them.
 */
export interface AttributeDamageDefinition {
  /** Names the dialog, in the words the system uses. */
  label: string;
  /** One line of why, shown above the scores. */
  note?: string;
  /**
   * The mark a failed save against one of these attributes leaves. Monolith's
   * critical damage is the case: spend past 0 HP, save against STR, and a
   * failure is a state the sheet carries rather than another number.
   */
  criticalDamage?: {
    /** Which attribute's save leaves it. */
    attributeId: string;
    /** The sheet field and statblock key it is recorded under. */
    key: string;
    label: string;
  };
  attributes: readonly {
    /** Stable id used by the API; the sheet and statblock keys may differ. */
    id: string;
    label: string;
    /** Character and hireling sheet keys. Both sheets use the same names. */
    currentKey: string;
    maximumKey: string;
    /** The NPC statblock field holding the same score, where there is one. */
    statblockKey?: string;
  }[];
}

/**
 * How much of a table roll the room sees. `public` shows the result to the GM
 * and tells players a roll happened, `private` does the same as an explicit
 * restricted choice, `invisible` tells players nothing, and `reveal` shows
 * everyone the text that was rolled.
 */
export const TABLE_ROLL_VISIBILITIES = ["public", "private", "invisible", "reveal"] as const;

export type TableRollVisibility = (typeof TABLE_ROLL_VISIBILITIES)[number];

export interface TableRollResult {
  setId: string;
  setName: string;
  tableId: string;
  tableName: string;
  dice: string;
  total: number;
  detail: string;
  row: RollTableRow | null;
  /** The row's cells as one line, or an empty string when nothing matched. */
  text: string;
  visibility: TableRollVisibility;
}

import type { SystemCapabilities } from "./capabilities.js";
export * from "./capabilities.js";
export interface GameSystem extends SystemCapabilities {
  dccAdvancement?: import("./dcc-advancement.js").DccAdvancement;
  coreHeroCreation?: import("./core-hero-creation.js").CoreHeroCreation;
  /** Room-scoped bases, books and dependencies, resolved without executing system content. */
  composition?: import("./system-composition.js").SystemComposition;
  entryCatalogues?: { fieldKey: string; options: CharacterEntryOption[] }[];
  /** Numeric custom dice, declarative and validated on install. */
  dice3d?: {
    version: 1;
    dice?: import("./dice-3d.js").CustomDie[];
    presentation?: import("./dice-3d.js").DicePresentationPolicy;
  };
  id: SystemId;
  name: string;
  shortName: string;
  glyph: string;
  defaultTheme: ThemeId;
  /** Invite players without an active character to use the wizard on room entry. */
  defaultCharacterWizardOnEntry?: boolean;
  tagline: string;
  /** Heading to focus when the dice builder links to this system's rolling rules. */
  rollRulesQuery: string;
  sourceDocuments: readonly SystemSourceDocument[];
  /** Inert audio assets carried by a repository or bundle, with portable credits. */
  sounds?: readonly {
    id: string;
    file: string;
    title: string;
    attribution: string;
    sourceUrl: string;
    license: string;
    licenseUrl: string;
  }[];
  contentModules: readonly GameSystemContentModule[];
  /** Compiled cross-system module references. Empty until imports are supported. */
  imports: readonly string[];
  compatibility?: SystemCompatibility;
  /** What this system calls the group of characters at the table. */
  partyLabel: string;
  characterSheet: CharacterSheetDefinition;
  /** Omit this definition to remove the Group tab for a system. */
  groupPage?: GroupPageDefinition;
  /**
   * The advisory notes this system's sheets earn, declared rather than computed.
   * A built-in may still build the array with ordinary TypeScript — CWN maps its
   * six abilities into twelve rules — but what it builds is data, which is what
   * lets an installed system carry the same thing as JSON.
   */
  warningRules: readonly CharacterWarningRule[];
  initiative: InitiativeRules;
  npcStatblock: NpcStatblockDefinition;
  /** Omit for a system where hit points are the only pool damage touches. */
  attributeDamage?: AttributeDamageDefinition;
  /** What a weapon that is not used in arm's reach is drawn as. */
  rangedWeaponIcon: RangedWeaponIcon;
  /**
   * Headings whose definition lists state what this system's weapon words mean.
   * Omit for a book that explains its words in prose alone; those are written
   * into `traits.json` by hand.
   */
  traitCatalog?: { headings: readonly string[] };
  abilities: readonly string[];
  gmOnlyHeadings: readonly string[];
  npcCatalog: {
    heading: string;
    entryLevel: number;
    exclude: readonly string[];
    entries?: NpcCatalogueEntry[];
  };
  /**
   * The table this system's vices are chosen from, named by its first column.
   * Like every other table, it is read out of the book rather than restated —
   * this only says that the system has one and what to look for. Omit it and
   * the sheet offers no vices, which is every system but Monolith today.
   */
  viceCatalog?: { column: string };
  /**
   * Random tables are read out of the system's authoritative Markdown rather
   * than restated here; this only records which ones to leave out and how the
   * set is labelled in the table switcher.
   */
  tableCatalog: {
    label: string;
    exclude: readonly string[];
    /** Tags inherited by every table parsed from this system catalog. */
    tags: readonly TableTag[];
  };
  /**
   * The rules this system offers rather than imposes, each naming the
   * application behaviour it switches on. A room decides where each one stands;
   * one the system marks `required` is on in every room and offers no switch.
   * Omit the field for a system that offers none.
   */
  optionalRules?: readonly SystemOptionalRule[];
  /**
   * The book's creation chapter as steps the application walks a player through.
   * Omit it and New character stays what it has always been: a blank sheet with
   * a placeholder name, which is still a perfectly good way to make one.
   */
  characterCreation?: CharacterCreationDefinition;
  dice: DiceRules;
}

export * from "./dcc-abilities.js";
export * from "./dcc-check.js";
export * from "./dcc-advancement.js";
export * from "./attack-maneuver.js";
export * from "./dcc-attack.js";
export * from "./dcc-inventory.js";
export * from "./dcc-spell-entries.js";
export * from "./dcc-cleric-roll.js";
export * from "./dcc-mercurial-actions.js";
