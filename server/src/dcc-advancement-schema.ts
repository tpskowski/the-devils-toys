import { z } from "zod";
import { thiefSkills, dccAbilities, SUPPORTED_DIE_SIDES } from "@devils-toys/shared";

function keyed<K extends string, V extends z.ZodTypeAny>(keys: readonly K[], value: V) {
  return z.object(Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>).strict();
}
const label = z.string().trim().min(1).max(160);
const integer = z.number().int().min(-100).max(100);
const positive = z.number().int().min(1).max(100);
const die = z.string().regex(/^\d*d\d+(?:\+\d+)?$/);
const names = z.array(label).nonempty();
const paint = z.enum(["ink", "metal", "cut", "none"]);
const iconPath = z
  .object({
    d: z
      .string()
      .max(512)
      .regex(/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9., +\-]+$/),
    fill: paint.optional(),
    stroke: paint.optional(),
    width: z.number().positive().max(12).optional(),
    rotate: z.number().min(-360).max(360).optional()
  })
  .strict();

export const maneuverDialogSchema = z
  .object({
    title: label,
    helpLabel: label,
    groupLabel: label,
    chooseLabel: label,
    backLabel: label,
    rollLabel: label,
    pairedLabel: label,
    unreachable: label,
    instructions: keyed(["new", "reuse", "automatic"] as const, label),
    columns: positive.max(3),
    width: z.number().int().min(300).max(960),
    buttonHeight: positive.min(40),
    iconSize: positive.min(16).max(80),
    colors: keyed(
      ["paper", "ink", "line", "button", "metal", "active", "contrast", "accent", "roll"] as const,
      z.string().regex(/^#[a-fA-F0-9]{6}$/)
    ),
    choices: z
      .array(
        z
          .object({
            value: z.union([z.literal(""), label]),
            label,
            wide: z.boolean().optional(),
            hint: label.optional(),
            roundHint: label.optional(),
            detail: label.optional(),
            icon: z.array(iconPath).min(1).max(24).optional(),
            previews: z.array(label).min(1).max(32).optional(),
            input: z.object({ label, required: z.boolean() }).strict().optional()
          })
          .strict()
      )
      .min(2)
      .max(34)
  })
  .strict()
  .refine(
    ({ choices }) =>
      choices.some((c) => c.value === "" && !c.input) && new Set(choices.map((c) => c.value)).size === choices.length,
    "Choose unique values and include a blank option without input."
  );

const row = z
  .object({
    attack: z.string().regex(/^\+(?:\d+|d\d+(?:\+\d+)?)$/),
    criticalDie: die,
    criticalTable: label,
    actionDice: z.string().regex(/^\d+d\d+(?:\+\d+d\d+)*$/),
    reflexSave: integer,
    fortitudeSave: integer,
    willSave: integer,
    criticalThreatRange: label.optional(),
    luckDie: die.optional(),
    stealth: integer.optional(),
    divineSpells: z.array(integer.nonnegative()).length(5).optional(),
    spellCapacity: integer.nonnegative().optional(),
    maxSpellLevel: positive.max(5).optional()
  })
  .strict();
const sides = positive.refine((n) => SUPPORTED_DIE_SIDES.some((s) => s === n));
const descriptions = z.record(label, z.string().trim().min(1).max(4000));
const operand = z.union([integer, label]);
const effectStep = z
  .object({
    op: z.enum(["roll", "save", "chance", "entry", "text", "draw", "set"]),
    when: z
      .tuple([label, z.enum(["eq", "between", "ge"]), integer, integer.optional()])
      .or(z.tuple([label, z.enum(["eq", "ge"]), integer]))
      .optional(),
    key: label.optional(),
    label: label.optional(),
    sides: sides.optional(),
    count: z.union([positive.max(20), z.literal("rank")]).optional(),
    value: operand.optional(),
    bonus: operand.optional(),
    add: operand.optional(),
    divide: positive.optional(),
    multiply: integer.optional()
  })
  .strict()
  .refine((s) => !["roll", "save"].includes(s.op) || !!s.sides, "A roll requires a supported die.")
  .refine((s) => s.when?.[1] !== "between" || s.when[3] !== undefined, "A range needs two bounds.");
const effectActions = z.record(
  z.string().regex(/^[0-9]+$/),
  z
    .array(
      z
        .object({
          label,
          target: label.optional(),
          steps: z.array(effectStep).min(1).max(32)
        })
        .strict()
    )
    .min(1)
    .max(8)
);
const playSchema = z
  .object({
    initiativeTies: z.array(z.object({ fields: names, kind: z.enum(["number", "diceCount"]) }).strict()).max(10),
    powers: z.array(z.object({ key: label, heading: label, name: label, start: label, end: names }).strict()),
    abilitySections: z.array(label),
    equipmentRules: descriptions,
    aliases: z.record(label, label),
    showAllDice: z.boolean(),
    occupationDamage: z.record(label, label),
    citations: z.record(label, z.object({ heading: label, label }).strict()),
    checks: z
      .object({
        base: sides,
        untrained: sides,
        partialBonus: integer,
        twoHanded: sides,
        skillDice: z.array(sides),
        skillClasses: names
      })
      .strict(),
    portraits: z.record(
      label,
      z
        .string()
        .max(64000)
        .regex(/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/)
    ),
    captions: descriptions,
    abilityHeadings: descriptions,
    abilityOverrides: z.record(label, descriptions),
    abilityChapters: descriptions,
    abilityHelp: descriptions,
    luckHelp: descriptions,
    luckLinks: z.record(label, z.array(z.object({ anchor: label, label }).strict())),
    spells: z
      .object({
        studyBase: integer,
        studySides: sides,
        studyWeeks: positive,
        swapDivisor: positive,
        burnCritical: positive,
        extraThreshold: positive,
        extraHigh: positive,
        extraDice: z.tuple([positive.max(20), sides]),
        extraRolls: positive.max(2),
        burnHelp: z.array(z.string().min(1).max(2000)).max(12),
        studyHelp: z.string().min(1).max(3000),
        grantHelp: z.string().min(1).max(3000),
        actions: effectActions,
        books: z.object({ divine: label, arcane: label }).strict(),
        targets: z.record(label, names),
        splitDie: positive,
        karma: positive,
        loss: positive,
        persistentCondition: positive,
        burst: positive,
        variableDie: positive,
        dispel: positive,
        randomElement: positive,
        reverseForms: z.record(label, label),
        descriptions,
        patrons: z.array(z.object({ patron: label, spells: names }).strict()),
        minimumBurn: z.record(label, integer.nonnegative()),
        borrowedPenalty: integer,
        borrowedLossMax: integer,
        borrowedFumble: names.refine(
          (a) => a.length === 2 || SUPPORTED_DIE_SIDES.some((n) => n === a.length && n !== 44 && n !== 66)
        ),
        fumbleTrigger: label,
        fumbleSides: sides,
        fumbleHeadings: names,
        failedBurn: label,
        burstEnd: positive,
        burstEndLabel: label,
        dieShifts: z.record(label, integer),
        dispelledDice: z.record(label, sides),
        reverseSteps: integer,
        disapprovalSides: sides,
        criticalFace: positive,
        fumbleFace: positive
      })
      .strict()
  })
  .strict();
export const dccAdvancementSchema = z
  .object({
    play: playSchema.optional(),
    inventory: z
      .object({
        unarmoredFumble: die,
        armor: z.record(
          label,
          z.object({ ac: integer, speed: integer, penalty: integer, fumble: die, shield: z.boolean() }).strict()
        )
      })
      .strict()
      .optional(),
    combat: z
      .object({
        dice: z
          .array(positive.refine((n) => SUPPORTED_DIE_SIDES.some((s) => s === n)))
          .nonempty()
          .refine((dice) => dice.every((value, i) => !i || value > dice[i - 1]), "Dice must be in ascending order."),
        baseDie: positive,
        fumbleFace: positive,
        untrainedFromLevel: integer.nonnegative(),
        weaponFamilies: z.record(label, z.array(label)),
        backstabWeapons: z.record(label, die),
        twoHandedWeapons: z.array(label).optional(),
        equipmentAttacks: z
          .record(
            label,
            z
              .object({
                requires: z.enum(["shield", "armor"]),
                name: label,
                sides: positive.refine((n) => SUPPORTED_DIE_SIDES.some((s) => s === n)),
                damage: die,
                oncePerRound: z.boolean()
              })
              .strict()
          )
          .optional(),
        twoWeaponFighting: z
          .object({
            lightweightWeapons: z.array(label),
            bands: z
              .array(
                z
                  .object({
                    minAgility: integer.nonnegative(),
                    primarySteps: integer,
                    offhandSteps: integer,
                    critical: z.enum(["none", "maximum", "normal"])
                  })
                  .strict()
              )
              .nonempty()
              .refine(
                (rows) => rows.every((row, i) => (i ? row.minAgility > rows[i - 1].minAgility : row.minAgility === 0)),
                "Start at zero and increase Agility thresholds."
              )
          })
          .strict()
          .optional(),
        pairedAttacks: z
          .record(
            label,
            z
              .object({
                agilityCutoff: positive,
                criticalFace: positive,
                primarySteps: integer,
                highAgilityPrimarySteps: integer,
                offhandSteps: integer
              })
              .strict()
          )
          .optional(),
        maneuver: z
          .object({
            title: label,
            label,
            minimum: positive,
            help: z.array(z.string().trim().min(1).max(2000)).max(8),
            dialog: maneuverDialogSchema.optional()
          })
          .strict()
          .optional(),
        mightyDeeds: z
          .array(
            z
              .object({
                name: label,
                effects: z.array(z.string().trim().min(1).max(4000)).min(1).max(32),
                contextStart: z.array(integer.nonnegative()).max(32).optional()
              })
              .strict()
              .refine(
                ({ contextStart, effects }) =>
                  !contextStart ||
                  (contextStart.length === effects.length && contextStart.every((start, i) => start <= i)),
                "Each effect must reference itself or an earlier tier."
              )
          )
          .max(32)
          .optional(),
        reuseDeedClasses: z.array(label).optional(),
        backstabClasses: z.array(label),
        backstabCritical: z.boolean(),
        missileWeapons: z.array(label),
        closeStrengthWeapons: z.array(label),
        ammunition: z.array(label),
        classWeapons: z.record(label, z.array(label)),
        augurEffects: z.record(label, z.enum(["startingWeapon", "critical", "fumble"])),
        fumbleTable: label,
        tables: z.record(
          label,
          z
            .array(
              z
                .object({
                  min: integer.optional(),
                  max: integer.optional(),
                  text: z.string().min(1).max(4000),
                  miss: z.boolean().optional()
                })
                .strict()
            )
            .nonempty()
        )
      })
      .strict()
      .refine(
        (c) => c.dice.includes(c.baseDie) && Object.hasOwn(c.tables, c.fumbleTable),
        "Combat needs its base die and fumble table."
      )
      .refine(({ maneuver, mightyDeeds }) => {
        const choices = maneuver?.dialog?.choices;
        if (!choices) return true;
        const standard = choices.filter((c) => c.value && c.value !== "Custom");
        return (
          standard.length === mightyDeeds?.length &&
          choices.every((c) => {
            if (!c.value || c.value === "Custom") return !c.previews;
            const option = mightyDeeds?.find((o) => o.name === c.value);
            return option && (!c.previews || c.previews.length === option.effects.length);
          })
        );
      }, "Dialog choices and preview tiers must match the maneuver table.")
      .optional(),
    modifiers: z.array(integer).length(16),
    creation: z
      .object({
        occupationDescriptions: z.record(label, z.string().trim().min(1).max(2000)).optional(),
        minimumHpGain: integer.nonnegative(),
        survivorPromotion: z.boolean(),
        startingPurchaseIds: z.array(label).optional(),
        statAbilities: z.record(label, z.enum(dccAbilities)),
        abilityOrder: z
          .array(z.enum(dccAbilities))
          .length(dccAbilities.length)
          .refine((keys) => new Set(keys).size === keys.length, "Ability rolls must be unique."),
        levelOneStart: z
          .object({ replaceStartingPurse: z.boolean(), omitRandomEquipment: z.boolean(), goldUnit: label })
          .strict(),
        coinValues: z.record(z.string().regex(/^[a-z]+$/), z.number().int().min(1).max(1000000)),
        changeCoins: names,
        mercurial: z.object({ sides: positive, luckMultiplier: integer }).strict(),
        luckyWeaponHelp: z.string().max(500),
        notes: keyed(["lowIntelligence", "divine"] as const, z.string().min(1).max(1000)),
        spellNotes: z.object({ divine: label, arcane: label }).strict(),
        ancestries: z.record(
          label,
          z
            .object({
              prefixes: z.array(label),
              speed: positive,
              language: z.string().max(160),
              note: z.string().max(500)
            })
            .strict()
        ),
        commonLanguage: label,
        literacyMinimum: positive,
        languageMinimum: positive,
        baseArmorClass: positive,
        speedLuckMultiplier: integer,
        baseCombat: z.object({ actionDice: die, criticalDie: die, criticalTable: label, attack: label }).strict(),
        fumbleDice: z.record(z.string(), die),
        cropOccupation: label,
        livestock: names,
        cart: label,
        ammunition: z.array(z.object({ contains: label, sides: positive, label: z.string().max(160) }).strict()),
        augurNames: z.record(label, names),
        thiefChecks: z
          .record(
            z.enum(thiefSkills),
            z
              .object({
                help: z.string().trim().min(1).max(600),
                presets: z
                  .array(z.object({ dc: integer, label }).strict())
                  .min(1)
                  .max(20),
                armor: z.boolean().optional(),
                fixedDc: integer.optional(),
                failure: label.optional(),
                naturalOne: label.optional()
              })
              .strict()
          )
          .optional(),
        skillAbilities: z.record(label, z.enum(dccAbilities)),
        pairedSpells: z.tuple([label, label]),
        dependentSpell: label,
        abilityDice: z.tuple([positive, positive]),
        hpDie: positive,
        copperDice: z.tuple([positive, positive]),
        augurTable: label,
        occupationTable: label,
        equipmentTable: label,
        languageTables: z.record(label, label),
        tongues: z.record(label, label),
        instafunnel: z
          .object({
            monster: z.array(label).min(1),
            trap: z.array(label).min(1),
            event: z.array(label).min(1)
          })
          .optional(),
        alignmentDescriptions: z.record(label, z.string().min(1).max(1000)),
        crops: names,
        animals: names,
        loads: names,
        armor: z.record(label, positive),
        augurs: keyed(
          [
            "languages",
            "hp",
            "speed",
            "reflexSave",
            "fortitudeSave",
            "willSave",
            "armorClass",
            "initiative",
            "meleeAttack",
            "missileAttack",
            "meleeDamage",
            "missileDamage"
          ] as const,
          z.array(positive)
        )
      })
      .strict(),
    xp: z
      .array(z.number().int().positive())
      .min(1)
      .max(100)
      .refine((xs) => xs.every((x, i) => !i || x > xs[i - 1]), "XP thresholds must increase."),
    classes: z.record(
      z.string().regex(/^[a-z][a-z0-9-]*$/),
      z
        .object({
          promotion: z
            .object({
              ancestry: label,
              notes: z.array(z.string().min(1).max(1000)).optional(),
              firstLevelNotes: z.array(z.string().min(1).max(1000)).optional(),
              laterNotes: z.array(z.string().min(1).max(1000)).optional(),
              castingAbility: z.enum(dccAbilities).optional(),
              luckyWeapon: z.boolean().optional(),
              luckySpell: z.boolean().optional(),
              freePatronPair: z.boolean().optional(),
              initiativePerLevel: z.boolean().optional(),
              nightlyLuck: z.boolean().optional(),
              shieldBash: die.optional(),
              language: label.optional(),
              languageRolls: z.enum(["one", "modifier"]).optional()
            })
            .strict(),
          hitDie: positive,
          startingGold: z
            .object({
              count: positive,
              sides: positive,
              levelTwoBonus: z
                .union([
                  z.number().int().nonnegative().max(10000),
                  z.object({ count: positive, sides: positive, multiplier: positive }).strict()
                ])
                .optional()
            })
            .strict()
            .optional(),
          rows: z.array(row).min(1).max(100),
          titles: z.record(label, z.array(label).max(100))
        })
        .strict()
    ),
    magic: z.array(z.object({ extra: integer, maximum: integer.min(0).max(5) }).strict()).length(16),
    skills: z.record(
      label,
      z.record(
        z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
        z
          .array(z.union([integer, die]))
          .min(1)
          .max(100)
      )
    ),
    deities: z.record(label, z.object({ names, weapons: label }).strict()),
    languages: z.record(
      label,
      z
        .record(label, positive)
        .refine(
          (values) => Object.values(values).reduce((a, b) => a + b, 0) === 100,
          "Language weights must total 100."
        )
    ),
    occupations: names,
    arcaneSpells: z.array(names).length(5),
    clericSpells: names
  })
  .strict()
  .superRefine((data, ctx) => {
    for (const cls of data.play?.checks.skillClasses ?? []) {
      if (!Object.hasOwn(data.classes, cls))
        ctx.addIssue({
          code: "custom",
          path: ["play", "checks", "skillClasses"],
          message: "Unknown skill class: " + cls
        });
    }
    if (data.combat) {
      const tables = data.combat.tables;
      const references = [
        data.creation.baseCombat.criticalTable,
        ...Object.values(data.classes).flatMap((cls) => cls.rows.map((row) => row.criticalTable))
      ];
      for (const key of new Set(references)) {
        if (!Object.hasOwn(tables, key))
          ctx.addIssue({
            code: "custom",
            path: ["combat", "tables", key],
            message: "Missing referenced critical table."
          });
      }
      for (const [key, rows] of Object.entries(tables)) {
        const invalid = rows.some(
          (row, i) =>
            (i === 0
              ? row.min !== undefined
              : row.min === undefined || row.min !== (rows[i - 1].max ?? Infinity) + 1) ||
            (i === rows.length - 1 ? row.max !== undefined : row.max === undefined) ||
            (row.min !== undefined && row.max !== undefined && row.min > row.max)
        );
        if (invalid)
          ctx.addIssue({
            code: "custom",
            path: ["combat", "tables", key],
            message: "Rows must cover every integer exactly once in ascending order, with open outer bounds."
          });
      }
    }
    const { ancestries, languageTables, alignmentDescriptions, tongues } = data.creation;
    const alignments = Object.keys(alignmentDescriptions);
    if (
      !alignments.length ||
      alignments.some(
        (a) => !Object.hasOwn(tongues, a) || !Object.hasOwn(data.deities, a) || !Object.hasOwn(data.skills, a)
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["creation", "alignmentDescriptions"],
        message: "Each alignment needs a tongue, faith and skills."
      });
    if (
      Object.values(ancestries).filter((a) => a.prefixes.length === 0).length !== 1 ||
      Object.keys(ancestries).some((a) => !Object.hasOwn(languageTables, a))
    )
      ctx.addIssue({
        code: "custom",
        path: ["creation", "ancestries"],
        message: "Declare one default ancestry and a language table for each ancestry."
      });
    const { coinValues, changeCoins, fumbleDice, armor } = data.creation;
    if (
      !Object.hasOwn(coinValues, data.creation.levelOneStart.goldUnit) ||
      changeCoins.some((unit) => !Object.hasOwn(coinValues, unit)) ||
      coinValues[changeCoins[changeCoins.length - 1]] !== 1
    )
      ctx.addIssue({
        code: "custom",
        path: ["creation", "changeCoins"],
        message: "Change must use declared denominations ending with the base coin."
      });
    if ([0, ...Object.values(armor)].some((value) => !Object.hasOwn(fumbleDice, value)))
      ctx.addIssue({
        code: "custom",
        path: ["creation", "fumbleDice"],
        message: "Each starting armor bonus needs a fumble die."
      });
    for (const [cls, definition] of Object.entries(data.classes)) {
      if (
        !Object.hasOwn(ancestries, definition.promotion.ancestry) ||
        alignments.some((a) => !Object.hasOwn(definition.titles, a))
      )
        ctx.addIssue({
          code: "custom",
          path: ["classes", cls],
          message: "A class needs a declared ancestry and titles for each alignment."
        });
      if (definition.rows.length !== data.xp.length)
        ctx.addIssue({
          code: "custom",
          path: ["classes", cls, "rows"],
          message: "Each XP threshold requires one class row."
        });
      const first = definition.rows[0];
      if (
        Boolean(first?.divineSpells || first?.spellCapacity !== undefined) !==
        Boolean(definition.promotion.castingAbility)
      )
        ctx.addIssue({
          code: "custom",
          path: ["classes", cls, "promotion"],
          message: "Class spell progression needs a casting ability."
        });
      for (const [i, r] of definition.rows.entries()) {
        if (
          Object.keys(first).sort().join() !== Object.keys(r).sort().join() ||
          (r.spellCapacity === undefined) !== (r.maxSpellLevel === undefined) ||
          r.attack.includes("d") !== first.attack.includes("d")
        )
          ctx.addIssue({
            code: "custom",
            path: ["classes", cls, "rows", i],
            message: "Inconsistent class progression."
          });
      }
      if (definition.promotion.languageRolls && !Object.hasOwn(data.languages, cls))
        ctx.addIssue({ code: "custom", path: ["classes", cls, "promotion"], message: "Missing language table." });
    }
    for (const alignment of Object.keys(data.skills))
      for (const key of Object.keys(data.skills[alignment]))
        if (
          data.skills[alignment][key].length !== data.xp.length ||
          data.skills[alignment][key].some((value) => typeof value !== typeof data.skills[alignment][key][0])
        )
          ctx.addIssue({
            code: "custom",
            path: ["skills", alignment, key],
            message: "Each level needs a skill value, consistently dice or numeric bonuses."
          });
  });
