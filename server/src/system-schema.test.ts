import { describe, expect, it } from "vitest";
import { gameSystemSchema } from "./system-schema.js";
import { toyboxDefinition } from "./test-fixture.js";

/** A valid system to mutate, so each rejection test differs in exactly one way. */
const valid = () => JSON.parse(JSON.stringify(toyboxDefinition())) as Record<string, unknown>;

const firstIssue = (value: unknown) => {
  const result = gameSystemSchema.safeParse(value);
  expect(result.success).toBe(false);
  return result.error!.issues[0];
};

describe("the system schema", () => {
  it.each(["advancement", "recovery"])("only accepts rollable dice for %s", (action) => {
    const system = toyboxDefinition();
    const section = system.characterSheet.sections[0];
    const withDie = (sides: number) => {
      const rule =
        action === "advancement"
          ? {
              label: "Advance",
              sides,
              maximum: 18,
              ratings: ["skill"],
              markSuffix: "Mark",
              reportField: "report",
              rewardField: "points"
            }
          : {
              label: "Rest",
              pools: [{ current: "hp", maximum: "max" }],
              clear: [],
              partial: {
                reportField: "report",
                options: [{ label: "Break", usedField: "used", rolls: [{ current: "hp", sides }] }]
              }
            };
      return { ...system, characterSheet: { ...system.characterSheet, sections: [{ ...section, [action]: rule }] } };
    };
    expect(gameSystemSchema.safeParse(withDie(6)).success).toBe(true);
    expect(firstIssue(withDie(9)).path).toContain("sides");
  });
  it("preserves an explicit character wizard default and rejects non-boolean settings", () => {
    for (const value of [true, false]) {
      const system = gameSystemSchema.parse({ ...valid(), defaultCharacterWizardOnEntry: value });
      expect(system.defaultCharacterWizardOnEntry).toBe(value);
    }
    expect(firstIssue({ ...valid(), defaultCharacterWizardOnEntry: "false" }).path).toEqual([
      "defaultCharacterWizardOnEntry"
    ]);
  });

  it("requires distinct ordered hit thresholds and nonempty outcome names", () => {
    const tiers = { miss: "Miss", weakHit: "Weak", strongHit: "Strong", strongHitAt: 10 };
    const validate = (values: typeof tiers & { modifierLimits?: { min: number; max: number } }, label = "Move") =>
      gameSystemSchema.safeParse({
        ...valid(),
        dice: {
          skillCheck: { dice: "2d6", success: "equal-or-over", defaultDifficulty: 7, label, tiers: values }
        }
      }).success;
    expect(validate(tiers)).toBe(true);
    expect(validate({ ...tiers, strongHitAt: 7 })).toBe(false);
    expect(validate({ ...tiers, weakHit: "  " })).toBe(false);
    expect(validate(tiers, " ")).toBe(false);
    expect(validate(tiers, "A".repeat(40))).toBe(true);
    expect(validate(tiers, "A".repeat(41))).toBe(false);
    expect(validate({ ...tiers, modifierLimits: { min: -3, max: 4 } })).toBe(true);
    expect(validate({ ...tiers, modifierLimits: { min: 2, max: 1 } })).toBe(false);
    expect(validate({ ...tiers, modifierLimits: { min: -2.5, max: 3 } })).toBe(false);
  });

  // The test the schema exists for. A working system is a GameSystem, so a
  // schema that rejects one is wrong about the type rather than about the
  // system — and a schema that quietly drops a field it does not know would let
  // a bundle lose it. Strict objects plus this test is what keeps the two in
  // step. It ran over the three compiled systems once; each of those now runs
  // the same check against this schema in its own CI, through `systems:validate`.
  it("accepts a whole system, field for field", () => {
    const definition = JSON.parse(JSON.stringify(toyboxDefinition()));
    const result = gameSystemSchema.safeParse(definition);
    expect(
      result.success,
      result.error?.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")
    ).toBe(true);
    expect(result.data).toEqual(definition);
  });

  it("keeps every field it was given, so a bundle cannot lose one in transit", () => {
    const parsed = gameSystemSchema.parse(valid());
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(valid()).sort());
  });

  it("refuses a key it does not know, rather than dropping it", () => {
    const issue = firstIssue({ ...valid(), sheetLayout: "two-column" });
    expect(issue.code).toBe("unrecognized_keys");
  });

  it("refuses a misspelled key inside a nested definition", () => {
    const system = valid();
    (system.npcStatblock as Record<string, unknown>).hitPointKey = "hp";
    expect(firstIssue(system).code).toBe("unrecognized_keys");
  });

  it("refuses an id that is not a usable slug", () => {
    for (const id of ["Monolith2", "9lives", "m", "monolith 2", "monolith/2", ""])
      expect(gameSystemSchema.safeParse({ ...valid(), id }).success).toBe(false);
    for (const id of ["monolith-2", "cairn2", "thirteenth-age"])
      expect(gameSystemSchema.safeParse({ ...valid(), id }).success).toBe(true);
  });

  it.each([
    ["heroic", "used"],
    ["digital", "grim"]
  ])("reads retired system default %s as %s", (id, expected) => {
    expect(gameSystemSchema.parse({ ...valid(), defaultTheme: id }).defaultTheme).toBe(expected);
  });

  it("refuses a theme this build does not ship", () => {
    expect(gameSystemSchema.safeParse({ ...valid(), defaultTheme: "neon" }).success).toBe(false);
  });

  it("refuses a system with no source document", () => {
    expect(firstIssue({ ...valid(), sourceDocuments: [] }).message).toContain("at least one source document");
  });

  it("requires a source document to state its licence", () => {
    const system = valid();
    const [source] = system.sourceDocuments as Record<string, unknown>[];
    delete source.license;
    expect(gameSystemSchema.safeParse(system).success).toBe(false);
  });

  it("refuses a warning rule of a kind it has no evaluator for", () => {
    const system = valid();
    system.warningRules = [{ kind: "script", source: "sheet.hp < 0", message: "no" }];
    expect(gameSystemSchema.safeParse(system).success).toBe(false);
  });

  it("refuses a function anywhere, which is the whole point", () => {
    // Not reachable through JSON, but the schema is what stands between an
    // uploaded file and the registry, so it should say no to this shape too.
    const system = valid();
    system.warningRules = [() => ["always"]];
    expect(gameSystemSchema.safeParse(system).success).toBe(false);
    expect(gameSystemSchema.safeParse({ ...valid(), characterSheet: () => ({}) }).success).toBe(false);
  });

  it("accepts each warning rule the built-ins actually use", () => {
    const system = valid();
    system.warningRules = [
      { kind: "range", key: "corruption", min: 1, max: 30, message: "out of range" },
      { kind: "flag", key: "deprived", equals: true, message: "deprived" },
      { kind: "list-occupancy", listKey: "augmentations", tiers: [{ atLeast: 6, message: "half" }] },
      {
        kind: "compare",
        key: "readied",
        against: "str",
        operator: ">",
        scale: 0.5,
        message: "heavy",
        beyond: { offset: 2, message: "far too heavy" }
      }
    ];
    expect(gameSystemSchema.safeParse(system).success).toBe(true);
  });

  // Choosing is choosing between things: a `choose` on a single named table
  // offers a player one button naming the table the step was going to roll
  // anyway, which is a declaration that says nothing.
  it("refuses a table roll that lets the player choose but offers nothing to choose between", () => {
    const system = valid();
    const creation = system.characterCreation as { steps: Record<string, unknown>[] };
    const step = creation.steps.find((candidate) => candidate.id === "knack") as { tables: Record<string, unknown>[] };
    step.tables = [{ table: "Guild Knacks (d6)", column: "Knack", choose: true }];
    expect(gameSystemSchema.safeParse(system).success).toBe(false);
  });

  it("refuses a statblock with no fields, which nothing could edit", () => {
    const system = valid();
    (system.npcStatblock as Record<string, unknown>).fields = [];
    expect(gameSystemSchema.safeParse(system).success).toBe(false);
  });

  it("accepts both statblock readers by name and neither by any other", () => {
    for (const parser of ["inline", "labelled"]) {
      const system = valid();
      (system.npcStatblock as Record<string, unknown>).parser = parser;
      expect(gameSystemSchema.safeParse(system).success).toBe(true);
    }
    const system = valid();
    (system.npcStatblock as Record<string, unknown>).parser = "cwn";
    expect(gameSystemSchema.safeParse(system).success).toBe(false);
  });
});
