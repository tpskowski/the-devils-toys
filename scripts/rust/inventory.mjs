// Check the maintained phase assignments against a fresh public acceptance run.
// The observed evidence files contain counters and test names, never URLs,
// bodies or the names of the systems installed for the run.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const read = (file) => readFileSync(file, "utf8");
const inventory = read("docs/rust-port-inventory.md").split("\n");
const source = (label) =>
  inventory
    .filter((line) => line.startsWith("**" + label))
    .flatMap((line) => line.split("`").filter((_, i) => i % 2 === 1))
    .sort();
for (const dir of ["server/src", "shared/src"]) {
  const files = readdirSync(dir, { recursive: true })
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => name.slice(0, -3).split(path.sep).join("/"))
    .sort();
  assert.deepEqual(source("[" + dir + "]"), files, dir + " phase list is out of date");
}
const tables = [...read("server/src/schema-sql.ts").matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/gi)]
  .map((match) => match[1])
  .sort();
assert.deepEqual(source("SQLite"), tables, "Table phase list is out of date");

const coverage = JSON.parse(read(process.argv[2] ?? "target/http-coverage.json"));
const specs = inventory
  .filter((line) => line.startsWith("| `") && line.includes(" /api/"))
  .map((line) =>
    line
      .split("|")
      .slice(1, -1)
      .map((s) => s.trim())
  );
for (const [index, service] of ["game", "editor"].entries()) {
  const byRoute = new Map(coverage[service].map((row) => [row.route, row]));
  const entries = specs.filter((row) => row[index + 1] !== "—");
  assert.deepEqual(
    entries.map((row) => row[0].slice(1, -1)).sort(),
    [...byRoute.keys()].sort(),
    service + " route list is out of date"
  );
  for (const row of entries) {
    const route = row[0].slice(1, -1);
    const test = row[index + 1].match(/\]\(\.\.\/scripts\/(?:rust\/)?([\w-]+\.mjs)\)/)?.[1];
    assert(
      test && byRoute.get(route).pairedTests.includes(test),
      service + " " + route + " needs a paired 2xx example from the public run"
    );
  }
}
console.log(
  "Verified " + specs.length + " distinct HTTP operations, " + tables.length + " tables and both source inventories."
);
