import { describe, expect, it } from "vitest";
import {
  composeCharacterSheet,
  missingCharacterModules,
  resolveSystemConfiguration,
  roomSupplementModules,
  validateSystemComposition,
  type SystemComposition,
  type SystemConfiguration
} from "./system-composition.js";

const definition = (): SystemComposition => ({
  defaultBase: "core",
  bases: [
    { id: "core", label: "Core", modules: ["core"] },
    { id: "adventure", label: "Adventure", modules: ["adventure"] },
    { id: "superheroes", label: "Superheroes", modules: ["superheroes"] }
  ],
  modules: [
    {
      id: "core",
      label: "Core",
      kind: "base",
      requires: [],
      contentModules: ["core-rules"],
      mechanics: [{ id: "resource", variant: "adrenaline", scope: "room" }]
    },
    {
      id: "adventure",
      label: "Adventure",
      kind: "base",
      requires: [],
      contentModules: ["adventure-rules"],
      mechanics: [{ id: "resource", variant: "luck", scope: "room" }]
    },
    {
      id: "superheroes",
      label: "Superheroes",
      kind: "base",
      requires: ["powers"],
      contentModules: ["superheroes-rules"]
    },
    {
      id: "powers",
      label: "Powers",
      kind: "mechanic",
      requires: [],
      contentModules: ["powers-rules"],
      mechanics: [{ id: "powers", variant: "superpower", scope: "character" }]
    },
    {
      id: "armored",
      label: "The Armored",
      kind: "role",
      requires: ["powers"],
      contentModules: ["armored-rules"],
      characterOptions: [{ id: "superheroes/armored", label: "The Armored", fieldKey: "role", requires: ["powers"] }]
    },
    {
      id: "other-core",
      label: "Other Core",
      kind: "book",
      crossoverOnly: true,
      requires: [],
      contentModules: [],
      mechanics: [{ id: "resource", variant: "luck", scope: "room" }]
    },
    ...["star-raiders", "neon-noir"].map((id) => ({
      id,
      label: id,
      kind: "flick" as const,
      requires: [],
      contentModules: [id]
    })),
    { id: "world-of-killers", label: "World of Killers", kind: "book", requires: [], contentModules: ["killers"] },
    ...["everything-at-once", "insert-coin"].map((id) => ({
      id,
      label: id,
      kind: "crossover" as const,
      requires: [],
      contentModules: [id]
    }))
  ]
});
const config = (modules: string[] = [], base = "core", resolutions = {}): SystemConfiguration => ({
  base,
  modules,
  resolutions
});

describe("declarative book composition", () => {
  it("filters supplements by transitive requirements and conflicts in either direction", () => {
    const system = definition();
    const book = system.modules.find((module) => module.id === "world-of-killers")!;
    const dependency = system.modules.find((module) => module.id === "powers")!;
    book.requires = [dependency.id];
    dependency.requires = ["adventure"];
    const offered = (base: string) => roomSupplementModules(system, base).includes(book);
    expect(offered("core")).toBe(false);
    expect(offered("adventure")).toBe(true);
    dependency.requires = [];
    dependency.conflictsWith = ["core"];
    expect(offered("core")).toBe(false);
    dependency.conflictsWith = [];
    system.modules.find((module) => module.id === "core")!.conflictsWith = [dependency.id];
    expect(offered("core")).toBe(false);
    expect(offered("adventure")).toBe(true);
  });

  it.each(["core", "adventure", "superheroes"])("selects the %s base without enabling other bases", (base) => {
    const result = resolveSystemConfiguration(definition(), config([], base));
    expect(result.base.id).toBe(base);
    expect(result.modules.filter((module) => module.kind === "base").map((module) => module.id)).toEqual([base]);
  });
  it("defaults to Core and keeps World of Killers independent of the one Flick", () => {
    expect(resolveSystemConfiguration(definition()).base.id).toBe("core");
    expect(resolveSystemConfiguration(definition(), config(["world-of-killers", "star-raiders"])).moduleIds).toEqual([
      "core",
      "star-raiders",
      "world-of-killers"
    ]);
  });
  it("refuses multiple Flicks until either crossover mode is enabled", () => {
    const flicks = ["neon-noir", "star-raiders"];
    expect(() => resolveSystemConfiguration(definition(), config(flicks))).toThrow(/crossover/);
    for (const crossover of ["everything-at-once", "insert-coin"])
      expect(resolveSystemConfiguration(definition(), config([...flicks, crossover])).moduleIds).toContain(crossover);
  });
  it("does not replace or combine crossover modes", () => {
    expect(() => resolveSystemConfiguration(definition(), config(["everything-at-once", "insert-coin"]))).toThrow(
      /one crossover/
    );
    expect(() =>
      resolveSystemConfiguration(definition(), config(["insert-coin"]), config(["everything-at-once"]))
    ).toThrow(/cannot remove/);
  });
  it("locks the base and makes every module and prior resolution addition-only", () => {
    expect(() => resolveSystemConfiguration(definition(), config([], "adventure"), config())).toThrow(
      /base profile is locked/
    );
    expect(() => resolveSystemConfiguration(definition(), config(), config(["world-of-killers"]))).toThrow(
      /addition-only/
    );
    expect(() =>
      resolveSystemConfiguration(definition(), config(), config([], "core", { resource: "adrenaline" }))
    ).toThrow(/resolution.*locked/);
  });
  it("enables a Role with its mechanics without enabling its parent book", () => {
    const resolved = resolveSystemConfiguration(definition(), config(["armored"]));
    expect(resolved.moduleIds).toEqual(["armored", "core", "powers"]);
    expect(resolved.characterOptions.map((option) => option.id)).toEqual(["superheroes/armored"]);
    expect(resolved.characterMechanics).toEqual({ powers: ["superpower"] });
    expect(resolved.mechanics).not.toHaveProperty("powers");
    expect(resolveSystemConfiguration(definition()).characterOptions).toEqual([]);
  });
  it("refuses unavailable dependencies on a travelling character", () => {
    expect(missingCharacterModules(["armored", "powers"], ["core"])).toEqual(["armored", "powers"]);
    expect(missingCharacterModules(["armored", "powers"], ["core", "armored", "powers"])).toEqual([]);
  });
  it("requires an explicit replacement, and resolves identically in every selection order", () => {
    const first = ["other-core", "insert-coin", "world-of-killers"];
    expect(() => resolveSystemConfiguration(definition(), config(first))).toThrow(/Resolve resource explicitly/);
    const left = resolveSystemConfiguration(definition(), config(first, "core", { resource: "luck" }));
    const right = resolveSystemConfiguration(definition(), config([...first].reverse(), "core", { resource: "luck" }));
    expect(left).toEqual(right);
    expect(left.mechanics.resource).toBe("luck");
    expect(left.cacheKey).not.toBe(resolveSystemConfiguration(definition()).cacheKey);
  });
  it("refuses invented resolutions, unavailable books and another base module", () => {
    expect(() => resolveSystemConfiguration(definition(), config([], "core", { resource: "power" }))).toThrow(
      /Invalid resolution/
    );
    expect(() => resolveSystemConfiguration(definition(), config([], "core", { hidden: "power" }))).toThrow(
      /unavailable mechanic/
    );
    expect(() => resolveSystemConfiguration(definition(), config(["other-core"]))).toThrow(/crossover mode/);
    expect(() => resolveSystemConfiguration(definition(), config(["adventure"]))).toThrow(/another base/);
    expect(() => resolveSystemConfiguration(definition(), config(["missing"]))).toThrow(/Unknown module/);
  });
  it("detects a one-sided conflict independent of selection order", () => {
    const system = definition();
    system.modules.find((module) => module.id === "star-raiders")!.conflictsWith = ["world-of-killers"];
    for (const ids of [
      ["star-raiders", "world-of-killers"],
      ["world-of-killers", "star-raiders"]
    ])
      expect(() => resolveSystemConfiguration(system, config(ids))).toThrow(/conflicts/);
  });
  it("rejects unused cycles, missing references and duplicate identities at install time", () => {
    const cycle = definition();
    cycle.modules.find((module) => module.id === "powers")!.requires = ["armored"];
    expect(() => validateSystemComposition(cycle)).toThrow(/Cyclic/);
    const duplicate = definition();
    duplicate.modules.push(duplicate.modules[0]);
    expect(() => validateSystemComposition(duplicate)).toThrow(/unique/);
    expect(() => validateSystemComposition(definition(), ["core-rules"])).toThrow(/Unknown content/);
    const missing = definition();
    missing.modules[0].requires = ["missing"];
    expect(() => validateSystemComposition(missing)).toThrow(/Unknown required/);
  });
  it("merges namespaced sheet fragments and rejects ambiguous storage", () => {
    const sheet = {
      sections: [{ id: "identity", label: "Hero", fields: [{ key: "name", label: "Name", kind: "text" as const }] }],
      lists: []
    };
    const module = definition().modules[3];
    module.characterSheet = {
      sections: [
        { id: "powers", label: "Powers", fields: [{ key: "superheroes.power", label: "Power", kind: "text" }] }
      ]
    };
    expect(composeCharacterSheet(sheet, [module]).sections).toHaveLength(2);
    module.characterSheet.sections![0].fields[0].key = "name";
    expect(() => composeCharacterSheet(sheet, [module])).toThrow(/unique storage/);
    module.characterSheet.sections![0].id = "identity";
    expect(() => composeCharacterSheet(sheet, [module])).toThrow(/Conflicting sheet section/);
  });
});
