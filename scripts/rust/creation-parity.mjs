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
function call(fn) {
  try {
    return { value: JSON.parse(JSON.stringify(fn() ?? null)) };
  } catch (e) {
    return { error: e.message ?? String(e) };
  }
}
async function check(name, ...args) {
  const expected = call(() => reference[name](...args));
  const op = "creation." + name;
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
// Test the *original* server read projection on a fresh database. A supplied
// system contributes declarative rules and items only, never executable code.
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
const scratch = await mkdtemp(path.join(os.tmpdir(), "devils-creation-parity-"));
process.env.DEVILS_TOYS_DATA_DIR = scratch;
const api = await import("../../server/src/character-creation.ts");
const { systemMarkdown, registerSystem } = await import("../../server/src/systems.ts");
const { db } = await import("../../server/src/db.ts");
const { characterItemsFor } = await import("../../server/src/character-items.ts");
const { characterVicesFor } = await import("../../server/src/character-vices.ts");
const { compactTables } = await import("../../server/src/roll-tables.ts");
const { supplementCreation } = await import("../../server/src/creation-supplements.ts");
const { placeCrewKit } = await import("../../server/src/crew-kit.ts");
const reference = {
  crewKit: (original, previous, next, capacity) => {
    const placed = placeCrewKit(original, previous, next, capacity);
    return placed ? { sheet: { ...original, ...placed.sheet }, slots: placed.slots } : null;
  },
  supplement: supplementCreation,
  replace: (source, step, previous, value, count) => {
    const next = structuredClone(value);
    const sheet = api.replaceCreationEntries(source, step, previous, next, count);
    return { sheet, next };
  },
  options: (md, _, step) => api.creationPacketOptions(md, compactTables("toybox", step.under), step),
  perform: (step, context, source, unit) =>
    api.performCreationStep(step, {
      system: source.system.id,
      ...context,
      totals: new Map(Object.entries(context.totals)),
      random: () => unit
    }),
  apply: api.applyCreationWrite,
  revert: api.revertCreationWrite,
  available: api.availableCreationSteps,
  review: api.creationRatingReview,
  issues: api.guidedCreationIssues,
  entry: rules.creationEntryFrom,
  derive: api.deriveValue,
  scores: api.scoreAssignment,
  refuse: api.refuseScoreAssignment,
  selection: rules.ratingSelectionError,
  read: (d, system, raw) => {
    registerSystem({ id: system, characterCreation: d });
    return api.readCreationDraft(system, raw);
  }
};
try {
  const training = {
    kind: "derive",
    id: "train",
    derive: [{ key: "skill", source: "score" }],
    selection: { groups: { s: { fields: [], specialties: { skill: [] } } } }
  };
  const grant = {
    kind: "grant",
    id: "start",
    entryInto: { field: "talents" },
    entryChoices: {
      entryText: "Grade One",
      ratingStep: "train",
      common: ["Kick"],
      byRating: { skill: [] },
      marking: { label: "Active", field: "level", ladder: [{ atLeast: 1, value: 1 }] }
    }
  };
  const book = {
    id: "addon",
    requires: ["fields"],
    characterSheet: { specialties: { step: "train", like: "skill", group: "s", ratings: { aim: ["skill"] } } }
  };
  const fields = {
    id: "fields",
    requires: [],
    characterSheet: { sections: [{ fields: [{ key: "aim", kind: "number" }] }] }
  };
  const arrow = {
    title: "Arrow",
    text: "Grade One\r\nSharp",
    id: "addon/arrow",
    startingChoice: { step: "start", rating: "aim" }
  };
  const guide = { steps: [training, grant] };
  const catalogues = {
    talents: [arrow, { title: "Kick", text: "Grade One", id: "addon/kick", startingChoice: { step: "start" } }]
  };
  const modules = [fields, book];
  const extended = await check("supplement", guide, modules, catalogues);
  for (const mutate of [
    ([, b]) => (b.characterSheet.specialties.step = "absent"),
    ([, b]) => (b.characterSheet.specialties.like = "absent"),
    ([, b]) => (b.requires = []),
    ([, b]) => (b.characterSheet.specialties.ratings.aim = ["absent"]),
    (_, c) => (c.talents[0].startingChoice.step = "train"),
    (_, c) => (c.talents[0].startingChoice.rating = "missing"),
    (_, c) => (c.talents[0].text = "Bad header"),
    (_, c) => c.talents.push(c.talents[0]),
    (m) => m.push(m[1])
  ]) {
    const [books, choices] = structuredClone([modules, catalogues]);
    mutate(books, choices);
    await check("supplement", guide, books, choices);
  }
  const step = extended.steps[1];
  const item = step.entryChoices.catalogue[0];
  const make = (items) => ({
    applied: { stow: [{ key: "talents", items }] },
    selectedEntries: items.map((i) => i.title),
    markedEntries: []
  });
  const first = await check("replace", { talents: [item] }, step, null, make([item]));
  for (const legacy of [false, true]) {
    for (const version of ["Grade One · Active\r\nSharp\nNote", "Grade One\nAltered", "Free text", "", item.text]) {
      const previous = legacy ? make([item]) : first.next;
      const edited = { ...previous.applied.stow[0].items[0], text: version };
      for (const talents of [[edited], [edited, edited], [{ ...edited, title: "Custom" }], [item, edited], []]) {
        for (const next of [make([item]), make([]), { ...make([item]), skipped: true }]) {
          const result = await check("replace", { talents }, step, previous, next, 1);
          if (next.skipped)
            await check("replace", result.sheet, step, result.next, { ...result.next, skipped: false }, 1);
        }
      }
    }
  }
  for (const v of [
    "*Title*: Text",
    "***Example:*** Long\nmessage",
    "__Name__: test",
    "Title: with: colon",
    "word",
    "a".repeat(61),
    "😀".repeat(30),
    "A\nline: word",
    "**Title**:Body",
    "_Very clear_",
    "**Example**",
    "",
    "a:"
  ]) {
    await check("entry", v);
  }
  const variants = [
    { kind: "swap", count: 1 },
    { kind: "swap", count: 2 },
    { kind: "swap", count: 3 },
    { kind: "substitute", value: 7, count: 2 }
  ];
  let seed = 99;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (const rearrange of variants) {
    for (let n = 0; n < 160; n++) {
      const count = 2 + Math.floor(random() * 7);
      const rolled = Array.from({ length: count }, () => Math.floor(random() * 5));
      const to = rolled.slice();
      for (let i = 0; i < n % 7; i++) {
        const a = Math.floor(random() * count),
          b = Math.floor(random() * count);
        if (rearrange.kind === "substitute") to[a] = 7;
        else [to[a], to[b]] = [to[b], to[a]];
      }
      await check("refuse", { rearrange }, "rolled", rolled, to);
      await check("refuse", { array: { values: rolled } }, "array", rolled, to);
    }
  }
  const assignment = { scores: [{ currentKey: "a", maximumKey: "aa" }, { currentKey: "b" }] };
  await check("scores", assignment, [12, 7]);
  for (const val of [null, true, "", 0, 3, 7, "12", 1.5, "not number"]) {
    const sheet = { x: val, y: 7, equipment: ["Armor 1", "2 armor", "+1 armor"], choice: "a" };
    for (const op of ["constant", "sum", "copy", "lookup", "difference", "equipment-armor"]) {
      for (const pick of ["highest", "lowest", "sum", undefined]) {
        const def = {
          op,
          from: op === "equipment-armor" ? ["equipment"] : ["x", "y"],
          value: 5,
          ladder: [
            { atLeast: 2, value: 9 },
            { atLeast: 8, value: 11 }
          ]
        };
        if (pick) def.pick = pick;
        await check("derive", sheet, def);
        await check("derive", sheet, { ...def, maximum: 12, offsetByChoice: { field: "choice", values: { a: 4 } } });
      }
    }
  }
  const target = {
    gear: ["A", "B", "A", { title: "C", text: "y" }],
    notes: "red\ngreen\nred",
    money: 6,
    $name: "Player"
  };
  const part = (label, n) => ({
    add: { money: n },
    join: [
      { field: "notes", separator: "\n", lines: [label] },
      { field: "$name", separator: " ", lines: ["First", label] }
    ],
    stow: [{ key: "gear", items: [label === "red" ? "A" : "B", { title: "C", text: "y" }] }],
    set: { other: label }
  });
  for (let i = 0; i < 10; i++) {
    await check("apply", target, part("pink", 3), part("red", i));
    await check("revert", target, part("red", i));
  }
  const groups = { a: { fields: ["x"], specialties: { pilot: ["extra"] } }, b: { fields: ["y"] } };
  const derive = {
    id: "derive",
    kind: "derive",
    reviewChanges: true,
    selection: { groupField: "group", countField: "cap", groups, counts: { two: 2 }, multiplier: 3, groupMinimum: 1 },
    derive: ["pilot", "x", "extra", "y"].map((key) => ({ key, op: "copy", from: ["base"] }))
  };
  const d = {
    steps: [
      { id: "save", kind: "save", then: [{ id: "branch", kind: "text" }] },
      derive,
      { id: "auto", kind: "set", automatic: true },
      { id: "gear", kind: "grant", loadouts: { field: "group", groups: { a: { sets: [{ name: "tools" }] } } } }
    ]
  };
  for (const group of ["a", "b", "missing"]) {
    for (const ratings of [
      [],
      ["z"],
      ["x", "x"],
      ["x", "pilot"],
      ["pilot", "extra"],
      ["y", "extra"],
      ["x", "y"],
      ["pilot", "unknown"]
    ]) {
      const s = { group, cap: "two", base: 4, gear: ["rope"] };
      const draft = {
        system: "custom",
        stepId: "save",
        steps: {
          save: { save: { matched: ratings.length === 2 } },
          derive: { selectedRatings: ratings, applied: { set: { x: 4, y: 6 } } },
          gear: { applied: { stow: [{ key: "gear", items: ["rope"] }] }, chosen: "tools" },
          old: {}
        }
      };
      await check("selection", derive, s, ratings);
      await check("read", d, "custom", JSON.stringify(draft));
      await check("available", d, draft);
      await check("review", d, draft, s);
      await check("issues", d, draft, s);
    }
  }
  // Install just the public reference files in the throwaway rules registry.
  const root = "fixtures/toybox";
  const directory = path.join(scratch, "systems", "toybox");
  await mkdir(directory, { recursive: true });
  for (const key of ["rules", "tables", "items.json"])
    await cp(path.join(root, key), path.join(directory, key), { recursive: true });
  const system = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
  registerSystem(system);
  const tables = JSON.parse(await readFile(path.join(root, "tables", "toybox.json"), "utf8")).tables;
  const markdown = systemMarkdown("toybox", undefined, undefined, "player");
  const source = { system, tables, markdown, vices: characterVicesFor("toybox"), stock: characterItemsFor("toybox") };
  const crew = { ...source, system: { ...system, id: "boy-problems" } };
  const kit = { id: "kit", kind: "grant", label: "Gear", reviewFrom: ["role"], listKey: "gear" };
  for (const [role, item, choices] of [
    ["The Grifter", "pocketknife", ["Pocketknife", "Laser pocketknife", "wrong", undefined]],
    ["The Leader", "something-cool", [" Scarf ", "a\nb", "  ", "Lamp", undefined]]
  ]) {
    const offer = { text: "Accessory", itemId: "boy-problems/" + item, listKey: "gear" };
    for (const choice of choices) {
      const context = { sheet: { role }, records: { role: { candidates: [offer] } }, totals: {}, choice };
      await check("perform", kit, context, crew, 0.1);
    }
  }
  const draft = { system: "boy-problems", stepId: "kit", steps: { kit: { gearSlots: [1, 3] } } };
  for (const existingCharacter of [false, true]) {
    await check("read", { steps: [kit] }, "boy-problems", JSON.stringify({ ...draft, existingCharacter }));
  }
  const itemGrant = (items, gearSlots) => ({
    applied: { stow: [{ key: "gear", items }] },
    gearSlots,
    chosen: "Laser pocketknife",
    candidates: [{ itemId: "boy-problems/pocketknife" }]
  });
  // Compare the full resulting sheet, including weapons, remaining uses,
  // player replacements, duplicate labels and delayed grants in full packs.
  const knife = "Laser pocketknife";
  for (const gear of [
    [],
    ["Light"],
    ["Light", null, "Key"],
    ["Light", knife, knife],
    ["Light", "Spare", knife],
    ["Other", "Light", "Light", knife]
  ]) {
    for (const capacity of [1, 3, 4, 6]) {
      for (const before of [
        itemGrant([]),
        itemGrant(["Light"]),
        itemGrant(["Light", knife]),
        itemGrant(["Light", knife], [0, 1])
      ]) {
        for (const after of [itemGrant(["Light", knife]), itemGrant(["Light", "Pencil"]), { skipped: true }]) {
          await check(
            "crewKit",
            {
              gear,
              role: "The Grifter",
              gearWeapons: [null, { weapon: true, notes: "Marked", damage: "1d6" }, false],
              crewGearUses0: { limit: 1 },
              crewGearUses1: { limit: 2 },
              crewGearUses2: { limit: 3 }
            },
            before,
            after,
            capacity
          );
        }
      }
    }
  }
  const sourceSteps = system.characterCreation.steps;
  const abilities = sourceSteps.find((s) => s.id === "abilities");
  const packet = sourceSteps.find((s) => s.id === "trade");
  await check("options", markdown, tables, packet);
  const steps = [...sourceSteps.flatMap((s) => [s, ...(s.then ?? [])]), { ...abilities, sequential: true }];
  for (const unit of [0, 0.1, 0.26, 0.36, 0.53, 0.66, 0.81, 0.97, 0.9999]) {
    for (const step of steps) {
      for (const sheet of [{}, { nerveCurrent: 7, hpMax: 4, armor: 9, muscleMax: 8 }]) {
        const context = { sheet, totals: sheet.hpMax ? { "hit-protection": sheet.hpMax } : {}, records: {} };
        const outcome = await check("perform", step, context, source, unit);
        if (step.sequential && outcome) {
          for (const score of step.scores) {
            context.records[step.id] = await check(
              "perform",
              step,
              { ...context, choice: score.currentKey, records: { [step.id]: context.records[step.id] ?? outcome } },
              source,
              unit
            );
          }
        }
        if (["packet", "roll-table"].includes(step.kind))
          await check("perform", step, { ...context, choice: "missing" }, source, unit);
      }
    }
  }
  for (const root of ["fixtures/toybox", "fixtures/plainbox", ...inputs]) {
    const system = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
    const d = system.characterCreation;
    if (!d) continue;
    for (const raw of [
      "{}",
      "invalid",
      JSON.stringify({ system: system.id, stepId: d.steps[0].id, steps: { gone: {} } }),
      JSON.stringify({
        system: system.id,
        steps: Object.fromEntries(d.steps.map((s) => [s.id, { runs: 1, applied: {} }]))
      })
    ]) {
      const draft = await check("read", d, system.id, raw);
      await check("available", d, draft);
      await check("issues", d, draft, {});
      if (draft) await check("review", d, draft, {});
    }
  }
} finally {
  db.close();
  child.stdin.end();
  await rm(scratch, { force: true, recursive: true });
}
const [code] = await closed;
if (code || failures) throw new Error(failures + " creation comparisons failed");
console.log("Matched " + checks + " draft, score and rating cases.");
