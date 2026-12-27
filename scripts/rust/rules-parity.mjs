// node --import tsx scripts/rust/rules-parity.mjs ./target/release/devils-toys [system directories]
// Run a separate reference implementation on the same inputs. Compare full
// values but give only a field path on mismatch, never the supplied text.
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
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
  const expected = JSON.parse(JSON.stringify(fn(...args)));
  child.stdin.write(JSON.stringify(["tables." + op, args]) + "\n");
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
    const web = JSON.parse(wasm("tables." + op, JSON.stringify(args)));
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
  for (const dir of ["fixtures/toybox", "fixtures/plainbox", ...extra]) {
    const definition = JSON.parse(await readFile(path.join(dir, "system.json"), "utf8"));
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
