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
  const op = name === "concurrent" ? "sheet.concurrent" : "dcc." + name;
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
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
const scratch = await mkdtemp(path.join(os.tmpdir(), "devils-inventory-parity-"));
process.env.DEVILS_TOYS_DATA_DIR = scratch;
const { characterSheet } = await import("../../server/src/character-links.ts");
const { registerSystem } = await import("../../server/src/systems.ts");
const { db } = await import("../../server/src/db.ts");
const { occupationWeaponLabel } = await import("../../server/src/dcc-occupation-weapon.ts");
import { readdir } from "node:fs/promises";
import { rollFunnelCharacter } from "../../server/src/dcc-funnel.ts";
import { ManualDccChoices } from "../../server/src/dcc-manual-choices.ts";
const reference = {
  treasure: (value, ruleset) => {
    const { copper, other } = rules.dccWallet(value, ruleset);
    return [rules.dccCopper(value, ruleset) ?? null, copper ?? null, other];
  },
  funnel: (d, ts, alignment, values, answers) => {
    const manual = answers ? new ManualDccChoices(answers) : undefined;
    let i = 0;
    const sheet = rollFunnelCharacter(d, ts, alignment ?? undefined, () => values[i++], manual);
    return { sheet, fields: manual ? [...manual.fields.values()] : [] };
  },
  twoHanded: rules.onlyTwoHandedWeapons,
  check: (sheet, d, options, face) => {
    const c = rules.prepareDccCheck(sheet, d.modifiers, options, d.creation?.thiefChecks, rules.checkProfile(d, sheet));
    if (!c) return null;
    return { ...c, bonus: c.total(0), result: c.result(face) };
  },
  validInventory: rules.validInventory,
  readGear: rules.readGear,
  gearPatch: rules.gearPatch,
  initialize: (s, d) => {
    const sheet = structuredClone(s);
    return { error: rules.initializeDccInventory(sheet, d) ?? null, sheet };
  },
  legacy: (s) => characterSheet({ id: -1, system: active, sheet_json: JSON.stringify(s) }),
  weapon: (s, damage) => [rules.dccTrainingWeaponName(s), rules.weaponType(s), occupationWeaponLabel(s, damage)],
  concurrent: (...args) => rules.concurrentCharacterFields(...args).map(({ key, label }) => [key, label])
};
let active,
  round = 0;
const initial = {
  modifiers: [-3, -2, -2, -1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3],
  occupations: ["barber", "baker"],
  creation: {
    ancestries: { human: { prefixes: [], speed: 30 }, small: { prefixes: ["small"], speed: 20 } },
    augurNames: { armorClass: ["armor"], speed: ["quick"] },
    baseArmorClass: 10,
    speedLuckMultiplier: 5
  },
  inventory: {
    armor: {
      plate: { ac: 6, speed: -10, penalty: -4, fumble: "1d12", shield: false },
      shield: { ac: 1, speed: 0, penalty: -1, fumble: "1d8", shield: true }
    },
    unarmoredFumble: "1d4"
  },
  combat: {
    missileWeapons: ["bow"],
    twoHandedWeapons: ["bow"],
    closeStrengthWeapons: [],
    backstabWeapons: { dagger: "1d10" }
  },
  play: { occupationDamage: { dagger: "1d4/1d10", sword: "1d8" } }
};
const equipment = [
  { id: "dagger", name: "Dagger", weapon: true, damage: "1d4/1d10" },
  { id: "bow", name: "Bow", weapon: true, damage: "1d8" },
  { id: "plate", name: "Plate", category: "Armor" },
  { id: "shield", name: "Shield", category: "Armor" },
  { id: "a", name: "Rope" },
  { id: "b", name: "Torch" },
  { id: "c", name: "Food, dry" }
];
async function exercise(d, stock) {
  active = "gear-" + ++round;
  const directory = path.join(scratch, "systems", active);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "items.json"), JSON.stringify({ lists: { equipment: stock } }));
  registerSystem({ id: active, dccAdvancement: d });
  const base = {
    occupation: "barber",
    agility: 14,
    startingLuck: 17,
    armorClass: 11,
    speed: "30 ft",
    trainedWeapon: "Razor (as dagger, 1d4)",
    weapons: "Razor (as dagger, 1d4) × 2\nRazor (as dagger, 1d8)",
    equipment: "Rope × 2",
    tradeGood: "Rope"
  };
  for (const label of [
    "knife",
    "Sword",
    "Razor (as dagger, 1d4)",
    "Bow (as longbow, 1d6) × 2",
    "Bow (1d8)",
    "Razor (as dagger, 1d4/1d10)",
    "A (6)",
    "Unarmed (2d4+1)",
    "Sling (1d4-1)"
  ])
    await check("weapon", label, d.play?.occupationDamage ?? {});
  const armor = {
    ...rules.newGear("armor", "a", "Plate"),
    ac: 6,
    speed: -10,
    penalty: -4,
    fumble: "1d8",
    equipped: true
  };
  const shield = { ...armor, id: "b", name: "Shield", ac: 1, shield: true, speed: 0 };
  const weapon = rules.newGear("weapon", "c", "Dagger");
  const legacy = rules.newGear("legacy", "a", "armor");
  const cases = [
    {},
    base,
    { ...base, tradeGood: "2gp + 3sp" },
    { ...base, tradeGood: "Torch" },
    { ...base, armor: "Plate armor\nShield\nPlate (+6 AC)" },
    { weapons: "Claw • deed die +4 attack • 1d4 + deed die damage", meleeAttack: 2 },
    { equipment: "Rope, Torch\nFood, dry\nnote, something" },
    {
      occupation: "small baker",
      armor: "Plate",
      speed: "90 ft",
      armorClass: "23",
      luckyRoll: "quick: yes",
      birthAugurModifier: 2
    },
    { weapons: ["opaque"], armor: "Mystery", dccInventory: { invalid: true } },
    { weapons: "Bow, Dagger", dccInventory: null }
  ];
  for (const item of stock.slice(0, 25))
    cases.push({ weapons: item.name, armor: item.name, equipment: item.label ?? item.name });
  for (const s of cases) {
    await check("readGear", s, stock, d);
    await check("legacy", s, d, stock);
  }
  const variants = [
    [],
    [armor, shield, weapon],
    [{ ...legacy, name: "unknown", notes: "text" }],
    [weapon, weapon],
    [shield, { ...shield, id: "d" }],
    [legacy],
    [armor],
    [{ ...armor, totalsIncluded: true }],
    [{ ...armor, speed: -101 }],
    [{ ...weapon, damage: "21d6" }],
    [{ ...weapon, damage: "1d7+3", backstab: "2" }],
    [{ ...weapon, quantity: 0 }],
    [{ ...weapon, name: "line\nbreak" }],
    null,
    {}
  ];
  for (const rows of variants) {
    await check("validInventory", rows);
    await check("twoHanded", { ...base, dccInventory: rows }, d, stock);
    for (const old of [
      base,
      { ...base, armorClass: 26, speed: "41 ft", dccArmorPenalty: -4, fumbleDie: "1d8" },
      { luckyRoll: "armor: test", agility: 12, startingLuck: 16, occupation: "small baker" }
    ]) {
      const s = { ...old, dccInventory: rows };
      await check("initialize", s, d);
      await check("legacy", s, d, stock);
      if (rules.validInventory(rows))
        for (const before of [[], [legacy], [armor, shield]]) await check("gearPatch", old, before, rows, d);
    }
  }
}
const table = (id, rows) => ({
  id,
  name: id,
  dice: "1d" + rows.length,
  columns: ["label"],
  rows: rows.map((cells, i) => ({ min: i + 1, max: i + 1, label: String(i + 1), cells }))
});
const sampleTables = [
  table("work", [
    ["Baker", "Dagger", "2 sp"],
    ["Small guide", "Bow", "Cart"],
    ["Barber", "Razor (as dagger)", "Chicken"],
    ["Farmer", "Pitchfork", "Plate"]
  ]),
  table("gear", [["Rope"], ["Torch"]]),
  table("sign", [["Armor"], ["Quick"]]),
  table("tongue", [["Birds"], ["Trees"], ["Alignment tongue"]])
];
const background = structuredClone(initial);
Object.assign(background.creation, {
  abilityOrder: ["strength", "agility", "stamina", "personality", "intelligence", "luck"],
  abilityDice: [3, 6],
  augurTable: "sign",
  equipmentTable: "gear",
  occupationTable: "work",
  languageTables: { human: "tongue", small: "tongue" },
  alignmentDescriptions: { law: "Law", free: "Free" },
  tongues: { law: "Speech", free: "Whistle" },
  commonLanguage: "Common",
  augurs: {
    hp: [1],
    reflexSave: [],
    willSave: [],
    fortitudeSave: [],
    armorClass: [1],
    initiative: [],
    speed: [2],
    languages: [1],
    meleeAttack: [],
    missileAttack: [],
    meleeDamage: [],
    missileDamage: []
  },
  statAbilities: { hp: "stamina", armorClass: "agility", meleeAttack: "strength" },
  literacyMinimum: 7,
  languageMinimum: 4,
  minimumHpGain: 1,
  hpDie: 4,
  armor: { Plate: 4 },
  crops: ["Bean", "Rye"],
  cropOccupation: "Farmer",
  livestock: ["Chicken"],
  animals: ["Goat"],
  cart: "Cart",
  loads: ["Barrels", "Boxes"],
  ammunition: [{ contains: "bow", sides: 6, label: "arrows" }],
  copperDice: [3, 6],
  changeCoins: ["gp", "sp", "cp"],
  coinValues: { gp: 100, sp: 10, cp: 1 },
  fumbleDice: { 0: "1d4", 4: "1d10" },
  baseCombat: { actionDice: "1d20" }
});
background.creation.ancestries.human.language = "";
background.creation.ancestries.small.language = "Hills";
async function funnel(d, tables) {
  const c = d.creation;
  const ids = new Set([c.occupationTable, c.equipmentTable, c.augurTable, ...Object.values(c.languageTables)]);
  const ts = tables.filter((v) => ids.has(v.id));
  const alignments = Object.keys(c.alignmentDescriptions);
  let seed = 63425423;
  for (let n = 0; n < 128; n++) {
    const alignment = n % 3 ? alignments[n % alignments.length] : undefined;
    const draws = [];
    const die = (max) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const value = n === 0 ? 1 : n === 1 ? max : 1 + Math.floor((max * seed) / 4294967296);
      draws.push(value);
      return value;
    };
    rollFunnelCharacter(d, ts, alignment, die);
    await check("funnel", d, ts, alignment ?? null, draws);
  }
  const options = await check("funnel", d, ts, alignments[0], [], {});
  for (let i = 0; i < 20; i++) {
    const answers = Object.fromEntries(
      options.fields.map((f) => [f.key, f.options ? f.options[i % f.options.length] : i % 2 ? f.min : f.max])
    );
    await check("funnel", d, ts, alignments[0], [], answers);
  }
}
try {
  for (const s of [
    "",
    "2 gp",
    "1,000 CP + 3sp",
    "gems, ring, 4 GP + pins",
    "1,2 gp",
    "3 sp, 2 gp",
    "9007199254740991gp",
    "note+1 cp, text, 100xyz"
  ])
    await check("treasure", s, background.creation);
  await funnel(background, sampleTables);
  await exercise(initial, equipment);
  const d = {
    ...initial,
    classes: { Rogue: { rows: [{ luckDie: "d3" }] }, Brawler: { promotion: { initiativePerLevel: true } } },
    creation: {
      ...initial.creation,
      thiefChecks: Object.fromEntries(
        rules.thiefSkills.map((key, i) => [
          key,
          { armor: i % 2 === 0, naturalOne: "Alarm", failure: "Broken", ...(i % 3 === 1 ? { fixedDc: 14 } : {}) }
        ])
      )
    }
  };
  for (const cls of ["Rogue", "Brawler", "Warrior"]) {
    const sheet = {
      class: cls,
      level: 2,
      actionDice: "1d20+1d16",
      dccArmorPenalty: -2,
      ...Object.fromEntries(rules.dccChecks.map((k) => [k, 10]))
    };
    for (const key of rules.dccChecks) {
      for (const [i, training] of rules.trainingOptions.entries()) {
        await check(
          "check",
          { ...sheet, initiative: i ? "+3" : "" },
          d,
          { key, training, actionSides: [16, 14, 20][i], twoHanded: i === 0, dc: 13, adjustment: i - 1 },
          [1, 3, 12][i]
        );
      }
    }
  }
  for (const root of ["fixtures/toybox", "fixtures/plainbox", ...inputs]) {
    const s = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
    for (const core of [true, false]) await check("concurrent", s.characterSheet, core);
    if (s.dccAdvancement?.creation) {
      const ts = [];
      for (const name of await readdir(path.join(root, "tables")))
        if (name.endsWith(".json"))
          ts.push(...JSON.parse(await readFile(path.join(root, "tables", name), "utf8")).tables);
      await funnel(s.dccAdvancement, ts);
    }
    if (s.dccAdvancement?.inventory)
      await exercise(
        s.dccAdvancement,
        JSON.parse(await readFile(path.join(root, "items.json"), "utf8")).lists.equipment ?? []
      );
  }
} finally {
  db.close();
  child.stdin.end();
  await rm(scratch, { force: true, recursive: true });
}
const [code] = await closed;
if (code || failures) throw new Error(failures + " inventory comparisons failed");
console.log("Matched " + checks + " inventory, legacy and concurrent field cases, " + errors + " expected errors.");
