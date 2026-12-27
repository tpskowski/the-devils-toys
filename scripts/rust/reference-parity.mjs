// Exercise installation checks past the structural schema. Only data files
// named by an installed definition are read. Diagnostics use case numbers so
// an optional private repository never appears in benchmark or CI output.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";

const [binary, ...extra] = process.argv.slice(2);
const data = await mkdtemp(path.join(os.tmpdir(), "devils-ref-"));
process.env.DEVILS_TOYS_DATA_DIR = data;
process.env.DEVILS_TOYS_SYSTEM_CATALOG_URL = "";
const { gameSystemSchema } = await import("../../server/src/system-schema.ts");
const { refuseUninstallableBundle, refuseUninstallableCreation } = await import("../../server/src/system-install.ts");
const { db } = await import("../../server/src/db.ts");
const child = spawn(path.resolve(binary), ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const close = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let count = 0,
  accepted = 0,
  rejected = 0;

async function compare(bundle, valid) {
  const label = "Reference check " + ++count;
  let failure;
  try {
    refuseUninstallableBundle(bundle);
    refuseUninstallableCreation(bundle);
  } catch (e) {
    failure = e.message;
  }
  if (valid !== undefined) assert.equal(failure === undefined, valid, "Check test setup for " + label);
  child.stdin.write(JSON.stringify(["input.references", [bundle]]) + "\n");
  const next = await lines.next();
  assert(!next.done, "Native process stopped at " + label);
  const reply = JSON.parse(next.value);
  if (failure === undefined) {
    assert.equal(reply.value, true, "Expected acceptance for " + label);
    accepted++;
  } else {
    assert(reply.error === failure, "Different rejection in " + label);
    rejected++;
  }
}

async function document(root) {
  const system = gameSystemSchema.parse(JSON.parse(await readFile(path.join(root, "system.json"), "utf8")));
  const data = { system, tables: {}, rules: {} };
  for (const source of system.sourceDocuments) {
    for (const [folder, file] of [
      ["rules", source.markdownFile],
      ["rules", source.correctionsFile],
      ["tables", source.tablesFile]
    ]) {
      if (!file || Object.hasOwn(data[folder], file)) continue;
      assert.equal(file, path.basename(file));
      data[folder][file] = await readFile(path.join(root, folder, file), "utf8");
    }
  }
  return data;
}

async function exercise(data) {
  await compare(data, true);
  const test = async (fn, want = false) => {
    const next = structuredClone(data);
    fn(next.system, next);
    await compare(next, want);
  };
  const d = data.system;
  await test((s) => (s.npcStatblock.hitPointsKey = "missing"));
  await test((s) => (s.contentModules[0].sourceDocumentId = "missing"));
  if (d.composition?.modules?.length) {
    await test((s) => s.composition.modules.push(s.composition.modules[0]));
    await test((s) => s.composition.modules[0].requires.push("unknown/module"));
    await test((s) => (s.sourceDocuments.find((b) => b.tablesFile).tablesRequires = ["unknown/module"]));
  }
  if (d.entryCatalogues?.[0]?.options.length) {
    await test((s) => s.entryCatalogues.push(s.entryCatalogues[0]));
    await test((s) => (s.entryCatalogues[0].options[0].providers = ["missing"]));
  }
  if (d.npcCatalog.entries?.length) {
    await test((s) => s.npcCatalog.entries.push(s.npcCatalog.entries[0]));
    await test((s) => (s.npcCatalog.entries[0].statblock.noSuchField = 3));
    await test((s) => (s.npcCatalog.entries[0].requires = ["missing"]));
  }
  if (d.dccAdvancement) {
    await test((s) => (s.dccAdvancement.creation.occupationTable = "missing"));
    for (const name of ["missing", "dccSecret", "constructor", "hasOwnProperty"])
      await test((s) => (s.dccAdvancement.skills.fake = { [name]: 2 }));
  }
  for (const [file, raw] of Object.entries(data.tables)) {
    const book = JSON.parse(raw);
    if (!book.tables[0]?.rows.length) continue;
    for (const mutate of [
      (b) => b.tables.push(b.tables[0]),
      (b) => (b.tables[0].requires = ["missing"]),
      (b) => (b.tables[0].rows[0].nextTableId = "missing"),
      (b) => {
        const t = b.tables[0];
        t.classification = "player";
        t.rows[0].nextTableId = "test/gm";
        b.tables.push({ ...t, id: "test/gm", classification: "gm" });
      }
    ]) {
      await test((_, bundle) => {
        const v = structuredClone(book);
        mutate(v);
        bundle.tables[file] = JSON.stringify(v);
      });
    }
    break;
  }
}

async function builder(data) {
  const run = async (valid, change) => {
    const next = structuredClone(data),
      s = next.system;
    const section = s.characterSheet.sections[0];
    const fields = s.characterSheet.sections.flatMap((s) => s.fields);
    const steps = Object.fromEntries(s.characterCreation.steps.map((s) => [s.id, s]));
    const book = JSON.parse(next.tables["toybox.json"]);
    change({ s, section, fields, steps, book, files: next });
    next.tables["toybox.json"] = JSON.stringify(book);
    await compare(next, valid);
  };
  for (const [valid, adjust] of [
    [true, () => {}],
    [false, (r) => (r.pools[0].maximum = "hpCurrent")],
    [false, (r) => (r.clear = ["coin"])],
    [false, (r) => (r.partial.reportField = "trade")],
    [false, (r) => (r.clear = ["deprived"])],
    [false, (r) => r.partial.options.push(r.partial.options[0])],
    [false, (r) => (r.partial.options[0].rolls[0].current = "coin")],
    [false, (r) => (r.partial.options[0].rolls[0].bonusDice = ["d6", "d6"])]
  ])
    await run(valid, ({ section }) => {
      section.recovery = {
        pools: [{ current: "hpCurrent", maximum: "hpMax" }],
        clear: ["criticalDamage"],
        partial: {
          reportField: "notes",
          options: [{ usedField: "deprived", rolls: [{ current: "hpCurrent", bonusDice: ["d4", "d6"] }] }]
        }
      };
      adjust(section.recovery);
    });
  for (const [valid, adjust] of [
    [true, () => {}],
    [false, (a) => a.ratings.push("coin")],
    [false, (a) => (a.rewardField = "trade")],
    [false, (a) => (a.markSuffix = "-missing")]
  ])
    await run(valid, ({ section }) => {
      section.fields.push({ key: "coinMark", kind: "checkbox" });
      section.advancement = { ratings: ["coin"], markSuffix: "Mark", rewardField: "armor", reportField: "notes" };
      adjust(section.advancement);
    });
  for (const [key, change, valid = false] of [
    ["trade", { options: [{ value: "A" }, { value: "B" }], defaultValue: "B" }, true],
    ["trade", { options: [{ value: "A" }, { value: "A" }] }],
    ["trade", { options: [{ value: "A" }], defaultValue: "B" }],
    ["armor", { spendOptions: [{ label: "A" }, { label: "A" }] }],
    ["knacks", { entryMarking: { field: "armor" } }, true],
    ["knacks", { entryMarking: { field: "trade" } }],
    ["trade", { meter: { max: 5 } }],
    ["hpCurrent", { meter: { max: 5, markers: [{ at: 6 }] } }],
    ["hpCurrent", { roll: { unfavorableWhen: "unknown" } }],
    ["hpCurrent", { defaultValue: false }],
    ["trade", { defaultValue: 7 }],
    ["criticalDamage", { defaultValue: "yes" }],
    ["vices", { defaultValue: "thing" }],
    ["knacks", { defaultValue: "one" }]
  ])
    await run(valid, ({ fields }) =>
      Object.assign(
        fields.find((f) => f.key === key),
        change
      )
    );
  for (const [valid, adjust] of [
    [true, () => {}],
    [false, (g) => (g.sets[1].name = "A")],
    [false, (g) => g.sets.push({ ...g.sets[1], name: "C" }, { ...g.sets[1], name: "D" })],
    [false, (g) => (g.sets[0].lists.inventory[0] = ["one", "two", "three", "four"])],
    [true, (g) => (g.roll[0].field = "trade")],
    [false, (g) => (g.roll[0].field = "criticalDamage")],
    [false, (g) => (g.roll[0].dice = "d77")]
  ])
    await run(valid, ({ steps }) => {
      const sample = { lists: { inventory: [["one", "two"]] } };
      const group = {
        roll: [{ field: "coin", dice: "1d6" }],
        sets: [
          { ...structuredClone(sample), name: "A" },
          { ...sample, name: "B" }
        ]
      };
      steps.kit.loadouts = { dice: "d6", field: "trade", groups: { sample: group } };
      adjust(group);
    });
  for (const [position, column, valid] of [
    [1, "Keepsake", true],
    [2, "Keepsake", false],
    [1, "unknown", false]
  ])
    await run(valid, ({ steps }) => {
      steps.name.tables = [{ fromPacket: "trade", position, column }];
    });
  for (const [valid, adjust] of [
    [true, () => {}],
    [false, (t) => t.rows.pop()],
    [false, (t) => (t.rows[0].cells[0] = "unknown")],
    [false, (t) => (t.rows[0].max = 2)],
    [false, (t) => (t.classification = "gm")],
    [false, (t) => (t.dice = "2d4")]
  ])
    await run(valid, ({ steps, book }) => {
      const draw = {
        id: "draw",
        name: "Draw",
        section: "",
        category: "",
        classification: "player",
        dice: "d4",
        columns: ["Trade"],
        tags: [],
        rows: ["Cooper", "Drayman", "Fletcher", "Glazier"].map((v, i) => ({
          min: i + 1,
          max: i + 1,
          label: String(i + 1),
          cells: [v]
        }))
      };
      book.tables.push(draw);
      steps.trade.drawTables = ["Draw"];
      adjust(draw);
    });
  for (const mutate of [
    ({ steps }) => (steps.trade.additionalSections = ["unknown"]),
    ({ steps }) => (steps.kit.entryChoices = { ratingStep: "currents", byRating: {} }),
    ({ steps }) => (steps.kit.requiredEntriesFrom = { future: true }),
    ({ steps }) => (steps.abilities.sequential = true),
    ({ steps }) => (steps.currents.selection = { groups: { x: { fields: ["coin"] } } }),
    ({ steps }) => (steps.vice.then[0].automatic = true),
    ({ s }) => (s.initiative = { model: "cards", cards: { slotsFrom: "missing" } }),
    ({ s }) => (s.dice.save.push = { module: "unknown", conditions: [], excludedUses: {} })
  ])
    await run(false, mutate);
  await run(false, ({ files }) => {
    for (const k in files.rules) files.rules[k] = files.rules[k].replaceAll("\n", "\r\n");
  });
}
try {
  const toybox = await document("fixtures/toybox");
  await exercise(toybox);
  await builder(toybox);
  for (const root of ["fixtures/plainbox", ...extra]) await exercise(await document(root));
  console.log("Compared", count, "complete installations including", accepted, "accepted and", rejected, "rejected.");
} finally {
  child.stdin.end();
  await close;
  db.close();
  await rm(data, { recursive: true, force: true });
}
