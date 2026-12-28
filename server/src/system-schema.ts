import { z } from "zod";
import { retiredThemes } from "./retired-themes.js";
import { dccAdvancementSchema } from "./dcc-advancement-schema.js";
import {
  CREATION_CHOICE_MAX,
  CREATION_SELECTION_MAX,
  DICE_SHAPES,
  SUPPORTED_DIE_SIDES,
  NPC_STATBLOCK_PARSERS,
  SYSTEM_CREATION_DERIVE_OPS,
  SYSTEM_CREATION_STEPS,
  SYSTEM_CREATION_STEP_ID,
  SYSTEM_ID_PATTERN,
  SYSTEM_RULE_FEATURES,
  SYSTEM_RULE_ID,
  THEME_IDS,
  invalidDiceGeometry,
  faceNormal,
  vDot,
  creationSteps,
  type CharacterCreationDefinition,
  type GameSystem,
  type SystemCreationStepKind
} from "@devils-toys/shared";

/**
 * What a system may say about itself.
 *
 * This is the whole of `GameSystem` as data. It exists because an installed
 * system arrives as a file an admin uploaded, and the only safe way to accept
 * one is to check every field and evaluate none of it — no `import()`, no `vm`,
 * no callback anywhere in the shape. That `characterWarnings` became
 * `warningRules` is what made this possible at all.
 *
 * Objects are strict. A misspelled key in a hand-written bundle is a mistake
 * worth a message, not a field to drop silently, and the alternative is an
 * author wondering why their sheet has no armour box.
 *
 * The schema's own test is that it accepts all three compiled systems unchanged.
 * Anything it gets wrong shows up there rather than in a rejected upload.
 */

const nonEmpty = z.string().min(1);
const activeTheme = z.enum(THEME_IDS);
const [firstDieShape, secondDieShape, ...otherDieShapes] = DICE_SHAPES;
const dicePresentationShape = z.union([
  z.literal(firstDieShape),
  z.literal(secondDieShape),
  ...otherDieShapes.map((shape) => z.literal(shape))
]);
const fieldOption = z.object({ value: nonEmpty, label: nonEmpty, rulesQuery: nonEmpty.optional() }).strict();

const characterFieldKind = z.enum(["text", "number", "checkbox", "textarea", "entries", "vices"]);

const characterField = z
  .object({
    key: nonEmpty,
    label: z.string(),
    kind: characterFieldKind,
    rulesQuery: z.string().optional(),
    placeholder: z.string().optional(),
    spendOptions: z
      .array(z.object({ label: nonEmpty, cost: z.number().int().positive().safe() }).strict())
      .min(1)
      .optional(),
    entryMarking: z
      .object({
        label: nonEmpty,
        action: nonEmpty,
        categories: z.array(nonEmpty).min(1),
        field: nonEmpty,
        ladder: z.array(z.object({ atLeast: z.number().int(), value: z.number().int().nonnegative() }).strict()).min(1)
      })
      .strict()
      .optional(),
    options: z.array(fieldOption).min(1).optional(),
    defaultValue: z.union([z.string(), z.number().finite(), z.boolean()]).optional(),
    inEncounter: z.boolean().optional(),
    meter: z
      .object({
        max: z.number().int().min(1).max(24),
        capacityKey: nonEmpty.optional(),
        clickable: z.boolean().optional(),
        hideLabel: z.boolean().optional(),
        shape: z.enum(["diamond", "box", "circle", "shield", "bolt", "dollar"]),
        presentation: z.enum(["badge", "strip", "cylinder"]).optional(),
        spinSound: z
          .string()
          .regex(/^[a-z][a-z0-9-]*$/)
          .optional(),
        caption: nonEmpty.optional(),
        check: z
          .object({
            label: nonEmpty,
            sides: z.number().int().min(2).max(100),
            successLabel: nonEmpty,
            failureLabel: nonEmpty,
            successSound: z.string().regex(/^[a-z][a-z0-9-]*$/),
            failureSound: z.string().regex(/^[a-z][a-z0-9-]*$/)
          })
          .strict()
          .optional(),
        hint: nonEmpty.optional(),
        markers: z
          .array(
            z.object({ at: z.number().int().min(1).max(24), label: nonEmpty, reminder: nonEmpty.optional() }).strict()
          )
          .optional()
      })
      .strict()
      .optional(),
    roll: z
      .object({ kind: z.literal("save"), label: z.string(), unfavorableWhen: nonEmpty.optional() })
      .strict()
      .optional()
  })
  .strict();

const groupField = characterField.extend({ rulesQuery: z.string().optional() }).strict();

const [firstSides, secondSides, ...otherSides] = SUPPORTED_DIE_SIDES;
const sheetDieSides = z.union([
  z.literal(firstSides),
  z.literal(secondSides),
  ...otherSides.map((sides) => z.literal(sides))
]);

const characterSection = z
  .object({
    id: nonEmpty,
    label: z.string(),
    layout: z.enum(["paired-current-max", "meters"]).optional(),
    hideHeader: z.boolean().optional(),
    advancement: z
      .object({
        label: nonEmpty,
        sides: sheetDieSides,
        maximum: z.number().int().positive(),
        ratings: z.array(nonEmpty).min(1),
        markSuffix: nonEmpty,
        reportField: nonEmpty,
        rewardField: nonEmpty
      })
      .strict()
      .optional(),
    recovery: z
      .object({
        label: nonEmpty,
        pools: z.array(z.object({ current: nonEmpty, maximum: nonEmpty }).strict()).min(1),
        clear: z.array(nonEmpty),
        limits: z.array(z.object({ field: nonEmpty, allow: z.array(nonEmpty) }).strict()).optional(),
        partial: z
          .object({
            reportField: nonEmpty,
            options: z
              .array(
                z
                  .object({
                    label: nonEmpty,
                    usedField: nonEmpty,
                    clearOne: z.boolean().optional(),
                    rolls: z
                      .array(
                        z
                          .object({
                            current: nonEmpty,
                            sides: sheetDieSides,
                            bonusDice: z.array(nonEmpty).max(8).optional()
                          })
                          .strict()
                      )
                      .min(1)
                  })
                  .strict()
              )
              .min(1)
          })
          .strict()
          .optional()
      })
      .strict()
      .optional(),
    rulesQuery: z.string().optional(),
    fields: z.array(characterField)
  })
  .strict();

const groupSection = z
  .object({ id: nonEmpty, label: z.string(), visibility: z.literal("gm").optional(), fields: z.array(groupField) })
  .strict();

const weaponRange = z.object({ melee: z.array(z.string()), ranged: z.array(z.string()) }).strict();

const characterList = z
  .object({
    key: nonEmpty,
    label: z.string(),
    slots: z.array(z.string()),
    rulesQuery: z.string().optional(),
    slotTypes: z.array(z.string()).optional(),
    groupStarts: z.array(z.number().int().nonnegative()).optional(),
    editInDialog: z.boolean().optional(),
    itemHeadings: z.array(z.string()).optional(),
    skipCategories: z.array(z.string()).optional(),
    weaponCategories: z.array(z.string()).optional(),
    weaponRange: weaponRange.optional()
  })
  .strict();

/** A named arrangement the client knows how to draw, chosen rather than shipped. */
const railsLayout = z
  .object({
    kind: z.literal("rails"),
    playFields: z.array(nonEmpty).optional(),
    headerSection: nonEmpty.optional(),
    fullWidthEntries: z.array(nonEmpty).optional(),
    left: z.array(z.string()).optional(),
    feature: z.array(z.string()).optional(),
    right: z
      .object({ sections: z.array(z.string()).optional(), lists: z.array(z.string()).optional() })
      .strict()
      .optional()
  })
  .strict();

const characterSheet = z
  .object({
    sections: z.array(characterSection),
    lists: z.array(characterList),
    layout: z
      .union([
        railsLayout,
        z
          .object({
            kind: z.literal("folio"),
            title: nonEmpty,
            identity: nonEmpty,
            stats: z.array(nonEmpty),
            main: z.array(nonEmpty),
            aside: z.array(nonEmpty)
          })
          .strict()
      ])
      .optional()
  })
  .strict();

const starshipSize = z
  .object({
    id: nonEmpty,
    label: z.string(),
    holds: z.number().int().nonnegative(),
    fixed: z.record(z.string(), z.union([z.string(), z.number()])),
    note: z.string().optional()
  })
  .strict();

const starshipPart = z
  .object({
    category: z.string(),
    name: z.string(),
    spec: z.string(),
    detail: z.string(),
    cost: z.string(),
    bulky: z.boolean(),
    label: z.string()
  })
  .strict();

const starshipSheet = characterSheet
  .extend({
    sizes: z.array(starshipSize).optional(),
    baseValues: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    partsList: z.string().optional(),
    // Read out of the book at runtime like any other table, so a bundle that
    // states them is stating something that will be overwritten. Accepted
    // because an export writes what it read.
    parts: z.array(starshipPart).optional()
  })
  .strict();

const groupAsset = z
  .object({
    kind: nonEmpty,
    label: z.string(),
    singularLabel: z.string(),
    emptyHint: z.string().optional(),
    rulesQuery: z.string().optional(),
    profiles: z
      .array(z.object({ id: nonEmpty, label: nonEmpty, requires: z.array(nonEmpty), sheet: starshipSheet }).strict())
      .min(1)
      .optional(),
    defaultProfile: nonEmpty.optional(),
    defaultProfilesByBase: z.record(nonEmpty).optional(),
    sheet: starshipSheet
  })
  .strict();

const abilityRoll = z.object({ currentKey: nonEmpty, maximumKey: nonEmpty, dice: nonEmpty }).strict();

const groupPage = z
  .object({
    label: nonEmpty.optional(),
    sections: z.array(groupSection),
    hirelings: z
      .object({
        label: z.string(),
        singularLabel: z.string(),
        rulesQuery: z.string(),
        creationHint: z.string(),
        creationRoll: z
          .object({
            abilities: z.array(abilityRoll),
            hitProtection: abilityRoll,
            weapon: z.string(),
            finishingTouches: z
              .object({
                section: z.string(),
                details: z.array(z.string()),
                firstNames: z.array(z.string()),
                lastName: z.string()
              })
              .strict()
              .optional()
          })
          .strict()
          .optional(),
        sheet: characterSheet,
        levelUpHint: z.string()
      })
      .strict()
      .optional(),
    obligations: z
      .object({
        label: z.string(),
        singularLabel: z.string(),
        emptyHint: z.string().optional(),
        rulesQuery: z.string().optional()
      })
      .strict()
      .optional(),
    starshipSheet: starshipSheet.optional(),
    groupAssets: z.array(groupAsset).optional()
  })
  .strict();

const saveOutcomes = z.object({ success: z.string(), failure: z.string() }).strict();
export const checkLabelSchema = z.string().trim().min(1).max(40);
const modifierLimit = z.number().int().min(-100).max(100);

const freeRoll = z
  .object({
    allDiceByDefault: z.boolean().optional(),
    sides: z
      .object(Object.fromEntries(SUPPORTED_DIE_SIDES.map((die) => [String(die), z.boolean().optional()])))
      .strict()
      .optional()
  })
  .strict();

const resultRule = z
  .object({
    id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/),
    label: z.string().trim().min(1).max(200),
    source: z.enum(["total", "natural"]),
    equals: z.number().int().optional(),
    equalsField: nonEmpty.optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    passed: z.boolean().optional(),
    style: z.enum(["crit", "success", "failure"]).optional()
  })
  .strict();
const validResult = (rule: z.infer<typeof resultRule>) =>
  (rule.min === undefined || rule.max === undefined || rule.min <= rule.max) &&
  (rule.equals === undefined || rule.equalsField === undefined) &&
  (rule.equals === undefined || ((rule.min ?? -Infinity) <= rule.equals && (rule.max ?? Infinity) >= rule.equals));
// A fixed preset must resolve every integer total without relying on a sheet or a face.
function coversTotals(rules: z.infer<typeof resultRule>[]) {
  const ranges = rules
    .filter((r) => r.source === "total" && !r.equalsField)
    .map((r) => ({ start: r.equals ?? r.min ?? -Infinity, end: r.equals ?? r.max ?? Infinity }))
    .sort((a, b) => a.start - b.start);
  let end = -Infinity;
  for (const range of ranges) {
    if (range.start > end + 1) return false;
    end = Math.max(end, range.end);
  }
  return end === Infinity;
}
const modifiers = z
  .object({ min: modifierLimit, max: modifierLimit })
  .strict()
  .refine(({ min, max }) => min <= max, "The minimum modifier cannot exceed the maximum.");
const dice = z
  .object({
    sheetRolls: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
            label: checkLabelSchema,
            expression: z.string().regex(/^(?:[1-9]|1[0-9]|20)d(?:4|6|8|10|12|20|100)(?:[+-][0-9]{1,3})?$/)
          })
          .strict()
      )
      .max(20)
      .refine((buttons) => new Set(buttons.map((b) => b.id)).size === buttons.length, "Sheet roll IDs must be unique.")
      .optional(),
    results: z
      .array(
        resultRule
          .extend({
            sides: z.number().int().min(2).max(100),
            count: z.number().int().min(1).max(20).optional(),
            modes: z
              .array(z.enum(["free", "skill", "save", "sheet", "separate"]))
              .min(1)
              .max(5)
          })
          .refine(validResult, "Invalid dice result bounds.")
      )
      .max(64)
      .optional(),

    freeRoll: freeRoll.optional(),
    defaultSides: z
      .union([z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12), z.literal(20)])
      .optional(),
    rollHint: z.string().optional(),
    matchingPool: z.literal("directors-cut").optional(),
    save: z
      .object({
        sides: z.literal(20),
        success: z.enum(["equal-or-under", "equal-or-over"]),
        automaticSuccess: z.number().int(),
        automaticFailure: z.number().int(),
        automaticLabels: saveOutcomes.optional(),
        poolLabels: z.object({ favorable: nonEmpty, unfavorable: nonEmpty }).strict().optional(),
        opposedBest: z.enum(["lower", "higher"]).optional(),
        push: z
          .object({
            module: nonEmpty,
            conditions: z.array(nonEmpty).min(1),
            excludedUses: z.record(z.array(nonEmpty).min(1))
          })
          .strict()
          .optional(),
        types: z.array(z.object({ id: nonEmpty, label: z.string() }).strict()),
        outcomes: z
          .object({
            normal: saveOutcomes,
            advantage: saveOutcomes.optional(),
            disadvantage: saveOutcomes.optional()
          })
          .strict()
      })
      .strict()
      .optional(),
    damage: z
      .object({
        impairedSides: z.literal(4),
        enhancedSides: z.literal(12),
        multipleRolls: z.literal("keep-highest")
      })
      .strict()
      .optional(),
    skillCheck: z
      .object({
        dice: z.string().regex(/^(?:[1-9]|1[0-9]|20)d(?:4|6|8|10|12|20|100)$/),
        results: z.array(resultRule.refine(validResult, "Invalid dice result bounds.")).min(1).max(64).optional(),
        modifierLimits: modifiers.optional(),
        success: z.literal("equal-or-over"),
        defaultDifficulty: z.number().int(),
        label: checkLabelSchema,
        tiers: z
          .object({
            miss: checkLabelSchema,
            weakHit: checkLabelSchema,
            strongHit: checkLabelSchema,
            strongHitAt: z.number().int().min(2).max(30),
            modifierLimits: z
              .object({ min: modifierLimit, max: modifierLimit })
              .strict()
              .refine(({ min, max }) => min <= max, "The minimum modifier cannot exceed the maximum.")
              .optional()
          })
          .strict()
          .optional()
      })
      .strict()
      .refine(
        ({ tiers, results, modifierLimits }) =>
          !(tiers && results) && (!modifierLimits || !!results) && (!results || coversTotals(results)),
        "Use one outcome format and cover every integer total for configurable presets."
      )
      .refine(
        ({ tiers, defaultDifficulty }) => !tiers || (defaultDifficulty >= 1 && defaultDifficulty < tiers.strongHitAt),
        {
          message: "The first hit threshold must be positive and lower than the strong hit threshold.",
          path: ["defaultDifficulty"]
        }
      )
      .optional()
  })
  .strict();

const initiative = z
  .object({
    model: z.enum(["none", "side", "individual", "cards"]),
    cards: z
      .object({
        size: z.number().int().min(2).max(100),
        slotsFrom: nonEmpty,
        firstRoundPicks: z.boolean().optional(),
        retainLabel: nonEmpty.optional(),
        drawTwoLabel: nonEmpty.optional(),
        waiting: z.boolean().optional(),
        npcGroups: z.boolean().optional()
      })
      .strict()
      .optional(),
    sides: z.array(z.object({ id: nonEmpty, label: z.string() }).strict()).optional(),
    sideOrder: z.enum(["fixed", "roll"]).optional(),
    roll: z
      .object({
        dice: nonEmpty,
        modifierFrom: z.enum(["best-dex", "dex"]).optional(),
        label: z.string()
      })
      .strict()
      .optional(),
    entrySave: z
      .object({
        label: z.string(),
        appliesTo: z.literal("party"),
        onFailure: z.enum(["after-opponents", "skip-first-turn"]),
        description: z.string()
      })
      .strict()
      .optional(),
    tieBreak: z.literal("party-wins").optional(),
    allowIndividualVariant: z.boolean().optional(),
    note: z.string().optional()
  })
  .strict();

const npcStatblock = z
  .object({
    hitPointsKey: nonEmpty,
    attackTables: z
      .object({ preventRepeat: z.boolean().optional(), field: nonEmpty, byValue: z.record(nonEmpty, nonEmpty) })
      .strict()
      .optional(),
    armorKey: z.string().optional(),
    parser: z.enum(NPC_STATBLOCK_PARSERS).optional(),
    weaponKeys: z.array(z.string()).optional(),
    weaponRange: weaponRange.optional(),
    fields: z
      .array(
        z
          .object({
            key: nonEmpty,
            label: z.string(),
            kind: z.enum(["number", "text"]),
            inSummary: z.boolean().optional(),
            editableInEncounter: z.boolean().optional()
          })
          .strict()
      )
      .min(1)
  })
  .strict();

const attributeDamage = z
  .object({
    label: z.string(),
    note: z.string().optional(),
    criticalDamage: z.object({ attributeId: nonEmpty, key: nonEmpty, label: z.string() }).strict().optional(),
    attributes: z.array(
      z
        .object({
          id: nonEmpty,
          label: z.string(),
          currentKey: nonEmpty,
          maximumKey: nonEmpty,
          statblockKey: z.string().optional()
        })
        .strict()
    )
  })
  .strict();

const compatibility = z.object({ family: nonEmpty, version: z.number().int() }).strict();

const sourceDocument = z
  .object({
    id: nonEmpty,
    markdownFile: nonEmpty,
    canonicalFile: z.string().optional(),
    correctionsFile: z.string().optional(),
    tablesFile: z.string().optional(),
    tablesRequires: z.array(z.string().min(1)).optional(),
    // Required, and never inspected. The operator is responsible for what they
    // upload; this only makes them write down what it is.
    license: nonEmpty
  })
  .strict();

const contentModule = z
  .object({
    id: nonEmpty,
    label: z.string(),
    sourceDocumentId: nonEmpty,
    rootHeadings: z.array(z.string()),
    classification: z.enum(["gm", "player"]),
    compatibility: compatibility.optional(),
    storageNamespace: nonEmpty,
    provides: z.array(z.string()),
    requires: z.array(z.string()),
    conflictsWith: z.array(z.string()).optional(),
    characterSheet: z
      .object({
        sections: z.array(characterSection).optional(),
        lists: z.array(characterList).optional()
      })
      .strict()
      .optional()
  })
  .strict();

/**
 * An optional rule. `feature` is the whole of what one does: the application
 * withholds that behaviour until a rule naming it is on, and nothing anywhere
 * reads a rule's id to decide what it means. A rule naming a feature this build
 * does not have is refused rather than ignored, because a system whose tags
 * silently never appear is worse than one that will not install.
 */
const optionalRule = z
  .object({
    id: z.string().regex(SYSTEM_RULE_ID, "A rule id is lower-case words joined by hyphens."),
    label: nonEmpty,
    hint: z.string().optional(),
    feature: z.enum(SYSTEM_RULE_FEATURES),
    default: z.boolean(),
    required: z.boolean().optional(),
    rulesQuery: z.string().optional()
  })
  .strict()
  .refine((rule) => !rule.required || rule.default, {
    message: "A required rule is always on, so its default cannot be false."
  });

const warningRule = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("inventory-load"),
      listKey: nonEmpty,
      capacityField: nonEmpty,
      capacityDivisor: z.number().int().positive(),
      itemWeights: z.record(nonEmpty, z.number().int().nonnegative()),
      capacityItem: z.object({ name: nonEmpty, bonus: z.number().int().positive() }).strict().optional(),
      groups: z.array(
        z
          .object({
            fields: z.array(nonEmpty).min(1),
            perItem: z.number().int().positive(),
            rounding: z.enum(["up", "down"])
          })
          .strict()
      ),
      message: nonEmpty
    })
    .strict(),
  z
    .object({
      kind: z.literal("range"),
      key: nonEmpty,
      min: z.number().optional(),
      max: z.number().optional(),
      message: nonEmpty
    })
    .strict(),
  z.object({ kind: z.literal("flag"), key: nonEmpty, equals: z.boolean(), message: nonEmpty }).strict(),
  z
    .object({
      kind: z.literal("list-occupancy"),
      listKey: nonEmpty,
      tiers: z.array(z.object({ atLeast: z.number().int(), message: nonEmpty }).strict()).min(1)
    })
    .strict(),
  z
    .object({
      kind: z.literal("compare"),
      key: nonEmpty,
      against: nonEmpty,
      operator: z.enum([">", "<"]),
      scale: z.number().optional(),
      offset: z.number().optional(),
      message: nonEmpty,
      beyond: z.object({ offset: z.number(), message: nonEmpty }).strict().optional()
    })
    .strict()
]);

/**
 * The book's creation chapter, declared as steps rather than written as code.
 *
 * A step's `kind` is this application's word and not the system's, so the union
 * below is the whole of what may be declared. A kind this build has not got is
 * refused here rather than skipped, because a wizard whose third screen silently
 * never appears is worse than one that will not install.
 */
const creationStepId = z
  .string()
  .regex(SYSTEM_CREATION_STEP_ID, "A creation step id is lower-case words joined by hyphens.");

/**
 * The kinds, taken from the shared list rather than restated. A member below
 * naming something that list has not got does not compile, which is the same
 * guarantee `SYSTEM_RULE_FEATURES` gives an optional rule's `feature`.
 */
const kind = Object.fromEntries(SYSTEM_CREATION_STEPS.map((step) => [step, step])) as {
  [Kind in SystemCreationStepKind]: Kind;
};

const creationStepBase = {
  id: creationStepId,
  label: nonEmpty,
  hint: z.string().optional(),
  rulesQuery: z.string().optional(),
  optional: z.boolean().optional()
};

const creationScore = z
  .object({ label: nonEmpty, dice: nonEmpty, currentKey: nonEmpty, maximumKey: nonEmpty.optional() })
  .strict();

/** What a player may do with the numbers after the server has rolled them. */
const creationRearrange = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("swap"), count: z.number().int().positive() }).strict(),
  z.object({ kind: z.literal("substitute"), value: z.number().int(), count: z.number().int().positive() }).strict()
]);

/**
 * The numbers offered instead of rolling. Not a rearrangement, and separate for
 * the reason the contract gives: a rearrangement is checked against the multiset
 * the dice produced, so an array checked that way would reject every assignment
 * of itself.
 */
const creationScoreArray = z.object({ values: z.array(z.number().int()).min(1), label: nonEmpty.optional() }).strict();

/**
 * Which name a joined line is captioned with. Two labels rather than one switch,
 * because a step rolling five tables and a step rolling ten columns of one want
 * different halves of the same sentence.
 */
const creationJoin = z
  .object({ field: nonEmpty, separator: z.string(), prefixWith: z.enum(["table", "column"]).optional() })
  .strict();

/** The `entries` field a reviewed result may be filed in, beside a slot and the description. */
const creationEntryDestination = z.object({ field: nonEmpty }).strict();

const creationTableRoll = z
  .object({
    table: nonEmpty.optional(),
    firstOf: z.array(nonEmpty).min(1).optional(),
    fromPacket: creationStepId.optional(),
    position: z.number().int().positive().optional(),
    column: nonEmpty.optional(),
    columnFirstOf: z.array(nonEmpty).min(1).optional(),
    choose: z.boolean().optional(),
    field: nonEmpty.optional(),
    stowInto: nonEmpty.optional(),
    fromStep: creationStepId.optional()
  })
  .strict()
  // Choosing is choosing between things. A `choose` on anything but a `firstOf`
  // offers a player one button naming the one table the step was going to roll.
  .refine((roll) => !roll.choose || Boolean(roll.firstOf), {
    message: "A table roll only lets the player choose where it offers a firstOf to choose between."
  })
  // One table, a choice between several, or a position under an earlier packet:
  // never none and never more than one. A roll naming none references nothing
  // and then rolls nothing at all.
  .refine((roll) => [roll.table, roll.firstOf, roll.fromPacket].filter(Boolean).length === 1, {
    message: "A table roll names one table, a firstOf choice, or an earlier packet, and only one."
  })
  .refine((roll) => Boolean(roll.fromPacket) === Boolean(roll.position), {
    message: "A table roll resolving an earlier packet names both fromPacket and position."
  })
  // A column may be left out entirely, which is every single-column table — so
  // this is the weaker "not both" rather than the exclusive-or above.
  .refine((roll) => !(roll.column && roll.columnFirstOf), {
    message: "A table roll names either one column or a columnFirstOf to choose between, and not both."
  });

const creationDerivation = z
  .object({
    key: nonEmpty,
    op: z.enum(SYSTEM_CREATION_DERIVE_OPS),
    from: z.array(nonEmpty).optional(),
    pick: z.enum(["highest", "lowest", "total"]).optional(),
    value: z.number().optional(),
    ladder: z.array(z.object({ atLeast: z.number(), value: z.number() }).strict()).optional(),
    offsetByChoice: z
      .object({ field: nonEmpty, values: z.record(nonEmpty, z.number().finite()) })
      .strict()
      .optional(),
    maximum: z.number().finite().optional()
  })
  .strict();

const creationRollScoresStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind["roll-scores"]),
    scores: z.array(creationScore).min(1),
    sequential: z.boolean().optional(),
    rearrange: creationRearrange.optional(),
    array: creationScoreArray.optional()
  })
  .strict();

const creationRollTableStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind["roll-table"]),
    section: nonEmpty,
    tables: z.array(creationTableRoll).min(1),
    joinInto: creationJoin.optional(),
    entryInto: creationEntryDestination.optional(),
    editable: z
      .object({
        placeholder: z.string().optional(),
        multiline: z.boolean().optional(),
        stowInto: nonEmpty.optional(),
        listSuggestions: z.boolean().optional()
      })
      .strict()
      .optional()
  })
  .strict();

const creationPacketStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind.packet),
    additionalSections: z.array(nonEmpty).min(1).optional(),
    drawTables: z.array(nonEmpty).min(1).optional(),
    under: nonEmpty,
    dice: nonEmpty.optional(),
    prose: nonEmpty.optional(),
    grantFrom: nonEmpty.optional(),
    rollTablesUnder: z.boolean().optional(),
    reuse: z.array(z.object({ position: z.number().int().positive(), fromStep: creationStepId }).strict()).optional(),
    listKey: nonEmpty.optional(),
    offerTableResults: z.boolean().optional(),
    into: z.object({ field: nonEmpty.optional(), joinInto: creationJoin.optional() }).strict().optional()
  })
  .strict();

const creationGrantStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind.grant),
    requiredEntriesFrom: z.record(z.union([z.number().int().nonnegative(), z.literal("all")])).optional(),
    entryChoices: z
      .object({
        requires: z.object({ field: nonEmpty, value: nonEmpty }).strict(),
        ratingStep: creationStepId,
        common: z.array(nonEmpty),
        byRating: z.record(z.array(nonEmpty)),
        maximum: z.number().int().nonnegative(),
        entryText: nonEmpty,
        marking: z
          .object({
            label: nonEmpty,
            field: nonEmpty,
            ladder: z.array(z.object({ atLeast: z.number(), value: z.number().int().nonnegative() }).strict()).min(1)
          })
          .strict()
          .optional()
      })
      .strict()
      .optional(),
    loadouts: z
      .object({
        field: nonEmpty,
        dice: nonEmpty,
        groups: z.record(
          z
            .object({
              roll: z.array(z.object({ dice: nonEmpty, field: nonEmpty, label: nonEmpty }).strict()),
              sets: z
                .array(
                  z
                    .object({ name: nonEmpty, lists: z.record(z.array(z.union([nonEmpty, z.array(nonEmpty).min(1)]))) })
                    .strict()
                )
                .min(1)
            })
            .strict()
        )
      })
      .strict()
      .optional(),
    listKey: nonEmpty.optional(),
    items: z.array(nonEmpty).optional(),
    roll: z.array(z.object({ dice: nonEmpty, field: nonEmpty, label: nonEmpty }).strict()).optional(),
    reviewFrom: z.array(creationStepId).min(1).optional(),
    describeInto: z.object({ field: nonEmpty, separator: z.string() }).strict().optional(),
    entryInto: creationEntryDestination.optional()
  })
  .strict();

const creationDeriveStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind.derive),
    derive: z.array(creationDerivation).min(1),
    selection: z
      .object({
        multiplier: z.number().int().positive(),
        countField: nonEmpty,
        counts: z.record(z.number().int().positive()),
        groupField: nonEmpty,
        groupMinimum: z.number().int().nonnegative(),
        groups: z.record(
          z.object({ fields: z.array(nonEmpty), specialties: z.record(z.array(nonEmpty)).optional() }).strict()
        )
      })
      .strict()
      .optional(),
    reviewChanges: z.boolean().optional(),
    automatic: z.boolean().optional()
  })
  .strict();

const creationSetStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind.set),
    values: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
    defaults: z.boolean().optional(),
    automatic: z.boolean().optional()
  })
  .strict();

const creationTextStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind.text),
    field: nonEmpty,
    placeholder: z.string().optional(),
    options: z
      .array(z.object({ value: nonEmpty, label: nonEmpty }).strict())
      .min(1)
      .optional(),
    defaultValue: z.union([z.string(), z.number().finite(), z.boolean()]).optional(),
    multiline: z.boolean().optional()
  })
  .strict();

const creationRulesStep = z.object({ ...creationStepBase, kind: z.literal(kind.rules) }).strict();

/**
 * What a save may branch to. Not another save: one level is what "make a WIL
 * save, and on a failure roll for a vice" needs, and a branch that needs a
 * branch is a book worth looking at before it is a feature.
 */
const creationNestedStep = z.discriminatedUnion("kind", [
  creationRollScoresStep,
  creationRollTableStep,
  creationPacketStep,
  creationGrantStep,
  creationDeriveStep,
  creationSetStep,
  creationTextStep,
  creationRulesStep
]);

const creationSaveStep = z
  .object({
    ...creationStepBase,
    kind: z.literal(kind.save),
    key: nonEmpty,
    type: nonEmpty,
    on: z.enum(["success", "failure"]),
    then: z.array(creationNestedStep)
  })
  .strict();

const creationStep = z.discriminatedUnion("kind", [
  creationRollScoresStep,
  creationRollTableStep,
  creationPacketStep,
  creationGrantStep,
  creationDeriveStep,
  creationSetStep,
  creationTextStep,
  creationRulesStep,
  creationSaveStep
]);

/** A kind added to the shared list without a member above does not compile. */
const _everyKindDeclared: Record<SystemCreationStepKind, z.infer<typeof creationStep>["kind"]> = kind;

const guideInput = z
  .object({
    step: z.string().trim().min(1).max(800),
    label: z.string().trim().min(1).max(800),
    placeholder: z.string().trim().min(1).max(800),
    rows: z.number().int().min(1).max(99).optional(),
    notes: z.boolean().optional(),
    suggestions: z.string().trim().min(1).max(800).optional(),
    pick: z.boolean().optional()
  })
  .strict();
const guidePage = z
  .object({
    kind: z.enum(["choice", "portrait", "identity", "fields", "entries", "review"]),
    step: z.string().trim().min(1).max(800),
    label: z.string().trim().min(1).max(800),
    title: z.string().trim().min(1).max(800),
    hint: z.string().trim().min(1).max(800).optional(),
    inputs: z.array(guideInput).max(16).min(1).optional()
  })
  .strict();
const guideProfile = z
  .object({
    name: z.string().trim().min(1).max(CREATION_CHOICE_MAX),
    count: z.number().int().min(1).max(CREATION_SELECTION_MAX),
    fixed: z.array(z.string().trim().min(1).max(800)).max(CREATION_SELECTION_MAX),
    summary: z.string().trim().min(1).max(800).optional(),
    noteCard: z.string().trim().min(1).max(800).optional(),
    noteLabel: z.string().trim().min(1).max(800).optional(),
    prompt: z.string().trim().min(1).max(800).optional(),
    identityHint: z.string().trim().min(1).max(800).optional(),
    entryHint: z.string().trim().min(1).max(800).optional(),
    portrait: z.number().int().min(1).max(99).optional(),
    mirror: z.boolean().optional()
  })
  .strict();
const givenNames = z
  .object({
    match: z.string().trim().min(1).max(800),
    names: z.array(z.string().trim().min(1).max(800)).max(100).min(1)
  })
  .strict();
const guideNames = z
  .object({
    given: z.array(givenNames).max(8).min(1),
    surnames: z.array(z.string().trim().min(1).max(800)).max(100).min(1)
  })
  .strict();
const appearance = z.enum(["theme", "floral"]).optional();
const classReservation = z
  .object({
    field: nonEmpty,
    label: checkLabelSchema,
    exclusive: z.boolean().optional(),
    values: z.array(z.string().trim().min(1).max(200)).min(1).max(300).optional()
  })
  .strict();
const portraits = z
  .object({
    field: nonEmpty,
    title: nonEmpty,
    appearance,
    gallery: z.array(z.number().int().min(1).max(99)).max(99),
    portraitPrefix: z.string().regex(/^[a-z0-9-]{1,40}$/),
    profiles: z
      .array(
        z
          .object({
            name: nonEmpty,
            portrait: z.number().int().min(1).max(99).optional(),
            mirror: z.boolean().optional()
          })
          .strict()
      )
      .max(300),
    mirrorLabel: nonEmpty.optional()
  })
  .strict();
const nameGenerator = z
  .object({
    templates: z.array(z.string().trim().min(1).max(80)).min(1).max(64),
    pools: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
            values: z.array(z.string().trim().min(1).max(80)).min(1).max(500),
            when: z.object({ field: nonEmpty, equals: nonEmpty }).strict().optional()
          })
          .strict()
      )
      .min(1)
      .max(64)
  })
  .strict();
const guidePresentation = z
  .object({
    appearance,
    title: z.string().trim().min(1).max(800),
    subtitle: z.string().trim().min(1).max(800),
    invitation: z.string().trim().min(1).max(800),
    resumeLabel: z.string().trim().min(1).max(800),
    changeWarning: z.string().trim().min(1).max(800),
    entriesLabel: z.string().trim().min(1).max(800),
    namePlaceholder: z.string().trim().min(1).max(800),
    pronounStep: z.string().trim().min(1).max(800),
    mirrorLabel: z.string().trim().min(1).max(800).optional(),
    mirrorHint: z.string().trim().min(1).max(800).optional(),
    lineup: z.array(z.string().trim().min(1).max(800)).max(100),
    gallery: z.array(z.number().int().min(1).max(99)).max(100).optional(),
    portraitPrefix: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional(),
    names: guideNames.optional(),
    profiles: z.array(guideProfile).max(100).min(1),
    pages: z.array(guidePage).max(40)
  })
  .strict();
const packetGuide = z
  .object({
    packetStep: z.string().trim().min(1).max(800),
    exclusive: z.boolean().optional(),
    resetSteps: z.array(z.string().trim().min(1).max(800)).max(100),
    presentation: guidePresentation.optional()
  })
  .strict();

const characterCreation = z
  .object({
    label: nonEmpty,
    rulesQuery: z.string().optional(),
    guidedFinish: z.boolean().optional(),
    packetGuide: packetGuide.optional(),
    steps: z.array(creationStep).min(1)
  })
  .strict()
  .refine(
    (creation) => {
      const ids = creationSteps(creation as CharacterCreationDefinition).map((step) => step.id);
      return new Set(ids).size === ids.length;
    },
    { message: "Two creation steps share an id; a half-built character records what it has done against those ids." }
  );

const customDie = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
    name: z.string().trim().min(1).max(60),
    shape: z
      .union([
        z.literal(3),
        z.literal(4),
        z.literal(5),
        z.literal(6),
        z.literal(7),
        z.literal(8),
        z.literal(10),
        z.literal(12),
        z.literal(14),
        z.literal(16),
        z.literal(20),
        z.literal(24),
        z.literal(30)
      ])
      .optional(),
    geometry: z
      .object({
        vertices: z
          .array(
            z.tuple([
              z.number().finite().min(-10).max(10),
              z.number().finite().min(-10).max(10),
              z.number().finite().min(-10).max(10)
            ])
          )
          .min(4)
          .max(64),
        faces: z
          .array(z.array(z.number().int().min(0).max(63)).min(3).max(32))
          .min(4)
          .max(64)
      })
      .strict()
      .optional(),
    resultFaces: z.array(z.number().int().min(0).max(63)).min(2).max(64).optional(),
    values: z.array(z.number().int().min(-999).max(999)).min(2).max(64)
  })
  .strict()
  .superRefine((die, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    if (Boolean(die.shape) === Boolean(die.geometry)) return fail("Choose one built-in shape or a custom geometry.");
    if (die.shape) {
      if (die.resultFaces || die.values.length !== die.shape)
        fail("A template needs one numeric value per outcome and no resultFaces.");
    } else if (die.geometry) {
      const invalid = invalidDiceGeometry(die.geometry);
      if (invalid) return fail(invalid);
      if (
        !die.resultFaces ||
        die.resultFaces.length !== die.values.length ||
        new Set(die.resultFaces).size !== die.resultFaces.length ||
        die.resultFaces.some((i) => i >= die.geometry!.faces.length)
      )
        return fail("Map each numeric outcome to a distinct result face.");
      for (const index of die.resultFaces) {
        const normal = faceNormal(die.geometry, die.geometry.faces[index]);
        if (!die.geometry.faces.some((face) => vDot(normal, faceNormal(die.geometry!, face)) < -0.99999))
          return fail("Each custom result face needs a parallel opposite face for a stable face-up landing.");
      }
    }
  });

export const systemConfigurationSchema = z
  .object({
    base: nonEmpty,
    modules: z.array(nonEmpty),
    resolutions: z.record(nonEmpty),
    modes: z.record(nonEmpty).optional()
  })
  .strict();

export const characterRuleContextSchema = z
  .object({
    profile: nonEmpty,
    modules: z.array(nonEmpty).max(256),
    resolutions: z.record(nonEmpty)
  })
  .strict();

const composition = z
  .object({
    offerSupplements: z.boolean().optional(),
    defaultBase: nonEmpty,
    modes: z
      .array(
        z
          .object({
            id: nonEmpty,
            label: nonEmpty,
            moduleId: nonEmpty,
            default: nonEmpty,
            choices: z
              .array(
                z
                  .object({
                    id: nonEmpty,
                    label: nonEmpty,
                    characterResolutions: z.record(nonEmpty).optional(),
                    characterLink: z
                      .object({
                        label: nonEmpty,
                        sharedFields: z.array(nonEmpty).min(1),
                        characterResolutions: z.record(nonEmpty).optional()
                      })
                      .strict()
                      .optional()
                  })
                  .strict()
              )
              .min(1)
          })
          .strict()
      )
      .optional(),
    bases: z
      .array(
        z
          .object({
            id: nonEmpty,
            label: nonEmpty,
            modules: z.array(nonEmpty).min(1),
            characterRequires: z.array(nonEmpty).optional(),
            characterSignature: z.array(nonEmpty).optional(),
            mechanics: z.record(nonEmpty).optional(),
            characterSheet: characterSheet.optional(),
            groupPage: groupPage.optional(),
            dice: dice.optional()
          })
          .strict()
      )
      .min(1),
    modules: z.array(
      z
        .object({
          id: nonEmpty,
          label: nonEmpty,
          kind: z.enum(["base", "book", "flick", "crossover", "role", "mechanic"]),
          requires: z.array(nonEmpty),
          conflictsWith: z.array(nonEmpty).optional(),
          contentModules: z.array(nonEmpty),
          freeRoll: freeRoll.optional(),
          crossoverOnly: z.boolean().optional(),
          mechanics: z
            .array(z.object({ id: nonEmpty, variant: nonEmpty, scope: z.enum(["room", "character"]) }).strict())
            .optional(),
          characterOptions: z
            .array(
              z
                .object({
                  id: nonEmpty,
                  label: nonEmpty,
                  fieldKey: nonEmpty,
                  requires: z.array(nonEmpty),
                  rulesQuery: nonEmpty.optional(),
                  sourceLabel: nonEmpty.optional(),
                  combinesWith: z
                    .object({ fieldKey: nonEmpty, additionalFields: z.array(nonEmpty).optional(), label: nonEmpty })
                    .strict()
                    .optional(),
                  additionalChoice: z
                    .object({ fieldKey: nonEmpty, key: nonEmpty, label: nonEmpty })
                    .strict()
                    .optional(),
                  aliases: z.array(nonEmpty).optional()
                })
                .strict()
            )
            .optional(),
          characterSheet: z
            .object({
              protect: z.boolean().optional(),
              addToSheet: nonEmpty.optional(),
              spendOptions: z.record(nonEmpty, characterField.shape.spendOptions.unwrap()).optional(),
              entryCategories: z.record(nonEmpty, z.array(nonEmpty).min(1)).optional(),
              specialties: z
                .object({
                  step: creationStepId,
                  group: nonEmpty,
                  like: nonEmpty,
                  ratings: z.record(nonEmpty, z.array(nonEmpty))
                })
                .strict()
                .optional(),
              sections: z.array(characterSection).optional(),
              lists: z.array(characterList).optional(),
              scope: z.enum(["room", "character"]).optional(),
              defaultValues: z.record(nonEmpty, z.union([z.string(), z.number().finite(), z.boolean()])).optional(),
              meterMarkerOverrides: z
                .array(
                  z
                    .object({
                      fieldKey: nonEmpty,
                      whenChecked: nonEmpty,
                      at: z.number().int().min(1).max(24),
                      label: nonEmpty,
                      reminder: nonEmpty.optional()
                    })
                    .strict()
                )
                .optional()
            })
            .strict()
            .optional(),
          groupPage: groupPage.optional(),
          groupFieldOptions: z
            .array(
              z
                .object({
                  key: nonEmpty,
                  options: z.array(fieldOption),
                  removeValues: z.array(nonEmpty).optional()
                })
                .strict()
            )
            .optional()
        })
        .strict()
    ),
    mechanicVariants: z
      .array(
        z
          .object({
            mechanic: nonEmpty,
            variant: nonEmpty,
            requires: z.array(nonEmpty),
            characterSheet: z
              .object({
                removeFields: z.array(nonEmpty).optional(),
                removeSections: z.array(nonEmpty).optional(),
                sections: z.array(characterSection).optional(),
                fields: z.array(z.object({ sectionId: nonEmpty, field: characterField }).strict()).optional(),
                placements: z
                  .array(z.object({ sectionId: nonEmpty, region: z.enum(["stats", "main", "aside"]) }).strict())
                  .optional()
              })
              .strict()
              .optional(),
            groupPage: groupPage.optional(),
            groupPageChanges: z
              .object({
                removeSections: z.array(nonEmpty).optional(),
                removeFields: z.array(nonEmpty).optional(),
                sections: z.array(groupSection).optional(),
                fields: z.array(z.object({ sectionId: nonEmpty, field: groupField }).strict()).optional()
              })
              .strict()
              .optional()
          })
          .strict()
      )
      .optional()
  })
  .strict();

const coreHeroOption = z.object({
  id: nonEmpty,
  label: nonEmpty,
  attributes: z.array(nonEmpty),
  skills: z.array(nonEmpty),
  feats: z.array(nonEmpty)
});
const coreHeroCreation = z
  .object({
    attributes: z.array(z.object({ key: nonEmpty, label: nonEmpty }).strict()).length(5),
    skills: z.array(z.object({ key: nonEmpty, label: nonEmpty }).strict()).length(20),
    roles: z
      .array(
        coreHeroOption
          .extend({
            attributes: z.array(nonEmpty).length(1),
            skills: z.array(nonEmpty).length(10),
            feats: z.array(nonEmpty).length(6),
            gear: z
              .array(
                z
                  .object({
                    label: nonEmpty,
                    choices: z
                      .array(
                        z
                          .object({
                            label: nonEmpty,
                            rideSpeed: z.number().int().min(0).max(1).optional(),
                            nameRequired: z.boolean().optional(),
                            mag: nonEmpty.optional()
                          })
                          .strict()
                      )
                      .min(1)
                  })
                  .strict()
              )
              .min(1)
              .max(16)
          })
          .strict()
      )
      .min(1),
    tropes: z
      .array(
        coreHeroOption
          .extend({
            attributes: z.array(nonEmpty).length(2),
            skills: z.array(nonEmpty).length(8),
            feats: z.array(nonEmpty).length(4)
          })
          .strict()
      )
      .min(1),
    feats: z.array(z.object({ catalogueId: nonEmpty, title: nonEmpty }).strict()).min(1),
    youngFeat: nonEmpty
  })
  .strict();

export const gameSystemSchema = z
  .object({
    coreHeroCreation: coreHeroCreation.optional(),
    dccAdvancement: dccAdvancementSchema.optional(),
    composition: composition.optional(),
    id: z.string().regex(SYSTEM_ID_PATTERN, "A system id is lowercase, starts with a letter, and is 2-32 characters."),
    name: nonEmpty,
    shortName: nonEmpty,
    glyph: nonEmpty,
    // Publish every accepted input, then normalize legacy defaults for the running room.
    defaultTheme: z
      .enum([...THEME_IDS, ...retiredThemes.keys()])
      .transform((id) => activeTheme.parse(retiredThemes.get(id) ?? id)),
    defaultCharacterWizardOnEntry: z.boolean().optional(),
    tagline: z.string(),
    rollRulesQuery: z.string(),
    sounds: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z][a-z0-9-]*$/),
            file: z.string().regex(/^[a-z0-9][a-z0-9_-]*\.(mp3|wav|ogg)$/),
            title: nonEmpty,
            attribution: nonEmpty,
            sourceUrl: z
              .string()
              .url()
              .regex(/^https?:\/\//),
            license: nonEmpty,
            licenseUrl: z
              .string()
              .url()
              .regex(/^https?:\/\//)
          })
          .strict()
      )
      .refine((sounds) => new Set(sounds.map((s) => s.id)).size === sounds.length, "Sound ids must be unique.")
      .optional(),
    sourceDocuments: z.array(sourceDocument).min(1, "A system needs at least one source document."),
    contentModules: z.array(contentModule),
    imports: z.array(z.string()),
    compatibility: compatibility.optional(),
    partyLabel: nonEmpty,
    characterSheet,
    entryCatalogues: z
      .array(
        z
          .object({
            fieldKey: nonEmpty,
            options: z.array(
              z
                .object({
                  id: nonEmpty,
                  title: nonEmpty,
                  text: nonEmpty,
                  sourceLabel: nonEmpty.optional(),
                  startingChoice: z.object({ step: creationStepId, rating: nonEmpty.optional() }).strict().optional(),
                  requires: z.array(nonEmpty).optional(),
                  providers: z.array(nonEmpty).min(1).optional()
                })
                .strict()
            )
          })
          .strict()
      )
      .optional(),
    groupPage: groupPage.optional(),
    warningRules: z.array(warningRule),
    initiative,
    npcStatblock,
    attributeDamage: attributeDamage.optional(),
    rangedWeaponIcon: z.enum(["gun", "bow"]),
    traitCatalog: z
      .object({ headings: z.array(z.string()) })
      .strict()
      .optional(),
    abilities: z.array(z.string()),
    gmOnlyHeadings: z.array(z.string()),
    npcCatalog: z
      .object({
        heading: z.string(),
        entryLevel: z.number().int().min(1).max(6),
        exclude: z.array(z.string()),
        entries: z
          .array(
            z
              .object({
                id: nonEmpty,
                name: nonEmpty,
                markdown: z.string(),
                statblock: z.record(z.union([z.string(), z.number()])),
                requires: z.array(nonEmpty).optional()
              })
              .strict()
          )
          .optional()
      })
      .strict(),
    viceCatalog: z.object({ column: nonEmpty }).strict().optional(),
    tableCatalog: z.object({ label: z.string(), exclude: z.array(z.string()), tags: z.array(z.string()) }).strict(),
    optionalRules: z
      .array(optionalRule)
      .refine((rules) => new Set(rules.map((rule) => rule.id)).size === rules.length, {
        message: "Two optional rules share an id; a room records its settings against those ids."
      })
      .optional(),
    classReservation: classReservation.optional(),
    portraits: portraits.optional(),
    nameGenerator: nameGenerator.optional(),
    characterCreation: characterCreation.optional(),
    dice3d: z
      .object({
        version: z.literal(1),
        dice: z
          .array(customDie)
          .max(24)
          .refine((dice) => new Set(dice.map((die) => die.id)).size === dice.length, "Custom dice ids must be unique.")
          .optional(),
        presentation: z
          .object({
            shapes: z
              .union([
                z.literal("standard"),
                z
                  .array(dicePresentationShape)
                  .max(DICE_SHAPES.length)
                  .refine((shapes) => new Set(shapes).size === shapes.length, "Presentation shapes must be unique.")
              ])
              .optional(),
            customDice: z.boolean().optional()
          })
          .strict()
          .optional()
      })
      .strict()
      .optional(),
    dice
  })
  .strict();

/** The definition a validated bundle describes. */
export type ParsedGameSystem = z.infer<typeof gameSystemSchema> & GameSystem;
