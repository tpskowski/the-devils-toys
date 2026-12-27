// Compare complete results and error messages without printing supplied
// rule book data. Run with an optional compiled WebAssembly reference.
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import path from "node:path";
import * as rules from "../../shared/src/index.ts";
const [binary, ...inputs] = process.argv.slice(2);
const wasm = process.env.DEVILS_TEST_WASM
  ? (await import(pathToFileURL(path.resolve(process.env.DEVILS_TEST_WASM)))).rule
  : null;
const child = spawn(binary, ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const closed = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let checks = 0,
  errors = 0,
  failures = 0;
const reference = {
  recovery: rules.recoveryOption,
  fullRecovery: rules.fullRecoveryChanges,
  validate: rules.validateSystemComposition,
  resolve: rules.resolveSystemConfiguration,
  supplements: rules.roomSupplementModules,
  merge: rules.mergeSystemConfigurations,
  context: rules.resolveCharacterContext,
  new: rules.newCharacterRuleContext,
  inferred: (s, _cfg, sheet) => rules.inferredCharacterContext(s, sheet),
  entries: rules.characterEntryChoices,
  group: (s, cfg) =>
    s.composition
      ? rules.groupPageForConfiguration(s, rules.resolveSystemConfiguration(s.composition, cfg))
      : s.groupPage
};
function call(fn) {
  try {
    return { value: JSON.parse(JSON.stringify(fn() ?? null)) };
  } catch (e) {
    return { error: e.message ?? String(e) };
  }
}
async function check(name, ...args) {
  const expected = call(() => reference[name](...args));
  const op = "books." + name;
  child.stdin.write(JSON.stringify([op, args]) + "\n");
  const { value, done } = await lines.next();
  if (done) throw new Error("Rules process stopped early");
  const native = JSON.parse(value);
  const web = wasm ? call(() => JSON.parse(wasm(op, JSON.stringify(args)))) : expected;
  checks++;
  if (expected.error) errors++;
  if (!isDeepStrictEqual(expected, native) || !isDeepStrictEqual(expected, web)) {
    failures++;
    if (failures <= 12)
      console.error(
        "Mismatch",
        checks,
        name,
        expected.error ? "error" : "success",
        "native",
        isDeepStrictEqual(native, expected),
        "WASM",
        isDeepStrictEqual(web, expected)
      );
  }
  return expected.value;
}
const config = (base, ...modules) => ({ base, modules, resolutions: {} });
const empty = { sections: [], lists: [] };
const option = (id, extra) => ({
  fieldKey: "career",
  id,
  label: "Scribe",
  aliases: ["Historian"],
  requires: [],
  ...extra
});
const system = {
  characterSheet: {
    sections: [
      {
        id: "main",
        fields: [
          { key: "career", label: "Calling", kind: "text" },
          { key: "other", kind: "text" },
          { key: "fatigue", kind: "checkbox" },
          { key: "power", kind: "number", meter: { markers: [{ at: 1, label: "One" }] } }
        ]
      }
    ],
    lists: []
  },
  composition: {
    defaultBase: "base",
    bases: [
      { id: "base", label: "Basic", modules: ["base"] },
      { id: "solo", label: "Other", modules: ["solo"], characterSignature: ["unique"] }
    ],
    modules: [
      {
        id: "base",
        label: "Base",
        kind: "base",
        contentModules: [],
        requires: [],
        characterOptions: [
          option("scribe", {
            aliases: ["Historian", "Ancient"],
            sourceLabel: "Early",
            combinesWith: { fieldKey: "other", label: "Title" },
            additionalChoice: { key: "partner", label: "Partner", fieldKey: "career" }
          })
        ],
        characterSheet: {
          defaultValues: { power: 1 },
          meterMarkerOverrides: [{ fieldKey: "power", whenChecked: "fatigue", at: 1, label: "Low" }]
        }
      },
      { id: "solo", label: "Solo", kind: "base", contentModules: [], requires: [] },
      {
        id: "a",
        kind: "book",
        label: "A",
        requires: [],
        contentModules: [],
        characterOptions: [option("novice", { sourceLabel: "Late" })],
        groupPage: { sections: [{ id: "priv", visibility: "gm", fields: [{ key: "$director.note" }] }] }
      },
      {
        id: "b",
        kind: "book",
        label: "B",
        requires: ["a"],
        contentModules: [],
        mechanics: [{ id: "test", scope: "room", variant: "first" }]
      },
      {
        id: "c",
        kind: "book",
        label: "C",
        requires: [],
        contentModules: [],
        mechanics: [{ id: "test", scope: "room", variant: "second" }]
      }
    ],
    mechanicVariants: [
      { mechanic: "test", variant: "first", requires: ["b"], characterSheet: { removeFields: ["power"] } }
    ],
    modes: [
      {
        id: "mode",
        moduleId: "b",
        default: "left",
        label: "Options",
        choices: [{ id: "left" }, { id: "right", characterLink: { label: "Pair", sharedFields: ["power"] } }]
      }
    ]
  },
  entryCatalogues: [
    {
      fieldKey: "entries",
      options: [
        { id: "alpha", providers: ["a", "c"] },
        { id: "beta", requires: ["c"] }
      ]
    }
  ]
};
async function compare(s) {
  const d = s.composition;
  if (!d) {
    await check("context", s, undefined, {});
    await check("entries", s);
    await check("group", s);
    return;
  }
  await check("validate", d);
  const common = config(d.defaultBase);
  await check("resolve", d, common);
  await check("merge", d, common, common);
  await check("resolve", d, config("no-such-base"));
  await check("resolve", d, config(d.defaultBase, "not-declared"));
  await check("resolve", d, { ...common, resolutions: { unknown: "none" } });
  await check("resolve", d, { ...common, modes: { unknown: "none" } });
  for (const profile of d.bases) {
    const cfg = config(profile.id);
    await check("supplements", d, profile.id);
    const world = await check("resolve", d, cfg);
    if (!world) continue;
    for (const op of ["group", "entries"]) await check(op, s, cfg);
    const context = await check("new", s, cfg);
    await check("context", s, cfg, {}, context);
    const legacy = Object.fromEntries((profile.characterSignature ?? []).map((k) => [k, 1]));
    await check("inferred", s, cfg, legacy);
    await check("context", s, cfg, legacy);
    for (const other of d.bases) {
      const traveler = await check("new", s, cfg, other.id);
      await check("context", s, cfg, {}, traveler);
    }
  }
  for (const [i, m] of d.modules.entries()) {
    const cfg = config(d.defaultBase, m.id);
    const state = await check("resolve", d, cfg);
    if (!state) continue;
    if (i % 13 === 0 || m.groupPage || m.groupFieldOptions || m.characterSheet || m.characterOptions) {
      await check("group", s, cfg);
      const ctx = await check("new", s, cfg);
      const item = m.characterOptions?.[0];
      const sheet = item ? { [item.fieldKey]: item.id } : {};
      await check("context", s, cfg, sheet, ctx);
      await check("context", s, common, sheet, ctx);
    }
    if (i % 23 === 0) {
      await check("resolve", d, common, cfg, false);
      await check("resolve", d, common, cfg, true);
      await check("merge", d, common, cfg);
    }
  }
  for (const m of d.modes ?? [])
    for (const c of m.choices) {
      const cfg = { ...config(d.defaultBase, m.moduleId), modes: { [m.id]: c.id } };
      if (await check("resolve", d, cfg)) {
        await check("group", s, cfg);
        await check("context", s, cfg, {}, await check("new", s, cfg));
      }
    }
}
try {
  await compare(system);
  const choice = { usedField: "rested", clearOne: true, rolls: [{ current: "hp" }, { current: "wp" }] };
  const rest = {
    pools: [
      { current: "hp", maximum: "maxHp" },
      { current: "wp", maximum: "maxWp" }
    ],
    limits: [
      { field: "hurt", allow: ["hp"] },
      { field: "spent", allow: ["wp"] }
    ],
    clear: ["tired"],
    partial: { options: [choice] }
  };
  for (const values of [
    {},
    { maxHp: 3, maxWp: "  " },
    { maxHp: "7", maxWp: 10 },
    { hurt: true, maxHp: 3 },
    { spent: true, maxWp: 1.5 },
    { hurt: true, spent: true },
    { hurt: 1, maxHp: "0x1e", maxWp: "3" }
  ]) {
    const sheet = { rested: true, tired: true, ...values };
    await check("recovery", rest, choice, sheet);
    await check("fullRecovery", rest, sheet);
  }
  const protectedSystem = structuredClone(system);
  protectedSystem.characterSheet.sections[0].advancement = { markSuffix: "Check", ratings: ["secret", "absent"] };
  protectedSystem.characterSheet.sections[0].fields.push({
    key: "spells",
    kind: "entries",
    entryMarking: { categories: ["Ordinary"] }
  });
  const hidden = {
    id: "extra",
    kind: "mechanic",
    label: "Extra",
    contentModules: [],
    requires: [],
    characterSheet: {
      protect: true,
      scope: "character",
      addToSheet: "Training",
      sections: [
        {
          id: "more",
          fields: [
            { key: "secret", kind: "number", label: "Secret" },
            { key: "secretCheck", kind: "checkbox", label: "Used" }
          ]
        }
      ]
    }
  };
  protectedSystem.composition.modules.push(hidden, {
    id: "book",
    kind: "book",
    label: "Book",
    contentModules: [],
    requires: ["extra"],
    characterSheet: { spendOptions: { power: [{ cost: 2, label: "Run" }] }, entryCategories: { spells: ["More"] } }
  });
  await check("validate", protectedSystem.composition);
  await check("resolve", protectedSystem.composition, config("base", "extra"));
  for (const cfg of [config("base"), config("base", "book")]) {
    const context = await check("new", protectedSystem, cfg);
    for (const secret of [0, 1, "", [], ["on"], true, false, null])
      await check("context", protectedSystem, cfg, { secret }, context);
    await check("context", protectedSystem, cfg, {}, { ...context, modules: ["extra"] });
  }
  hidden.characterSheet.scope = "room";
  await check("validate", protectedSystem.composition);
  for (const values of [
    { career: "Ancient", partner: "novice", fatigue: true },
    { career: "Historian" },
    { career: "unknown" },
    { entries: [{ catalogueId: "alpha" }, { catalogueId: "beta" }] },
    { entries: [{ catalogueId: "undeclared" }] }
  ]) {
    await check("context", system, config("base", "a"), values);
  }
  for (const mutate of [
    (d) => d.modules[0].requires.push("base"),
    (d) => d.modules.push(d.modules[0]),
    (d) => d.bases[0].modules.push("nope"),
    (d) => (d.modes[0].choices[1].characterLink.sharedFields = []),
    (d) => (d.modes[0].default = "none"),
    (d) => (d.modules[0].characterOptions[0].requires = ["none"])
  ]) {
    const d = structuredClone(system.composition);
    mutate(d);
    await check("validate", d);
  }
  await check("resolve", system.composition, config("base", "b", "c"));
  await check("resolve", system.composition, { ...config("base", "b", "c"), resolutions: { test: "first" } });
  for (const root of ["fixtures/toybox", "fixtures/plainbox", ...inputs]) {
    const before = checks;
    await compare(JSON.parse(await readFile(path.join(root, "system.json"), "utf8")));
    console.log("Compared", checks - before, "cases");
  }
  console.log({ checks, errors, failures, wasm: !!wasm });
  if (failures) process.exitCode = 1;
} finally {
  child.stdin.end();
  const [exit] = await closed;
  if (exit !== 0) process.exitCode = 1;
}
