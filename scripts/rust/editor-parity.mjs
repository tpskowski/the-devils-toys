// Exercise the small browser bundle via its Node bindings. Include the
// cost of the conversions the UI needs in every call. No fixture data leaves
// the process. Supply optional system repositories after the module path.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  parseRollTables,
  appendTable,
  serializeSet,
  SAMPLE_CSV,
  tablesFromCsv,
  tableToCsv
} from "../../shared/src/index.ts";
import { applyTableEdit } from "../../tables-client/src/tables.ts";
const [path, ...extra] = process.argv.slice(2);
const wasm = await import(pathToFileURL(resolve(path)));
let count = 0,
  docs = 0,
  errors = 0;
function invoke(fn) {
  try {
    return { value: fn() };
  } catch (error) {
    return { error: error.message ?? String(error) };
  }
}
function match(op, a, b) {
  count++;
  const lhs = invoke(a),
    rhs = invoke(b);
  if (!isDeepStrictEqual(lhs, rhs))
    throw new Error("Editor mismatch " + count + " (" + op + ", document " + docs + ")");
  if (lhs.error) errors++;
  return lhs.value;
}
function compare(markdown) {
  docs++;
  const tables = match(
    "parse",
    () => parseRollTables(markdown),
    () => JSON.parse(wasm.parseTables(markdown))
  );
  match(
    "set",
    () => serializeSet(tables, "Title"),
    () => wasm.serializeSet(JSON.stringify(tables), "Title")
  );
  for (const t of tables) {
    const csv = match(
      "csv",
      () => tableToCsv(t),
      () => wasm.toCsv(JSON.stringify(t))
    );
    match(
      "load",
      () => tablesFromCsv(csv),
      () => JSON.parse(wasm.fromCsv(csv))
    );
    match(
      "append",
      () => appendTable("# Notes\r\n", t),
      () => wasm.appendTable("# Notes\r\n", JSON.stringify(t))
    );
    for (const [id, edit] of [
      [t.id, t],
      [t.id, { ...t, name: "Revised 🦉", tags: ["gear", "loot"] }],
      [t.id, { ...t, rows: t.rows.map((r) => ({ ...r, cells: ["A | B", ...r.cells.slice(1)] })) }],
      [t.id, { ...t, rows: t.rows.map((r) => ({ ...r, label: "invalid" })) }],
      ["missing", t]
    ]) {
      match(
        "grid edit",
        () => applyTableEdit(markdown, id, edit),
        () => wasm.applyTableEdit(markdown, id, JSON.stringify(edit))
      );
    }
  }
}
for (const d of ["fixtures/toybox", "fixtures/plainbox", ...extra]) {
  const definition = JSON.parse(await readFile(join(d, "system.json"), "utf8"));
  for (const book of definition.sourceDocuments ?? []) {
    if (book.markdownFile) compare(await readFile(join(d, "rules", book.markdownFile), "utf8"));
  }
}
for (const csv of [SAMPLE_CSV, "", 'table,dice,tags,roll,Result\nWeather,d6,,1,"Clouds, rain"\n,,,2-6,Dry\n']) {
  match(
    "load",
    () => tablesFromCsv(csv),
    () => JSON.parse(wasm.fromCsv(csv))
  );
}
const linked = `### Chooser
| d6 | Result |
| --- | --- |
| 1 | First <!-- next-table: a-b --> |
| 2-6 | Second <!-- next-table: A-B-2 --> |

### A B
| d6 | Result |
| --- | --- |
| 1-6 | One |

### A-B
| d6 | Result |
| --- | --- |
| 1-6 | Two |

### Encounters
| d6 | Forest |
| --- | --- |
| 1-6 | Wolves |

| d6 | Desert |
| --- | --- |
| 1-6 | Scorpions |
`;
compare(linked);
compare(linked.replaceAll("\n", "\r\n"));
// Cross product of one-, two- and three-digit ranges, modifiers, and
// annotations. In particular "20+ HP" has a different boundary from "20+HP".
const labels = [];
for (const first of ["", "0", "2", "01", "999", "1211", "α", "😀"]) {
  for (const sep of ["", "—", "-", " - ", "– ", " \t", "\u00a0-", "+", " -"]) {
    for (const last of ["", "0", "5", "11", "003", "2000"]) {
      for (const suffix of ["", "-", "+", "xp", " HP", "+hp", "- XP", "_", "é", " +", "\u202fplus"]) {
        labels.push([first, sep, last, suffix].join(""));
      }
    }
  }
}
function parseOnly(text) {
  docs++;
  const js = parseRollTables(text),
    rust = JSON.parse(wasm.parseTables(text));
  if (!isDeepStrictEqual(js, rust)) {
    const a = js.flatMap((t) => t.rows),
      b = rust.flatMap((t) => t.rows);
    const index = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i).find(
      (i) => !isDeepStrictEqual(a[i], b[i])
    );
    // These generated cases contain no repository inputs.
    throw Error(
      "Generated parser case " +
        docs +
        " row " +
        index +
        " " +
        JSON.stringify([a[index], b[index]]) +
        " " +
        text.slice(0, 80)
    );
  }
  count++;
}
for (const header of ["d6", "Roll"]) {
  for (let i = 0; i < labels.length; i += 100) {
    const rows = labels.slice(i, i + 100).map((label, j) => "| " + label + " | Case " + j + " |");
    parseOnly(["| " + header + " | Result |", "| --- | --- |", "| 1-100 | Zero |", ...rows].join("\n"));
  }
}
for (const heading of [
  "# *Dice*",
  "###",
  "## Note ( d 20 )",
  " # Title",
  "#\u00a0Heading",
  "### __A__",
  "####  ",
  "#### BAD\rTEXT"
]) {
  for (const die of ["1D6", "D10", "0 d 4", "03d 10", "Roll", "Die", "1d06", "rolls"]) {
    for (const link of ["abc", "abc-", "22", "a--", "xyz  ", "A-B", "_", "abc.de", "⚔"]) {
      const line = "| 1-4 | ok <!-- Next-Table: " + link + "--> |";
      parseOnly([heading, "<!-- TaGs:  gear, GEAR, loot-->", "| " + die + " | Result |", "|---|---|", line].join("\n"));
    }
  }
}
console.log(`Compared ${count} Tables editor operations across ${docs} documents, including ${errors} rejected edits.`);
