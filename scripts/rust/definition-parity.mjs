// Validate whole documents, including malformed copies of inert installed
// content. Print only counts and case numbers, even on a private fixture.
import { observeWire } from "./wire-parity.mjs";
import { gameSystemSchema } from "../../server/src/system-schema.ts";
import { listingSchema, manifestSchema } from "../../server/src/theme-manifest.ts";
import { storedSetSchema } from "../../server/src/table-schema.ts";
import { diceGeometry } from "../../shared/src/dice-3d.ts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { readFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const [file, ...roots] = process.argv.slice(2);
const probe = process.env.DEVILS_TEST_WIRE_BIN;
const bin = spawn(path.resolve(file), ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const close = once(bin, "close");
const lines = createInterface({ input: bin.stdout })[Symbol.asyncIterator]();
let count = 0,
  valid = 0,
  negative = 0;
async function compare(type, raw, want) {
  const schema = { system: gameSystemSchema, theme: manifestSchema, listing: listingSchema, tableSet: storedSetSchema }[
    type
  ];
  const parsed = schema.safeParse(raw);
  const label = type + " case " + ++count;
  if (want !== undefined) assert.equal(parsed.success, want, "Check test setup for " + label);
  bin.stdin.write(JSON.stringify(["input." + type, [raw]]) + "\n");
  const line = await lines.next();
  assert(!line.done, "Native process exited at " + label);
  const reply = JSON.parse(line.value);
  assert.equal(Object.hasOwn(reply, "value"), parsed.success, "Different acceptance in " + label);
  if (parsed.success) {
    assert(JSON.stringify(parsed.data) === JSON.stringify(reply.value), "Different normalization in " + label);
    valid++;
  } else {
    negative++;
    const location = parsed.error.issues[0].path.join(".");
    assert(!location || reply.error.startsWith(location + ":"), "Different first error path in " + label);
  }
}
async function vary(schema, seed, mutations) {
  for (const change of mutations) {
    const copy = structuredClone(seed);
    change(copy);
    await compare(schema, copy, false);
  }
}
async function generic(schema, seed) {
  await compare(schema, seed, true);
  for (const field of Object.keys(seed)) {
    const copy = { ...seed, [field]: null };
    await compare(schema, copy);
    delete copy[field];
    await compare(schema, copy);
  }
  for (const raw of [null, [], true, "", {}, { ...seed, unrecognized: 0 }]) await compare(schema, raw);
}
const first = (v) => Object.values(v)[0];
async function checkDcc(seed) {
  const mutations = [
    (d) => {
      d.xp[1] = d.xp[0];
    },
    (d) => {
      d.creation.abilityOrder[1] = d.creation.abilityOrder[0];
    },
    (d) => {
      d.creation.changeCoins = ["missing"];
    },
    (d) => {
      delete d.creation.fumbleDice["0"];
    },
    (d) => {
      d.creation.alignmentDescriptions = {};
    },
    (d) => {
      d.creation.ancestries = {};
    },
    (d) => {
      d.creation.languageTables = {};
    },
    (d) => {
      d.creation.tongues = {};
    },
    (d) => {
      first(d.classes).rows.pop();
    },
    (d) => {
      first(d.classes).promotion.ancestry = "none";
    },
    (d) => {
      first(d.classes).titles = {};
    },
    (d) => {
      first(d.classes).rows[0].spellCapacity = 1;
      delete first(d.classes).rows[0].maxSpellLevel;
    },
    (d) => {
      first(first(d.skills)).pop();
    },
    (d) => {
      d.languages = { test: { x: 10 } };
    }
  ];
  const { play, combat } = seed.dccAdvancement;
  if (combat)
    mutations.push(
      (d) => {
        d.combat.dice[1] = d.combat.dice[0];
      },
      (d) => {
        d.combat.dice[0] = 2;
      },
      (d) => {
        d.combat.baseDie = 1;
      },
      (d) => {
        d.combat.fumbleTable = "missing";
      },
      (d) => {
        d.creation.baseCombat.criticalTable = "missing";
      },
      (d) => {
        first(d.combat.tables)[0].min = 1;
      },
      (d) => {
        d.combat.mightyDeeds = [{ name: "Invalid", effects: ["x"], contextStart: [1] }];
      }
    );
  if (combat?.maneuver?.dialog) {
    mutations.push(
      (d) => {
        d.combat.maneuver.dialog.choices.push(d.combat.maneuver.dialog.choices[0]);
      },
      (d) => {
        d.combat.maneuver.dialog.choices.find((c) => !c.value).previews = ["No effect"];
      },
      (d) => {
        d.combat.maneuver.dialog.choices[0].icon = [{ d: "<script/>" }];
      },
      (d) => {
        d.combat.maneuver.dialog.colors.paper = "url(untrusted)";
      }
    );
  }
  if (combat?.twoWeaponFighting)
    mutations.push((d) => {
      d.combat.twoWeaponFighting.bands[0].minAgility = 2;
    });
  if (play)
    mutations.push(
      (d) => {
        d.play.checks.base = 2;
      },
      (d) => {
        d.play.checks.skillClasses = ["missing"];
      },
      (d) => {
        d.play.spells.borrowedFumble = ["x"];
      },
      (d) => {
        d.play.spells.actions = { 1: [{ label: "x", steps: [{ op: "roll" }] }] };
      },
      (d) => {
        d.play.spells.actions = { 1: [{ label: "x", steps: [{ op: "text", when: ["x", "between", 1] }] }] };
      }
    );
  await vary(
    "system",
    seed,
    mutations.map((fn) => (doc) => fn(doc.dccAdvancement))
  );
}
async function fixtures(d) {
  const configurable = structuredClone(d);
  configurable.dice.skillCheck = {
    dice: "1d100",
    success: "equal-or-over",
    label: "Percent",
    defaultDifficulty: 50,
    results: [
      { id: "low", label: "Low", source: "total", max: 49 },
      { id: "high", label: "High", source: "total", min: 50 }
    ]
  };
  configurable.dice.sheetRolls = [{ id: "test", expression: "1d20+1", label: "Test" }];
  configurable.dice.results = [
    { id: "hit", source: "natural", sides: 20, equals: 20, modes: ["free"], label: "Hit", style: "success" }
  ];
  await compare("system", configurable, true);
  await vary("system", configurable, [
    (o) => (o.dice.skillCheck.results[1].min = 51),
    (o) => (o.dice.results[0].equalsField = "job"),
    (o) => (o.dice.results[0].max = 18),
    (o) => o.dice.sheetRolls.push(o.dice.sheetRolls[0]),
    (o) => (o.dice.skillCheck.modifierLimits = { min: 2, max: 1 })
  ]);
  const tiered = structuredClone(d);
  tiered.defaultTheme = "jacaranda";
  tiered.dice.skillCheck = {
    dice: "2d6",
    success: "equal-or-over",
    defaultDifficulty: 7,
    label: " Test ",
    tiers: {
      miss: "Miss",
      weakHit: "Partial",
      strongHit: "Strong",
      strongHitAt: 10,
      modifierLimits: { min: -2, max: 3 }
    }
  };
  await compare("system", tiered, true);
  await vary("system", tiered, [
    (o) => {
      o.dice.skillCheck.defaultDifficulty = 10;
    },
    (o) => {
      o.dice.skillCheck.tiers.modifierLimits.min = 4;
    },
    (o) => {
      o.dice.skillCheck.tiers.weakHit = " ";
    },
    (o) => {
      o.dice.skillCheck.label = "x".repeat(41);
    }
  ]);
  await vary("system", d, [
    (o) => {
      o.id = "x";
    },
    (o) => {
      o.defaultTheme = "missing";
    },
    (o) => {
      o.sourceDocuments = [];
    },
    (o) => {
      o.optionalRules.push(o.optionalRules[0]);
    },
    (o) => {
      Object.assign(o.optionalRules[0], { required: true, default: false });
    },
    (o) => {
      o.characterCreation.steps.push(o.characterCreation.steps[0]);
    },
    (o) => {
      o.dice3d.dice.push(o.dice3d.dice[0]);
    },
    (o) => {
      o.dice3d.dice[0].values.pop();
    },
    (o) => {
      o.dice3d.presentation = { shapes: [6, 6] };
    }
  ]);
  for (const extra of [
    { choose: true, table: "abc" },
    { table: "x", firstOf: ["y"] },
    { fromPacket: "abc" },
    { table: "x", column: "x", columnFirstOf: ["y"] },
    {}
  ]) {
    const input = structuredClone(d);
    input.characterCreation.steps.find((step) => step.kind === "roll-table").tables = [extra];
    await compare("system", input, false);
  }
  const cube = diceGeometry(6);
  const custom = {
    id: "solid",
    name: " Prism ",
    values: [-1, 0, 1, 2, 3, 4],
    geometry: { faces: cube.faces, vertices: cube.vertices },
    resultFaces: [0, 1, 2, 3, 4, 5]
  };
  const full = { ...d, dice3d: { version: 1, dice: [custom] } };
  await compare("system", full, true);
  await vary(
    "system",
    full,
    [
      (x) => {
        x.shape = 6;
      },
      (x) => {
        delete x.geometry;
      },
      (x) => {
        x.resultFaces[0] = 1;
      },
      (x) => {
        x.resultFaces[0] = 6;
      },
      (x) => {
        x.resultFaces.pop();
      },
      (x) => {
        x.geometry.faces.pop();
      },
      (x) => {
        x.geometry.faces[0].reverse();
      },
      (x) => {
        x.geometry.faces.push(x.geometry.faces[0]);
      },
      (x) => {
        x.geometry.vertices[0][0] += 0.1;
      },
      (x) => {
        x.geometry.vertices[0] = x.geometry.vertices[1];
      },
      (x) => {
        x.geometry.vertices[0][1] = 11;
      },
      (x) => {
        x.geometry.faces[0][0] = 60;
      },
      (x) => {
        x.geometry.faces[0][0] = x.geometry.faces[0][1];
      }
    ].map((fn) => (doc) => fn(doc.dice3d.dice[0]))
  );
}
try {
  const meta = { id: "installed-papyrus", version: "1.0", name: " Papyrus " };
  const listing = { ...meta, url: "https://example.invalid/demo", sha256: "f".repeat(64) };
  await generic("listing", listing);
  for (const url of ["http://example.invalid", "///", "https://", "https://example.invalid/é", "https://[::1]:99999"])
    await compare("listing", { ...listing, url });
  const theme = {
    ...meta,
    format: 1,
    effects: { scanlines: 0.09, vignette: 0.25 },
    dice: { body: "#010203", ink: "#ffffee", accent: "#ffff00", finish: "matte" }
  };
  await generic("theme", theme);
  await vary("theme", theme, [
    (t) => {
      t.effects.scanlines = 0.1;
    },
    (t) => {
      t.effects.vignette = -1;
    },
    (t) => {
      t.dice.body = "black";
    },
    (t) => {
      t.assets = [{ path: "../invalid" }];
    }
  ]);
  const origin = {
    heading: null,
    headingPath: [],
    tagsLine: null,
    tableStart: 1,
    tableEnd: 5,
    dieColumn: "d6",
    dice: "1d6",
    soleTable: true
  };
  const row = { label: "1-6", min: 1, max: 6, cells: ["yes"] };
  const table = {
    id: "one",
    name: "Table",
    category: "",
    section: "",
    dice: "1D6",
    columns: ["Choice"],
    tags: [],
    rows: [row],
    origin
  };
  const set = { formatVersion: 1, setName: "Demo", sourceDocument: "ref.md", tables: [table] };
  await generic("tableSet", set);
  for (const key of ["classification", "requires", "origin", "section", "category", "tags", "dice", "rows"]) {
    for (const bad of [null, undefined, 3]) await compare("tableSet", { ...set, tables: [{ ...table, [key]: bad }] });
  }
  for (const key of Object.keys(origin)) {
    for (const v of [null, undefined])
      await compare("tableSet", { ...set, tables: [{ ...table, origin: { ...origin, [key]: v } }] });
  }
  for (const change of [
    { min: 7 },
    { max: 0 },
    { cells: [] },
    { min: undefined },
    { max: 1.1 },
    { nextTableId: null },
    { nextTableId: "link" }
  ])
    await compare("tableSet", { ...set, tables: [{ ...table, rows: [{ ...row, ...change }] }] });
  let index = 0;
  for (const root of ["fixtures/toybox", "fixtures/plainbox", ...roots]) {
    const doc = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
    await generic("system", doc);
    if (probe) {
      const wire = observeWire(probe);
      wire.document("GameSystem", gameSystemSchema.parse(doc));
      const raw = await readFile(path.join(root, "items.json"), "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (raw) wire.document("SystemItemCatalog", JSON.parse(raw));
      wire.finish();
    }
    for (const source of doc.sourceDocuments) {
      if (!source.tablesFile) continue;
      assert.equal(path.basename(source.tablesFile), source.tablesFile);
      const set = JSON.parse(await readFile(path.join(root, "tables", source.tablesFile), "utf8"));
      await compare("tableSet", set, true);
    }
    for (const defaultTheme of ["heroic", "digital"]) await compare("system", { ...doc, defaultTheme }, true);
    if (index++ === 0) await fixtures(doc);
    if (doc.sounds?.length)
      await vary("system", doc, [
        (s) => {
          s.sounds.push(s.sounds[0]);
        },
        (s) => {
          s.sounds[0].file = "../bad.wav";
        }
      ]);
    if (doc.dccAdvancement) await checkDcc(doc);
  }
  console.log(
    "Compared",
    count,
    "complete definition documents across",
    index,
    "systems, themes and table sets including",
    valid,
    "accepted and",
    negative,
    "rejected."
  );
} finally {
  bin.stdin.end();
  await close;
}
