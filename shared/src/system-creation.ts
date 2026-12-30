import type { SystemCapabilities, GuideAppearance } from "./capabilities.js";
/**
 * Character creation: the book's own creation chapter, declared as steps a
 * system lists and the application performs.
 *
 * A system declares it the way it declares everything else — as data. There is
 * no hook, no expression, and nothing evaluated: a step names a `kind` from the
 * list below, and each kind is a thing this build already knows how to do. A
 * step naming a kind this build has not got is refused at install rather than
 * skipped, because a wizard whose third screen silently never appears is worse
 * than one that will not install.
 *
 * The whole of it is optional. A system that declares nothing here keeps the
 * blank sheet and the placeholder name, which is how every system worked before
 * this existed and is still a perfectly good way to make a character.
 *
 * What a system declares is the first half of this file. The second half is what
 * a run of it produces — the ledger a half-built character carries and the
 * resolved definition a client is sent. Those are here rather than beside the
 * engine because they ride on a route a browser reads, and a payload declared
 * where only the server can reach it is a payload the client restates.
 */

import type { CharacterEntry, SystemId } from "./index.js";

/**
 * What a creation step may be. Deliberately short, and short for a reason: each
 * kind is here because one of the books in use actually does it, not because it
 * seemed general. Adding one is adding a screen the application can draw.
 */
export const SYSTEM_CREATION_STEPS = [
  "roll-scores",
  "roll-table",
  "packet",
  "grant",
  "save",
  "derive",
  "set",
  "text",
  "rules"
] as const;

export type SystemCreationStepKind = (typeof SYSTEM_CREATION_STEPS)[number];

/** Lower-case words joined by single hyphens, as every other id a system writes. */
export const SYSTEM_CREATION_STEP_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The character's name, which is a column on the row rather than a field on the
 * sheet. It is the one target a step may write that `characterSheet` does not
 * declare, so it needs a spelling the two cannot confuse — and a sheet that
 * declares a field of this name is refused at install rather than quietly
 * shadowed.
 */
export const CREATION_NAME_KEY = "$name";

interface CreationStepBase {
  /** Unique within the system. It is what the ledger records against, so it is as permanent as an optional rule's id. */
  id: string;
  label: string;
  hint?: string;
  /** The heading in the book that explains this step, shown beside it. */
  rulesQuery?: string;
  /**
   * True where the book itself calls the step optional — Monolith's finishing
   * touches and its vices both say so. Every step can be skipped regardless;
   * this only says which ones the book expects to be.
   */
  optional?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Where a total comes from                                                     */
/* -------------------------------------------------------------------------- */

/**
 * A table is read at a total, and that total is either rolled on the table's own
 * die or taken from a step that already rolled one.
 *
 * The second is not a convenience. Monolith prints each background's signature
 * gear against a die column reading `1 HP` through `6 HP`: it is read at the Hit
 * Protection the character already rolled, not rolled again. One roll, two
 * tables. `fromStep` must name an earlier step that rolls, which is checked at
 * install — nothing here computes a total, and nothing reads one that does not
 * exist yet.
 */
export interface CreationRollSource {
  fromStep?: string;
}

/* -------------------------------------------------------------------------- */
/* The steps                                                                    */
/* -------------------------------------------------------------------------- */

export interface CreationScore {
  label: string;
  /** The dice expression, such as `3d6`. */
  dice: string;
  currentKey: string;
  /** Omit for a score the sheet keeps no maximum of. */
  maximumKey?: string;
}

/**
 * What a player may do with the numbers **after they are rolled**. Both forms are
 * a book's own words: Monolith and Cairn let you swap any two results, and
 * Cities Without Number lets you replace one of them with a 14.
 *
 * The rearrangement happens in the browser over numbers the server rolled, and
 * what comes back is checked against what was rolled. That check is the only
 * thing between the ledger and a fiction, which is why the rules for it are here
 * rather than in the client that draws them.
 */
export type CreationRearrange = { kind: "swap"; count: number } | { kind: "substitute"; value: number; count: number };

/**
 * A set of numbers offered **instead of rolling**, assigned across the scores as
 * the player likes. Cities Without Number's is 14/12/11/10/9/7.
 *
 * It is not a `rearrange`, and the difference is the whole of it: a rearrangement
 * is checked against the multiset the dice produced, so an array checked that way
 * would reject every assignment of itself and leave a step rolling numbers the
 * player could never keep. Taking the array is choosing not to roll — which is
 * also why CWN can say that a score taken from the array may not be substituted
 * with a 14 later, and why nothing here has to enforce that separately.
 */
export interface CreationScoreArray {
  values: readonly number[];
  /** What the choice is called, where the book names it. */
  label?: string;
}

export interface CreationRollScoresStep extends CreationStepBase {
  kind: "roll-scores";
  scores: readonly CreationScore[];
  /** Assign each roll to an unused destination before revealing the next die pool. */
  sequential?: boolean;
  rearrange?: CreationRearrange;
  /** Offered beside the dice as the other way to fill these scores in. */
  array?: CreationScoreArray;
}

/**
 * Which table is rolled on: one named table, one chosen at random from several,
 * or one at a fixed position under the section an earlier packet chose.
 * Monolith picks between its three first-name tables the second way and walks
 * the three tables under its selected background the third way.
 *
 * Exactly one of the three, and the type says so rather than leaving it to a
 * check. A roll naming none would pass every static table cross-reference and
 * then roll nothing at all, which is the sort of thing that is found by a
 * player looking at an empty box.
 */
export type CreationTableChoice =
  | { table: string; firstOf?: never; fromPacket?: never; position?: never }
  | { table?: never; firstOf: readonly string[]; fromPacket?: never; position?: never }
  | {
      table?: never;
      firstOf?: never;
      /** An earlier packet whose chosen section owns the table. */
      fromPacket: string;
      /** One-based position among the chosen section's tables. */
      position: number;
    };

/**
 * Which column is read: one named column, the first where none is named, or one
 * chosen at random from several.
 *
 * The choice `firstOf` makes between tables, one level down. Cairn has a single
 * name table carrying `Female Name` and `Male Name` as two of its four columns,
 * so the thing Monolith says with three tables Cairn says with two columns of
 * one. Rolling both and joining them into a name is not the same instruction:
 * the book asks for one name, and two joined steps accumulate.
 *
 * Exactly one of the two, made unrepresentable rather than checked, for the
 * reason `CreationTableChoice` is.
 */
export type CreationColumnChoice =
  { column?: string; columnFirstOf?: never } | { column?: never; columnFirstOf: readonly string[] };

export type CreationTableRoll = CreationTableChoice &
  CreationColumnChoice &
  CreationRollSource & {
    /**
     * Let the player say which of `firstOf`'s tables is rolled, rather than
     * leaving it to the same coin the server would have flipped.
     *
     * Monolith's three first-name tables are the case this exists for: which of
     * them a character's name comes off is a decision about the character, not
     * a die roll, and a player who rolled a name off the wrong one of them has
     * to roll again until the coin agrees with them. Nothing else changes — the
     * chosen table is still rolled on the server, and a roll that names no
     * choice still chooses at random, which is what a system declaring nothing
     * here has always got.
     *
     * Only one entry in a step may declare it, because one roll of a step
     * carries one choice.
     */
    choose?: boolean;
    /** Where this one result is written. Omit to show it and write it nowhere. */
    field?: string;
    /**
     * A sheet list the result is **offered** into, on the terms a `packet`'s
     * gear bullets are offered on: matched against the room's catalogue where
     * the name matches, left as the book's own words where it does not, and
     * never stowed until the player takes it. Cairn's seven starting-gear rolls
     * are all inventory items, and a rolled item that can only be written to a
     * text box is one the player retypes into a slot themselves.
     */
    stowInto?: string;
  };

export interface CreationJoin {
  field: string;
  separator: string;
  /**
   * Write each line as `<name>: <result>`, so a box holding several rolls says
   * where each of them came from.
   *
   * Which name depends on what the step rolled, and the two are not
   * interchangeable. Monolith's five finishing touches are five separate
   * tables, so the table's name is the label. Cairn's ten traits are ten
   * columns of one table: prefixed by table they would read `Character Traits
   * (d10)` ten times over, and unprefixed they are ten bare words — and row 1 of
   * that table is `Ambitious` under both **Virtue** and **Reputation**, so the
   * caption is the only thing between two identical words.
   */
  prefixWith?: "table" | "column";
}

/**
 * A sheet's `entries` field offered as a home for a reviewed result.
 *
 * The third destination beside a slot and the description box, and the one the
 * other two could never be: Monolith's backgrounds roll a talent off a table
 * whose rows read `**Hot-Wiring:** You know how to cross the right wires`, and
 * a talent is neither a thing you carry nor a line about your face. Filed as
 * gear it takes up a slot it should not; filed as description it is a sentence
 * in a box with five others, and the Talents panel the sheet already draws
 * stays empty.
 *
 * `creationEntryFrom` is what splits one into a title and a body, and it is
 * shared rather than restated in the browser so the preview a player is shown
 * before they file it is the same parse the server performs when they do.
 */
export interface CreationEntryDestination {
  /** An `entries` field on the sheet, such as Monolith's `abilities`. */
  field: string;
}

/**
 * A reviewed result as an `entries` field holds it: the words before the first
 * colon as its name, and everything after as what it does.
 *
 * A book bolds the name it is about to define — `**Hot-Wiring:** …` — so the
 * emphasis around the title is taken off with it rather than left sitting in
 * the middle of a name. A line with no colon at all defines nothing: it is kept
 * as the entry's own name where it is short enough to read as one, and as an
 * untitled body where it is a sentence, because a talent called "You know how
 * to cross the right wires to get vehicles running" is not a name.
 */
const EMPHASISED_TITLE = /^(\*{1,3}|_{1,3})\s*([^*_]+?)\s*:?\s*\1\s*:?\s*([\s\S]*)$/;
const PLAIN_TITLE = /^([^:\n]+?)\s*:\s*([\s\S]*)$/;
/** Longer than this and a colonless line is a sentence rather than a name. */
const ENTRY_TITLE_LIMIT = 60;

export function creationEntryFrom(text: string): CharacterEntry {
  const line = text.trim();
  const emphasised = EMPHASISED_TITLE.exec(line);
  if (emphasised) return { title: emphasised[2].trim(), text: emphasised[3].trim() };
  const plain = PLAIN_TITLE.exec(line);
  if (plain) return { title: plain[1].trim(), text: plain[2].trim() };
  return line.length <= ENTRY_TITLE_LIMIT ? { title: line, text: "" } : { title: "", text: line };
}

export interface CreationRollTableStep extends CreationStepBase {
  kind: "roll-table";
  /** The part of the book the tables are read from, matching a table's section or category. */
  section: string;
  tables: readonly CreationTableRoll[];
  /** Collect every result into one field, for a sheet with one box rather than five. */
  joinInto?: CreationJoin;
  /** An `entries` field a reviewed result may be filed in, beside a slot and the description. */
  entryInto?: CreationEntryDestination;
  /**
   * Let the player replace the joined result with their own words. The generated
   * result remains the starting value, so this is one editable answer rather
   * than a separate custom-value step.
   */
  editable?: { placeholder?: string; multiline?: boolean; stowInto?: string; listSuggestions?: boolean };
}

/**
 * Choose one of the sections under a heading, and take what it owns.
 *
 * This is the one composite kind, and it exists because "roll 1D12, consult the
 * corresponding background, then roll on all the tables listed under it" is a
 * single instruction in two of the three books in use. A system may instead set
 * `rollTablesUnder: false` and walk those tables through later roll-table steps
 * using `fromPacket`, as Monolith does. The options are enumerated from the
 * book's own headings and the tables filed beneath them; nothing about them is
 * restated in `system.json`, which is what stops the list of backgrounds
 * existing in two places.
 */
export interface CreationPacketStep extends CreationStepBase {
  kind: "packet";
  /** The heading whose sections are the options, such as `BACKGROUNDS`. */
  under: string;
  /** Additional option sections supplied by enabled books. */
  additionalSections?: readonly string[];
  /** Ordered draw tables. The first available table names the chosen option in its first column. */
  drawTables?: readonly string[];
  /** Offered as a roll as well as a choice. Omit where the book only ever lets you pick. */
  dice?: string;
  /** The sub-heading to show as an option's description, such as `PROFILE`. */
  prose?: string;
  /** The sub-heading whose bullets become the gear checklist, such as `STARTING GEAR`. */
  grantFrom?: string;
  /** Roll every rollable table the chosen section owns. Defaults to true; a packet is usually its tables. */
  rollTablesUnder?: boolean;
  /**
   * Tables under the chosen section that are read at an earlier step's roll
   * rather than rolled. `position` is one-based and in the book's own order,
   * which is the only handle there is: the twelve tables Monolith reads at the
   * HP roll share no name, no column, and no tag with the twenty-four beside
   * them that are rolled normally.
   */
  reuse?: readonly { position: number; fromStep: string }[];
  /**
   * The sheet list `grantFrom`'s bullets are offered into. A matched item could
   * be filed by the catalogue entry it resolved to, but an unmatched one has
   * nothing to go on — and guessing at the first list is wrong on any sheet with
   * two, which Monolith's equipment and augmentations already are.
   */
  listKey?: string;
  /** Offer the packet's rolled table results for later gear review as well as its prose bullets. */
  offerTableResults?: boolean;
  /** Where the chosen section's name goes, and where its rolled results are collected. */
  into?: { field?: string; joinInto?: CreationJoin };
}

export interface CreationGrantRoll {
  dice: string;
  field: string;
  label: string;
}

/**
 * Fixed starting gear, and the money that comes with it.
 *
 * `items` names catalogue ids where the book priced the thing and free text
 * where it did not. A slot holds a plain string either way, so an unmatched name
 * is not a failure — it is what the slot would have held if the player had typed
 * it.
 */
export interface CreationGrantStep extends CreationStepBase {
  kind: "grant";
  requiredEntriesFrom?: Readonly<Record<string, number | "all">>;
  entryChoices?: CreationEntryChoices;
  loadouts?: {
    field: string;
    dice: string;
    groups: Readonly<
      Record<
        string,
        {
          roll: readonly CreationGrantRoll[];
          sets: readonly { name: string; lists: Readonly<Record<string, readonly (string | readonly string[])[]>> }[];
        }
      >
    >;
  };
  /** The sheet list the items are stowed in. Omit for a step that only rolls money. */
  listKey?: string;
  /**
   * Each entry is matched against the room's item catalogue by id, by the label
   * the catalogue renders, and by plain name, and falls back to the text itself
   * where none of those hit. A slot holds a plain string either way, so a book
   * that priced nothing still grants what it says it grants.
   */
  items?: readonly string[];
  roll?: readonly CreationGrantRoll[];
  /** Earlier steps whose offered gear is copied into this step for one final review. */
  reviewFrom?: readonly string[];
  /**
   * Let the final review file an offered result as character description instead
   * of gear. The step's `listKey` (or the candidate's own list) is the other
   * destination, so the UI can present one explicit choice between the two.
   */
  describeInto?: { field: string; separator: string };
  /** An `entries` field a reviewed result may be filed in, beside a slot and the description. */
  entryInto?: CreationEntryDestination;
}

/**
 * A step nested inside a save. Not a save itself: a branch that needs a branch
 * is a book worth looking at before it is a feature, and one level is what
 * Monolith's "make a WIL save, and on a failure roll for a vice" needs.
 */
export type CreationNestedStep =
  | CreationRollScoresStep
  | CreationRollTableStep
  | CreationPacketStep
  | CreationGrantStep
  | CreationDeriveStep
  | CreationSetStep
  | CreationTextStep
  | CreationRulesStep;

export interface CreationEntryChoices {
  /** Resolved by the server from this room's enabled catalogue entries. */
  catalogue?: readonly CharacterEntry[];
  requires: { field: string; value: string };
  ratingStep: string;
  common: readonly string[];
  byRating: Readonly<Record<string, readonly string[]>>;
  maximum: number;
  entryText: string;
  marking?: { label: string; field: string; ladder: readonly { atLeast: number; value: number }[] };
}

export function eligibleCreationEntries(
  rule: CreationEntryChoices,
  sheet: Readonly<Record<string, unknown>>,
  records: Readonly<Record<string, CreationStepRecord>>
) {
  if (sheet[rule.requires.field] !== rule.requires.value) return undefined;
  const source = records[rule.ratingStep];
  const rating = !source?.skipped && source?.selectedRatings?.find((key) => Object.hasOwn(rule.byRating, key));
  if (!rating) return undefined;
  return [...rule.common, ...rule.byRating[rating]];
}

export function creationMarkLimit(rule: CreationEntryChoices, sheet: Readonly<Record<string, unknown>>) {
  const marking = rule.marking;
  if (!marking) return 0;
  return entryMarkLimit(marking, sheet);
}

export function entryMarkLimit(
  marking: NonNullable<CreationEntryChoices["marking"]>,
  sheet: Readonly<Record<string, unknown>>
) {
  const input = Number(sheet[marking.field]);
  return Math.max(0, ...marking.ladder.filter((row) => input >= row.atLeast).map((row) => row.value));
}

export function entryMarkState(text: string, rule: { categories: readonly string[]; label: string }) {
  const header = text.split(/\r?\n/, 1)[0];
  const category = rule.categories.find((value) => header === value || header === value + " · " + rule.label);
  return { category, marked: !!category && header === category + " · " + rule.label };
}

export function chosenCreationEntries(
  rule: CreationEntryChoices,
  selected: readonly string[],
  marked: readonly string[]
) {
  return selected.map((title) => {
    const entry = rule.catalogue?.find((option) => option.title === title);
    const header =
      rule.marking && marked.includes(title) ? `${rule.entryText} · ${rule.marking.label}` : rule.entryText;
    return { ...entry, title, text: header + (entry?.text.slice(rule.entryText.length) ?? "") };
  });
}

export interface CreationSaveStep extends CreationStepBase {
  kind: "save";
  /** The sheet key holding the value the save is rolled against. */
  key: string;
  /** One of the system's own `dice.save.types` ids. */
  type: string;
  on: "success" | "failure";
  then: readonly CreationNestedStep[];
}

/**
 * How one field is worked out from others.
 *
 * A closed list of operations rather than an expression, and it stays closed.
 * Between them these cover what the books actually ask for: Monolith reads
 * armor from carried equipment, and Cities Without Number reads a modifier off
 * a ladder and sets a save target to fifteen minus the better of two of them.
 */
export const SYSTEM_CREATION_DERIVE_OPS = [
  "copy",
  "constant",
  "sum",
  "difference",
  "lookup",
  "equipment-armor"
] as const;

export type CreationDeriveOp = (typeof SYSTEM_CREATION_DERIVE_OPS)[number];

export interface CreationDerivation {
  key: string;
  op: CreationDeriveOp;
  /**
   * The keys read. `pick` says which of them where more than one is named.
   * `equipment-armor` reads one sheet list instead of numeric fields.
   */
  from?: readonly string[];
  pick?: "highest" | "lowest" | "total";
  /** `constant`'s value, and the number `difference` counts down from. */
  value?: number;
  /** `lookup` only: what `from` is read against, matched at the highest `atLeast` it reaches. */
  ladder?: readonly { atLeast: number; value: number }[];
  /** Add the amount for the exact text stored in another field. An unlisted choice leaves the rating unset. */
  offsetByChoice?: { field: string; values: Readonly<Record<string, number>> };
  /** Upper bound on the final value, including any choice adjustment. */
  maximum?: number;
}

export interface CreationDeriveStep extends CreationStepBase {
  kind: "derive";
  derive: readonly CreationDerivation[];
  selection?: CreationRatingSelection;
  /** Preview changed results on a previously applied step before the player recalculates. */
  reviewChanges?: boolean;
  /** Run when the player finishes instead of presenting this as a screen. */
  automatic?: boolean;
}

export interface CreationRatingSelection {
  multiplier: number;
  countField: string;
  counts: Readonly<Record<string, number>>;
  groupField: string;
  groupMinimum: number;
  groups: Readonly<
    Record<string, { fields: readonly string[]; specialties?: Readonly<Record<string, readonly string[]>> }>
  >;
}

export function ratingSelectionOptions(rule: CreationRatingSelection, sheet: Readonly<Record<string, unknown>>) {
  const groupKey = String(sheet[rule.groupField]);
  const countKey = String(sheet[rule.countField]);
  const group = Object.hasOwn(rule.groups, groupKey) ? rule.groups[groupKey] : undefined;
  const count = Object.hasOwn(rule.counts, countKey) ? rule.counts[countKey] : undefined;
  return { group, count };
}

export function ratingSelectionError(
  step: CreationDeriveStep,
  sheet: Readonly<Record<string, unknown>>,
  selected: readonly string[]
) {
  const rule = step.selection;
  if (!rule) return "This step has no selectable ratings.";
  const { group, count } = ratingSelectionOptions(rule, sheet);
  if (!group || !Number.isInteger(count)) return "Complete the earlier choices that determine eligible ratings.";
  const picks = new Set(selected);
  if (picks.size !== selected.length || picks.size !== count) return `Select ${count} distinct ratings.`;
  const keys = new Set(step.derive.map((entry) => entry.key));
  if (selected.some((key) => !keys.has(key))) return "Select only ratings offered by this step.";
  const specialties = new Set(Object.values(rule.groups).flatMap((entry) => Object.keys(entry.specialties ?? {})));
  const chosen = selected.filter((key) => specialties.has(key));
  if (group.specialties ? chosen.length !== 1 || !Object.hasOwn(group.specialties, chosen[0]) : chosen.length > 0)
    return group.specialties ? "Select one eligible specialty." : "This group has no eligible specialty.";
  const eligible = new Set([...group.fields, ...chosen, ...(group.specialties?.[chosen[0]] ?? [])]);
  if (selected.filter((key) => eligible.has(key)).length < rule.groupMinimum)
    return `Select at least ${rule.groupMinimum} ratings from the group list.`;
}

export interface CreationSetStep extends CreationStepBase {
  kind: "set";
  values: Readonly<Record<string, number | string | boolean>>;
  /** Fill only blank keys instead of replacing values already on the sheet. */
  defaults?: boolean;
  /** Run when the player finishes instead of presenting this as a screen. */
  automatic?: boolean;
}

export interface CreationTextStep extends CreationStepBase {
  kind: "text";
  /** A sheet field, or `CREATION_NAME_KEY` for the character's own name. */
  field: string;
  placeholder?: string;
  multiline?: boolean;
}

/** A passage of the book with nothing to fill in. `rulesQuery` carries which one. */
export interface CreationRulesStep extends CreationStepBase {
  kind: "rules";
}

export type CreationStep = CreationNestedStep | CreationSaveStep;

export interface GuideInput {
  step: string;
  label: string;
  placeholder: string;
  rows?: number;
  notes?: boolean;
  suggestions?: string;
  pick?: boolean;
}
export interface GuidePage {
  kind: "choice" | "portrait" | "identity" | "fields" | "entries" | "review";
  step: string;
  label: string;
  title: string;
  hint?: string;
  inputs?: GuideInput[];
}
export interface GuideProfile {
  name: string;
  count: number;
  fixed: string[];
  summary?: string;
  noteCard?: string;
  noteLabel?: string;
  prompt?: string;
  identityHint?: string;
  entryHint?: string;
  portrait?: number;
  mirror?: boolean;
}
export interface GivenNames {
  match: string;
  names: string[];
}
export interface GuideNames {
  given: GivenNames[];
  surnames: string[];
}
export interface GuidePresentation {
  appearance?: GuideAppearance;
  title: string;
  subtitle: string;
  invitation: string;
  resumeLabel: string;
  changeWarning: string;
  entriesLabel: string;
  namePlaceholder: string;
  pronounStep: string;
  mirrorLabel?: string;
  mirrorHint?: string;
  lineup: string[];
  gallery?: number[];
  portraitPrefix?: string;
  names?: GuideNames;
  profiles: GuideProfile[];
  pages: GuidePage[];
}
export interface PacketGuide {
  packetStep: string;
  exclusive?: boolean;
  resetSteps: string[];
  presentation?: GuidePresentation;
}

export interface CharacterCreationDefinition {
  packetGuide?: PacketGuide;
  guidedFinish?: boolean;
  /** What the button says, in the system's own words: "Build a freelancer". */
  label: string;
  /** The chapter this all comes out of, for the link to the full text. */
  rulesQuery?: string;
  steps: readonly CreationStep[];
}

/* -------------------------------------------------------------------------- */
/* What a run of it produces                                                    */
/* -------------------------------------------------------------------------- */

/** One die a step threw, kept so a resumed screen can show what happened. */
export interface CreationRollRecord {
  label: string;
  expression: string;
  total: number;
  detail: string;
  /** The table it was rolled on, where it was rolled on one. */
  table?: string;
  /**
   * The column the result was read at. Recorded rather than worked out again
   * from the declaration, because a step may roll one table many times down
   * different columns and the table's name tells those apart from nothing.
   */
  column?: string;
  /** The row the total landed on. */
  result?: string;
  /** Set where the total was read from an earlier step rather than rolled here. */
  fromStep?: string;
}

/** A score rolled but not yet placed, because the step lets the player rearrange. */
export interface CreationScoreRoll {
  label: string;
  currentKey: string;
  maximumKey?: string;
  total: number;
}

/**
 * A line of a book's gear list, matched against the room's catalogue where the
 * name matches and left as the book's own words where it does not.
 *
 * Candidates are offered and never stowed. Decision 10 is explicit that the
 * parse is presented rather than imposed: a slot holds a plain string either
 * way, so an unmatched line is not a failure — it is what the player would have
 * typed.
 */
export interface CreationGearCandidate {
  text: string;
  /** The line written when this result is filed as description rather than in a slot. */
  description?: string;
  /** The list the matched item belongs to. */
  listKey?: string;
  itemId?: string;
  /** The catalogue's own spelling, which is what goes in the slot when it is taken. */
  label?: string;
}

export interface CreationSaveRecord {
  type: string;
  roll: number;
  target: number;
  passed: boolean;
  label: string;
  /** True where the outcome is the one the step branches on, so its `then` steps are available. */
  matched: boolean;
}

/**
 * What a step wrote, as contributions rather than as final values.
 *
 * Two steps may share a field — Monolith's background and its finishing touches
 * both join into `details` — and a step may be run twice, which decision 7
 * allows. Recording "these lines, in this box" rather than "this box now says
 * X" is what lets a rerun take its own previous contribution back out without
 * taking the other step's lines with it.
 */
export interface CreationWrite {
  /** Quantities added by a grant, retained so replacing or skipping it can reverse the same amounts. */
  add?: Record<string, number>;
  /** Keys written outright, the last writer winning. `CREATION_NAME_KEY` is the character's own name. */
  set?: Record<string, unknown>;
  /** Lines appended to a text field, so a details box can hold five steps' worth. */
  join?: readonly { field: string; separator: string; lines: readonly string[] }[];
  /** Entries appended to an array field: a list's slots, or a vices field's own shape. */
  stow?: readonly { key: string; items: readonly unknown[] }[];
}

/**
 * Which of a `roll-scores` step's two ways the numbers being placed came from.
 *
 * A step may offer both, and the two are checked against different things: a
 * rearrangement against the multiset the dice produced, an array against the
 * numbers the book printed. Keeping them apart is also what lets Cities Without
 * Number say a score taken from its array may not be substituted with a 14
 * later without anything enforcing it — a substitution belongs to the rolled
 * path and the array is the other one.
 */
export type CreationScoreSource = "rolled" | "array";

/**
 * What one step has done, recorded against the step's own id.
 *
 * Against the id and never the index: an install replaces a system in place, and
 * a draft that recorded "step 4" would go on pointing at whatever is fourth
 * afterwards. Recording against ids is what lets a reader drop a step the system
 * no longer declares and keep the rest, which is exactly what `effectiveRules`
 * does with a setting for a rule that has gone.
 */
export interface CreationStepRecord {
  selectedEntries?: string[];
  markedEntries?: string[];
  selectedRatings?: string[];
  /** Slot indexes corresponding to a fixed-slot gear grant, in grant order. */
  gearSlots?: number[];
  /** The total a later step's `fromStep` reads. */
  total?: number;
  rolled?: CreationRollRecord[];
  scores?: CreationScoreRoll[];
  /**
   * Which of a `roll-scores` step's two ways the numbers in `applied` came from.
   * A step may offer both, and a resumed wizard has to know which panel the
   * player was on — the dice they rolled, or the array they took instead.
   */
  source?: CreationScoreSource;
  /** The section taken, or the text typed: what the player settled on. */
  chosen?: string;
  candidates?: CreationGearCandidate[];
  save?: CreationSaveRecord;
  /**
   * This step's own contribution to the sheet, so a rerun can take it back out.
   * Kept through a skip as well, because a skip suspends a step rather than
   * unmaking it: what a step wrote is how the ledger says what it decided, and
   * taking the skip back has to have something to put back.
   */
  applied?: CreationWrite;
  skipped?: boolean;
  /** How many times it has run. Decision 7 makes a reroll visible; it does not prevent one. */
  runs?: number;
}

export interface CreationDraft {
  /** The builder was opened on an existing sheet, which must survive cancellation. */
  existingCharacter?: boolean;
  /**
   * The system the draft was started under. A character never changes system, so
   * this is belt and braces — but a draft is JSON in a column, and JSON in a
   * column is the one place a wrong shape can arrive from.
   */
  system: SystemId;
  /** Where the wizard is. */
  stepId: string;
  steps: Record<string, CreationStepRecord>;
}

/* -------------------------------------------------------------------------- */
/* The resolved definition a client is sent                                     */
/* -------------------------------------------------------------------------- */

/** One of the sections under a packet's heading, enumerated out of the book. */
export interface CreationPacketOption {
  name: string;
  prose?: string;
  /** The bullets under the packet's `grantFrom` heading, as the book wrote them. */
  gear: string[];
  /** The rollable tables the section owns, in the book's own order. */
  tables: { name: string; dice: string; columns: readonly string[] }[];
}

export interface ResolvedCreationStep {
  step: CreationStep;
  /** A `roll-table`'s tables, resolved so a client can name what it is about to roll. */
  tables?: { name: string; dice: string; columns: readonly string[] }[];
  /** A `packet`'s sections, enumerated out of the book. */
  options?: CreationPacketOption[];
  /** A `save`'s branch, resolved on the same terms. */
  then?: ResolvedCreationStep[];
}

export interface ResolvedCreationDefinition extends SystemCapabilities {
  specialtyLabels?: Record<string, string>;
  suggestionTables?: Record<string, string[]>;
  packetGuide?: PacketGuide;
  guidedFinish?: boolean;
  label: string;
  rulesQuery?: string;
  steps: ResolvedCreationStep[];
}

/* -------------------------------------------------------------------------- */
/* Reading a declaration                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Every step in a declaration, including the ones nested inside a save.
 *
 * The install checks and the engine both need this and must agree on it, so it
 * is written once. A nested step is a step: it writes to the same sheet and is
 * checked on the same terms.
 */
export function creationSteps(definition: CharacterCreationDefinition): CreationStep[] {
  return definition.steps.flatMap((step) => (step.kind === "save" ? [step, ...step.then] : [step]));
}

/**
 * The sheet fields a step writes, so a key naming nothing can be refused at
 * install rather than discovered by a player with an empty box.
 *
 * `CREATION_NAME_KEY` is left in deliberately. It is not a sheet field and the
 * caller has to know that, which is better than this quietly dropping the one
 * target whose spelling matters most.
 */
export function creationStepFieldKeys(step: CreationStep): string[] {
  switch (step.kind) {
    case "roll-scores":
      return step.scores.flatMap((score) => [score.currentKey, ...(score.maximumKey ? [score.maximumKey] : [])]);
    case "roll-table":
      return [
        ...step.tables.flatMap((table) => (table.field ? [table.field] : [])),
        ...(step.joinInto ? [step.joinInto.field] : []),
        ...(step.entryInto ? [step.entryInto.field] : [])
      ];
    case "packet":
      return [
        ...(step.into?.field ? [step.into.field] : []),
        ...(step.into?.joinInto ? [step.into.joinInto.field] : [])
      ];
    case "grant":
      return [
        ...(step.roll ?? []).map((roll) => roll.field),
        ...Object.values(step.loadouts?.groups ?? {}).flatMap((group) => group.roll.map((roll) => roll.field)),
        ...(step.describeInto ? [step.describeInto.field] : []),
        ...(step.entryInto ? [step.entryInto.field] : [])
      ];
    case "save":
      return [];
    case "derive":
      return step.derive.map((derivation) => derivation.key);
    case "set":
      return Object.keys(step.values);
    case "text":
      return [step.field];
    case "rules":
      return [];
  }
}

/** The sheet fields a step reads but does not write, which must exist just as surely. */
export function creationStepReadKeys(step: CreationStep): string[] {
  if (step.kind === "grant" && step.entryChoices)
    return [step.entryChoices.requires.field, ...(step.entryChoices.marking ? [step.entryChoices.marking.field] : [])];
  if (step.kind === "grant" && step.loadouts) return [step.loadouts.field];
  if (step.kind === "derive")
    return [
      ...(step.selection ? [step.selection.countField, step.selection.groupField] : []),
      ...step.derive.flatMap((derivation) => [
        ...(derivation.op === "equipment-armor" ? [] : (derivation.from ?? [])),
        ...(derivation.offsetByChoice ? [derivation.offsetByChoice.field] : [])
      ])
    ];
  if (step.kind === "save") return [step.key];
  return [];
}

/**
 * The sheet lists a step stows into. A `packet` names one for the same reason a
 * `grant` does — its `grantFrom` bullets have to land somewhere — and a
 * `roll-table`'s `stowInto` names one for the same reason again, so all three
 * are checked at install on the same terms rather than discovered by a player
 * pressing Take on a list the sheet has not got.
 */
export function creationStepListKeys(step: CreationStep): string[] {
  if (step.kind === "grant" && step.loadouts)
    return [
      ...(step.listKey ? [step.listKey] : []),
      ...Object.values(step.loadouts.groups).flatMap((group) => group.sets.flatMap((set) => Object.keys(set.lists)))
    ];
  if (step.kind === "grant" || step.kind === "packet") return step.listKey ? [step.listKey] : [];
  if (step.kind === "roll-table")
    return [
      ...(step.editable?.stowInto ? [step.editable.stowInto] : []),
      ...step.tables.flatMap((entry) => (entry.stowInto ? [entry.stowInto] : []))
    ];
  if (step.kind === "derive")
    return step.derive.flatMap((derivation) =>
      derivation.op === "equipment-armor" ? [...(derivation.from ?? [])] : []
    );
  return [];
}

/**
 * The `entries` field a step files reviewed results into, where it declares one.
 *
 * Both kinds that offer a review may declare it and both spell it the same way,
 * so the install check, the engine, and the screen ask this rather than each
 * repeating which kinds those are.
 */
export function creationStepEntryField(step: CreationStep): string | undefined {
  return step.kind === "grant" || step.kind === "roll-table" ? step.entryInto?.field : undefined;
}

/**
 * The tables a step reads, as the name it names them by and the column it wants.
 * A `firstOf` contributes every table it might choose and a `columnFirstOf`
 * every column, because any of them may be the one rolled and all of them have
 * to be there.
 */
export function creationStepTables(step: CreationStep): { table: string; column?: string }[] {
  if (step.kind !== "roll-table") return [];
  return step.tables.flatMap((entry) => {
    const columns: (string | undefined)[] = entry.columnFirstOf
      ? [...entry.columnFirstOf]
      : [entry.column ?? undefined];
    return [...(entry.table ? [entry.table] : []), ...(entry.firstOf ?? [])].flatMap((table) =>
      columns.map((column) => ({ table, column }))
    );
  });
}

/** Dynamic table references, resolved from the section an earlier packet chose. */
export function creationStepPacketTables(
  step: CreationStep
): { fromPacket: string; position: number; column?: string }[] {
  if (step.kind !== "roll-table") return [];
  return step.tables.flatMap((entry) =>
    entry.fromPacket
      ? [
          {
            fromPacket: entry.fromPacket,
            position: entry.position,
            ...(entry.column ? { column: entry.column } : {})
          }
        ]
      : []
  );
}

/**
 * Every dice expression a step declares. The roller is the authority on what one
 * is — how many dice, which sides it knows — so an install checks these by
 * handing them to it rather than by keeping a second grammar beside it.
 */
export function creationStepDice(step: CreationStep): string[] {
  switch (step.kind) {
    case "roll-scores":
      return step.scores.map((score) => score.dice);
    case "packet":
      return step.dice ? [step.dice] : [];
    case "grant":
      return [
        ...(step.roll ?? []).map((roll) => roll.dice),
        ...(step.loadouts
          ? [
              step.loadouts.dice,
              ...Object.values(step.loadouts.groups).flatMap((group) => group.roll.map((roll) => roll.dice))
            ]
          : [])
      ];
    default:
      return [];
  }
}

/**
 * Whether a step produces a total another step can read. Only these can be named
 * by a `fromStep`, and only from later in the list.
 */
export function creationStepRolls(step: CreationStep): boolean {
  switch (step.kind) {
    case "roll-scores":
      return step.scores.length === 1;
    case "roll-table":
      return step.tables.length === 1;
    case "packet":
      return Boolean(step.dice || step.drawTables?.length);
    default:
      return false;
  }
}

/** Every `fromStep` in a step, wherever it is written. */
export function creationStepRollSources(step: CreationStep): string[] {
  if (step.kind === "roll-table") return step.tables.flatMap((table) => (table.fromStep ? [table.fromStep] : []));
  if (step.kind === "packet") return (step.reuse ?? []).flatMap((reuse) => (reuse.fromStep ? [reuse.fromStep] : []));
  return [];
}

export const CREATION_CHOICE_MAX = 200;
export const CREATION_ENTRY_MAX = 400;
export const CREATION_SELECTION_MAX = 50;

/** Resolve the guide against the same choices and raw entries used by the grant. */
export function resolvePacketGuide(definition: ResolvedCreationDefinition, system: string) {
  const guide = definition.packetGuide;
  const view = guide?.presentation;
  if (!guide || !view) return;
  const steps = new Map(definition.steps.map((item) => [item.step.id, item]));
  const packet = steps.get(guide.packetStep);
  const page = (kind: GuidePage["kind"]) => view.pages.find((p) => p.kind === kind);
  const nameStep = page("identity")?.step;
  const entriesStep = page("entries")?.step;
  const grant = entriesStep && steps.get(entriesStep)?.step;
  if (
    packet?.step.kind !== "packet" ||
    !packet.step.into?.field ||
    packet.step.dice ||
    !packet.options ||
    packet.options.length !== view.profiles.length ||
    !nameStep ||
    !entriesStep ||
    !grant ||
    grant.kind !== "grant" ||
    !grant.entryInto ||
    grant.reviewFrom?.length !== 1 ||
    grant.reviewFrom[0] !== guide.packetStep ||
    grant.items?.length ||
    grant.roll?.length ||
    !guide.resetSteps.includes(entriesStep) ||
    view.pages[0]?.step !== guide.packetStep ||
    view.pages[0]?.kind !== "choice" ||
    view.pages.at(-1)?.kind !== "review" ||
    ["choice", "identity", "entries", "review"].some(
      (kind) => view.pages.filter((p) => p.kind === kind).length !== 1
    ) ||
    view.pages.filter((p) => p.kind === "portrait").length > 1 ||
    view.pages.indexOf(page("identity")!) > view.pages.indexOf(page("entries")!)
  )
    return;
  const covered = new Set([view.pronounStep]);
  const fields: Record<string, string> = Object.create(null);
  for (const p of view.pages) {
    const step = steps.get(p.step)?.step;
    if (!step || covered.has(p.step)) return;
    if (p.kind === "fields") {
      if (!p.inputs?.some((i) => i.step === p.step)) return;
      for (const input of p.inputs) {
        if (covered.has(input.step)) return;
        covered.add(input.step);
      }
    } else {
      if (p.inputs || ((p.kind === "portrait" || p.kind === "review") && step.kind !== "rules")) return;
      covered.add(p.step);
    }
  }
  for (const id of covered) {
    const step = steps.get(id)?.step;
    if (!step) return;
    if (step.kind === "text") fields[id] = step.field;
  }
  if (
    fields[nameStep] !== "$name" ||
    !fields[view.pronounStep] ||
    view.pages.some((p) => p.inputs?.some((i) => !fields[i.step])) ||
    definition.steps.some(({ step }) => !step.optional && !covered.has(step.id))
  )
    return;
  const books = [];
  for (const option of packet.options) {
    const declared = view.profiles.find((p) => p.name === option.name);
    const mapping = definition.portraits?.profiles.find((p) => p.name === option.name);
    const profile = declared && { ...declared, ...mapping };
    if (
      !profile ||
      option.tables.length ||
      (profile.mirror && profile.portrait) ||
      option.name.length > CREATION_CHOICE_MAX ||
      option.gear.some((raw) => raw.length > CREATION_ENTRY_MAX) ||
      profile.fixed.length + profile.count > CREATION_SELECTION_MAX
    )
      return;
    const entries = option.gear.map((raw) => ({ raw, ...creationEntryFrom(raw) }));
    const fixed = entries.filter((e) => profile.fixed.includes(e.title));
    const moves = entries.filter((e) => !profile.fixed.includes(e.title));
    if (
      new Set(entries.map((e) => e.title)).size !== entries.length ||
      fixed.length !== profile.fixed.length ||
      moves.length < profile.count ||
      (profile.noteCard && !profile.fixed.includes(profile.noteCard)) ||
      (profile.summary && !profile.fixed.includes(profile.summary))
    )
      return;
    const summary = fixed.find((e) => e.title === profile.summary)?.text ?? "";
    books.push({
      name: option.name,
      profile,
      fixed,
      moves,
      question: summary.match(/^[^?]*\?/)?.[0] ?? summary,
      intro: option.prose ?? ""
    });
  }
  if (view.lineup.some((name) => !view.profiles.some((book) => book.name === name))) return;
  return {
    ...view,
    appearance: view.appearance ?? (view.portraitPrefix ? "floral" : "theme"),
    gallery: definition.portraits?.gallery ?? view.gallery ?? [],
    portraitPrefix: definition.portraits?.portraitPrefix ?? view.portraitPrefix ?? "tdt-" + system + "-",
    mirrorLabel: definition.portraits?.mirrorLabel ?? view.mirrorLabel,
    profiles: books.map((b) => b.profile),
    generator: definition.nameGenerator,
    system,
    books,
    fields,
    nameStep,
    entriesStep,
    entriesField: grant.entryInto.field,
    field: packet.step.into.field,
    packetStep: guide.packetStep,
    exclusive: definition.classReservation
      ? definition.classReservation.field === packet.step.into.field && definition.classReservation.exclusive !== false
      : guide.exclusive,
    resetSteps: guide.resetSteps
  };
}
export type ResolvedPacketGuide = NonNullable<ReturnType<typeof resolvePacketGuide>>;
