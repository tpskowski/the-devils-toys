// Run against disposable repositories only. The portable importer comes
// from this checkout. Nothing in an uploaded archive is executed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import {
  openSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  symlinkSync
} from "node:fs";
import { strToU8, zipSync } from "fflate";
import { REPOSITORY_TABLE_IMPORT_SCRIPT } from "../../server/src/repository-table-import-script.ts";

const exe = resolve(process.argv[2]);
const base = mkdtempSync(join(tmpdir(), "dt-import-"));
const bundle = join(base, "export");
const archive = join(base, "repo.zip");
const file = "repository-sets.json";
const commands = ["node", "rust", "zip"];
const entries = [
  { id: "rumours", name: "Rumours", file: "rumour.json" },
  { id: "links", name: "Links", file: "unchanged.json" }
];
const document = (...tables) => ({ formatVersion: 1, tables });
const table = (id, nextTableId) => ({
  id,
  name: "Entry " + id,
  rows: [{ cells: ["🗡️"], label: "1", min: 1, max: 1, nextTableId }]
});
const changed = document(table("a", "b"), table("b"), table("c"), table("d"), table("e"));
const portents = document(table("p"));
const incoming = [
  { id: "rumours", name: "Échos", file: "sets/change.json" },
  { id: "other", name: "Links", file: "sets/index.json" },
  { id: "new", name: "New", file: "sets/p.json" }
];
function prepare(sets = incoming, data = changed) {
  const payload = {
    "manifest.json": { app: "devils-tables-repository", formatVersion: 1, sets },
    "sets/change.json": data,
    "sets/index.json": { ...portents, other: true },
    "sets/p.json": portents
  };
  const files = {};
  for (const [name, value] of Object.entries(payload)) {
    const bytes = strToU8(JSON.stringify(value));
    writeFileSync(join(bundle, name), bytes);
    files[name] = bytes;
  }
  files["import-tables.mjs"] = strToU8("throw new Error('untrusted')");
  writeFileSync(archive, zipSync(files));
}
function open(kind) {
  const repo = join(base, kind);
  const dir = join(repo, "raw", "tables");
  const write = (name, value) => writeFileSync(join(dir, name), JSON.stringify(value));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(repo, "package.json"), "{}");
  write(file, { formatVersion: 1, sets: entries });
  write("rumour.json", document(table("a"), table("b"), table("old"), table("another")));
  write("unchanged.json", portents);
  write("new.json", { reserved: true });
  return dir;
}
const args = (kind, dir) =>
  kind === "node"
    ? [process.execPath, join(bundle, "import-tables.mjs"), dir]
    : [exe, "tables", "import", kind === "zip" ? archive : bundle, "--repo", dir];
const snapshot = (dir) =>
  Object.fromEntries(
    readdirSync(dir)
      .sort()
      .map((name) => [name, readFileSync(join(dir, name), "utf8")])
  );
let checks = 0;
function run(kind, dir, input, yes = false) {
  const [cmd, ...rest] = args(kind, dir);
  // Invalid inputs exit before the prompt. A writable pipe can race the
  // exit with EPIPE and hide the actual validation result.
  const response = join(base, "confirmation.txt");
  writeFileSync(response, input);
  const fd = openSync(response, "r");
  try {
    const result = spawnSync(cmd, [...rest, ...(yes ? ["--yes"] : [])], {
      stdio: [fd, "pipe", "pipe"],
      encoding: "utf8",
      timeout: 10000
    });
    if (result.error) throw result.error;
    return [result.status, result.stdout, result.stderr.replace(/^Error: /, "")];
  } finally {
    closeSync(fd);
  }
}
try {
  mkdirSync(join(bundle, "sets"), { recursive: true });
  writeFileSync(join(bundle, "import-tables.mjs"), REPOSITORY_TABLE_IMPORT_SCRIPT);
  const dirs = commands.map(open);
  prepare();
  function compare(input, code, yes = false, stable = true) {
    const calls = commands.map((kind, i) => {
      const before = snapshot(dirs[i]);
      const result = run(kind, dirs[i], input, yes);
      assert.equal(result[0], code, kind + " " + result.join(" "));
      const after = snapshot(dirs[i]);
      if (stable) assert.deepEqual(before, after);
      return { result, after };
    });
    for (const call of calls.slice(1)) {
      assert.deepEqual(call, calls[0]);
      checks++;
    }
    return calls[0];
  }
  assert.match(compare("no\n", 0).result[1], /remove Entry old and Entry another/);
  // Legacy fflate used a fresh clock value for each local and central
  // header. Exercise a two-second difference without relying on timing.
  const legacy = readFileSync(archive);
  assert.equal(legacy.readUInt32LE(0), 0x04034b50);
  legacy[10] ^= 1;
  writeFileSync(archive, legacy);
  compare("not now\n", 0);
  for (const invalid of [
    [...incoming, incoming[0]],
    [...incoming, { ...incoming[1], name: " links ", id: "else" }],
    [...incoming, { ...incoming[1], name: "Not links", id: "links" }],
    [{ id: "../n", name: "Bad", file: "sets/p.json" }],
    [{ id: "new", name: " ", file: "sets/p.json" }]
  ]) {
    prepare(invalid);
    compare("y\n", 1);
  }
  for (const doc of [
    document(table("a", "b")),
    document(table("d"), table("d")),
    document(table("r", "s"), table("s", "r")),
    document({}),
    {},
    null
  ]) {
    prepare(incoming, doc);
    compare("y\n", 1);
  }
  prepare();
  const accepted = compare("Yes\n", 0, false, false);
  assert.match(accepted.result[1], /Imported 3 table sets/);
  assert.ok(accepted.after["new-2.json"]);
  assert.equal(accepted.after["new.json"], '{"reserved":true}');
  assert.match(compare("", 0, true).result[1], /Nothing to do/);
  prepare(incoming, { tables: [...changed.tables], formatVersion: 1 });
  assert.match(compare("", 0, true).result[1], /Nothing to do/);
  prepare(incoming, portents);
  const child = spawn(exe, args("rust", dirs[1]).slice(1));
  const finished = once(child, "close");
  let stdout = "";
  for await (const chunk of child.stdout) {
    stdout += chunk;
    if (stdout.includes("Confirm Y/N?")) {
      writeFileSync(join(dirs[1], "rumour.json"), "other editor");
      child.stdin.end("yes\n");
      break;
    }
  }
  assert.equal((await finished)[0], 1);
  assert.equal(snapshot(dirs[1])["rumour.json"], "other editor");
  assert.equal(snapshot(dirs[1])[file], accepted.after[file]);
  prepare([{ ...incoming[0], file: "../node/package.json" }]);
  for (const [i, kind] of commands.entries()) {
    if (!i) continue;
    const before = snapshot(dirs[i]);
    assert.equal(run(kind, dirs[i], "", true)[0], 1);
    assert.deepEqual(snapshot(dirs[i]), before);
  }
  if (process.platform !== "win32") {
    symlinkSync(join(bundle, "sets", "p.json"), join(bundle, "link.json"));
    prepare([{ ...incoming[0], file: "link.json" }]);
    assert.match(run("rust", dirs[1], "", true)[2], /Symlink/);
  }
  console.log(
    "Compared " +
      checks +
      " repository previews, errors and exact file trees, plus stale confirmation and unsafe paths."
  );
} finally {
  rmSync(base, { recursive: true, force: true });
}
