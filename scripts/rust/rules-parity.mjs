// node --import tsx scripts/rust/rules-parity.mjs ./target/release/devils-toys [system directories]
// Run a separate reference implementation on the same inputs. Compare full
// values but give only a field path on mismatch, never the supplied text.
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { defaultCalendar, readCalendar } from "../../server/src/calendar.ts";
import { parseStatblockWith } from "../../server/src/npc-statblocks.ts";
import * as reference from "../../shared/src/index.ts";
import { pathToFileURL } from "node:url";
const [binary, ...extra] = process.argv.slice(2);
const child = spawn(binary, ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const finished = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let wasm;
if (process.env.DEVILS_TEST_WASM) {
  const library = await import(pathToFileURL(path.resolve(process.env.DEVILS_TEST_WASM)));
  wasm = library.rule;
}
let count = 0,
  documents = 0,
  numTables = 0,
  failures = 0;
function different(a, b) {
  if (isDeepStrictEqual(a, b)) return "";
  if (a == null || b == null || typeof a !== "object" || typeof b !== "object") return "value";
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!isDeepStrictEqual(a[key], b[key])) return key + "." + different(a[key], b[key]);
  }
  return "type";
}
async function check(op, fn, ...args) {
  const name = op.includes(".") ? op : "tables." + op;
  const expected = JSON.parse(JSON.stringify(fn(...args)));
  child.stdin.write(JSON.stringify([name, args]) + "\n");
  const line = await lines.next();
  if (line.done) throw new Error("Rule process stopped early");
  const result = JSON.parse(line.value);
  const actual = result.value;
  count++;
  if (result.error || !isDeepStrictEqual(expected, actual)) {
    failures++;
    if (failures < 10) console.error("Mismatch", count, op, "document", documents, "at", different(expected, actual));
  }
  if (wasm) {
    const web = JSON.parse(wasm(name, JSON.stringify(args)));
    if (!isDeepStrictEqual(actual, web)) throw new Error("Wasm/native divergence at " + count);
  }
  return expected;
}
async function compareDocument(markdown, exclude = []) {
  documents++;
  const tables = await check("parse", reference.parseRollTables, markdown, exclude);
  numTables += tables.length;
  await check("set", reference.serializeSet, tables, "Example");
  await check("links", reference.tableLinkProblems, tables);
  for (const t of tables) {
    await check("rows", reference.tableLines, t);
    await check("serialize", reference.serializeTable, t, 4);
    await check("splice", reference.spliceTable, markdown, t);
    const edit = structuredClone(t);
    edit.name += " revised 🎲";
    edit.tags = edit.tags.length ? [] : ["gear", "loot"];
    edit.rows[0].cells[0] = "escaped | pipe →";
    await check("splice", reference.spliceTable, markdown, edit);
    const csv = await check("toCsv", reference.tableToCsv, t);
    await check("fromCsv", reference.tablesFromCsv, csv);
  }
}
try {
  const flags = [
    { kind: "flag", key: "autoHackSpent", equals: true, message: "Auto-Hack" },
    { kind: "flag", key: "taserSpent", equals: true, message: "Taser" }
  ];
  for (const role of ["The Hacker", "The Leader"]) {
    for (const system of ["boy-problems", "toybox", undefined]) {
      const sheet = { role, autoHackSpent: true, taserSpent: true };
      await check("sheet.warnings", reference.evaluateCharacterWarnings, flags, sheet, system);
    }
  }
  const parseNpc = (definition, markdown) => {
    const declared = new Set(definition.fields.map((f) => f.key));
    const parsed = parseStatblockWith(
      definition.parser ?? "inline",
      markdown,
      definition.fields.filter((f) => f.kind === "number").map((f) => f.key),
      definition.fields.filter((f) => f.kind === "text")
    );
    return Object.fromEntries(Object.entries(parsed.fields).filter(([k]) => declared.has(k)));
  };
  for (const parser of ["labelled", "inline"]) {
    const def = {
      parser,
      fields: [
        ...["hp", "armor", "hd", "damageSoak", "strength"].map((key) => ({ key, kind: "number" })),
        ...["gear", "acRanged", "acMelee", "atk", "attacks", "weapons", "guard", "skill"].map((key) => ({
          key,
          kind: "text",
          label: key === "guard" ? "Guard Rating" : key
        }))
      ]
    };
    for (const line of [
      "",
      "- hidden\n## Title\n*15 HP, 2 Armor, 8 strength, bow (d6)*\nGuard Rating: Moderate",
      "HD:     2 (23 HP+7)      Atk:    +0/-1\nAC:    13/8\n\nSpiked armor",
      "AC:  9  Skill:  Stealth\nHD:  -\n- ignore\nArmor\nHD:  4",
      "*",
      "**",
      "*4 HP, 8 DEX, 3 WIL, two claws (d4)*",
      "\r\n### Name\r\n\r\nHP: 10\r\nGuard:    Easy",
      "HD:  3 (12 hp)  ML:    8\n**Gear**\n- Tail\nAtk:  Axe"
    ]) {
      await check("npc.parse", parseNpc, def, line);
    }
  }
  await check("sides", () => reference.SUPPORTED_DIE_SIDES);
  for (const label of [
    "1-4",
    "4–1",
    "0",
    "88",
    "3+",
    "3-",
    "10 HP",
    "03 - 12 XP",
    "20+ bonus",
    "-1",
    "bad",
    "3-4+",
    "6-8-",
    "11—66",
    "03 - 12",
    "2   to 4"
  ]) {
    await check("range", reference.parseRowLabel, label);
  }
  for (const source of [
    "",
    reference.SAMPLE_CSV,
    '\uFEFFtable,dice,tags,roll,,Second\r\nExample,d6,"X,x;y",1,"a ""b"" c","foo\nbar"\n,,,2-6,x,y\n',
    "table,dice,tags,roll\na,b,c,d",
    "table,dice,tags,roll,foo\n,,,7,stray\nA,d19,,1,hi\nB,,,bad,ok\nC,,,11-16,x\n"
  ]) {
    await check("parseCsv", reference.parseCsv, source);
    await check("fromCsv", reference.tablesFromCsv, source);
  }
  const example =
    "# *Book*\r\n\r\n## **Weather** (d6)\r\n\r\n<!-- tags: a, b, A -->\r\n| Roll | Weather | Roll | Weather |\r\n| :-- | -- | -- | --: |\r\n| 1–2 | Sun \\| heat | 4 | Rain |\r\n| 3 | Star | 5+ | Hail <!-- next-table: SECOND --> |\r\n\r\n## Second\r\n| d4 | B |\r\n|--|--|\r\n| 1-4 | 🔆 <!-- next-table: second --> |\r\n";
  await compareDocument(example);
  await check("retarget", reference.retargetTableLinks, example, "second", "third");
  for (const sides of reference.SUPPORTED_DIE_SIDES) {
    await compareDocument(
      "## Test\n| d" + sides + " | Value |\n| -- | -- |\n| 01 | First |\n| " + sides + " | Last |\n"
    );
  }
  const calendar = defaultCalendar();
  calendar.events = ["once", "weekly", "biweekly", "holiday", "monthly", "interval"].map((cadence, i) => ({
    name: "Event " + i,
    id: String(i),
    cadence,
    day: i + 1,
    startYear: 0,
    month: 0,
    intervalDays: i + 7,
    durationDays: i * 3 + 2,
    hidden: i % 2 === 1
  }));
  for (const week of [1, 7, 13]) {
    const c = {
      ...calendar,
      daysPerWeek: week,
      daysPerMonth: week + 9,
      segmentsPerDay: 3,
      segmentNames: ["Dawn", "Day"]
    };
    for (const n of [-922, -400, -64, -14, -7, -2, -1, 0, 1, 2, 3, 4, 8, 15, 21, 39, 63, 90, 120, 415]) {
      const date = reference.calendarDateAt(c, n);
      const value = { ...c, ...date, segment: Math.abs(n) % 3 };
      await check("calendar.events", reference.calendarEventsOn, value, date.year, date.month, date.day);
      await check("calendar.message", reference.calendarNowMessage, value);
      await check("calendar.advance", reference.advanceCalendar, value);
      for (const segments of [2, 137, 3_000_000]) {
        await check("calendar.advance", reference.advanceCalendar, value, segments);
      }
      await check("calendar.view", reference.calendarForRole, value, "player");
    }
    const legacy = structuredClone(c);
    delete legacy.segmentsPerDay;
    delete legacy.revision;
    for (const item of legacy.events) {
      delete item.durationDays;
      delete item.intervalDays;
      delete item.startYear;
      delete item.hidden;
    }
    await check("calendar.read", (v) => readCalendar(JSON.stringify(v)), legacy);
  }
  for (const record of [
    null,
    true,
    false,
    0,
    {},
    [],
    { weapon: false, notes: " Mixed " },
    { traits: [], traitsCleared: true },
    { traits: [" ", 5, true, " melee "], weapon: true, damage: " 1d6 " },
    { coreAmmo: { shots: 4 } },
    { coreAmmo: { loaded: true, reserve: 3 } },
    { coreAmmo: { loaded: true, reserve: 4 } }
  ]) {
    await check("gear.detail", (v) => reference.slotWeapon({ kitWeapons: [v] }, "kit", 0) ?? null, record);
  }
  // ECMAScript expressions can include backreferences, lookaround and
  // word boundaries that don't agree with Unicode-aware regular expressions.
  for (const [name, pattern] of [
    ["Axe", "(?=axe)ax"],
    ["AXEaxe", "^(axe)\\1$"],
    ["éBlade", "\\bblade\\b"],
    ["Spear", "(?<=s)pear"],
    ["🏹", "^..$"],
    ["🏹", "^.$"],
    ["١", "\\d"],
    ["Blade", "[a-z]+$"],
    ["Wand", "^(?:wand|rod)$"],
    ["ẞ", "\\w"],
    ["Blade", "blade(?!r)"],
    ["BLADE", "(B)l(?=a)ade"]
  ]) {
    const sheet = { kit: [name + " (d6, near)"] };
    const list = { key: "kit", groupStarts: [1], weaponRange: { melee: [pattern], ranged: ["^ne(?=ar)"] } };
    await check("gear.held", reference.weaponsInHand, sheet, list);
  }
  for (let i = 0; i < 100; i++) {
    const list = { key: "kit", groupStarts: [i % 6], weaponRange: { melee: ["melee"], ranged: ["far", "range"] } };
    const sheet = {
      kit: ["Sling (d4, far)", "Club (d6, melee)", "Bow (d6, bulky)", "Rope", "Dagger (d4)"],
      kitWeapons: [i % 2 === 0 ? { traits: ["near"], damage: "d8" } : null, i % 3 === 0 ? false : null, null, true],
      weaponSlot: i % 4,
      weaponOffhandSlot: 1,
      dualWield: i % 2 === 0
    };
    await check("gear.held", reference.weaponsInHand, sheet, list);
    const meter = {
      key: "health",
      kind: "number",
      inEncounter: true,
      meter: {
        clickable: i % 2 === 0,
        presentation: i % 3 === 0 ? "cylinder" : "count",
        capacityKey: "limit",
        ...(i % 5 === 0 ? { check: {} } : {})
      }
    };
    const def = { sections: [{ fields: [meter, { key: "limit", kind: "number", defaultValue: 6 }] }] };
    await check("gear.resources", reference.encounterResources, def, {
      health: i,
      ...(i % 4 === 0 ? { limit: 3 } : {})
    });
  }
  for (const dir of ["fixtures/toybox", "fixtures/plainbox", ...extra]) {
    const definition = JSON.parse(await readFile(path.join(dir, "system.json"), "utf8"));
    for (const e of definition.npcCatalog?.entries ?? [])
      await check("npc.parse", parseNpc, definition.npcStatblock, e.markdown);
    for (const sample of [null, true, false, "", -4, 3.5, "23", "0xff", "  ", 1000, "wrong"]) {
      const sheet = {};
      for (const rule of definition.warningRules ?? []) {
        for (const k of [rule.key, rule.against, rule.capacityField, ...(rule.groups ?? []).flatMap((g) => g.fields)])
          if (k) sheet[k] = sample;
        if (rule.listKey)
          sheet[rule.listKey] = [
            sample,
            rule.capacityItem?.name ?? "",
            ...Object.keys(rule.itemWeights ?? {}).slice(0, 2),
            " ",
            "Another",
            sample
          ];
      }
      await check("sheet.warnings", reference.evaluateCharacterWarnings, definition.warningRules ?? [], sheet);
    }
    for (const item of definition.sourceDocuments) {
      const markdown = await readFile(path.join(dir, "rules", item.markdownFile), "utf8");
      await compareDocument(markdown, definition.tableCatalog?.exclude ?? []);
    }
  }
} finally {
  child.stdin.end();
}
const [code] = await finished;
console.log(JSON.stringify({ documents, numTables, comparisons: count, wasm: !!wasm, failures }));
if (code !== 0 || failures) process.exitCode = 1;
