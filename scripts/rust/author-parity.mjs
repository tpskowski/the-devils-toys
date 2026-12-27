// Differential authoring and cross-installation on disposable copies.
// The caller may supply private repositories. Never log their names or data.
import { lstat, mkdtemp, rm, readFile, readdir, cp, mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { unzipSync } from "fflate";
import { runSmoke } from "../harness.mjs";
import path from "node:path";
import os from "node:os";

const [binary, ...extra] = process.argv.slice(2);
if (!binary) throw new Error("Supply a devils-toys executable");
const exe = path.resolve(binary);
const temp = await mkdtemp(path.join(os.tmpdir(), "dt-systems-"));
const env = { ...process.env, SOURCE_DATE_EPOCH: "1740012345", DEVILS_TOYS_DATA_DIR: path.join(temp, "offline") };
let checks = 0;
function check(ok, msg) {
  if (!ok) throw new Error(msg);
  checks++;
}
function run(cmd, args, label, ok = true, overrides = {}) {
  const result = spawnSync(cmd, args, {
    env: { ...env, ...overrides },
    timeout: 120000,
    encoding: "utf8",
    maxBuffer: 20 << 20
  });
  if (result.error) throw new Error(label + " did not run");
  if (ok !== null) {
    if ((result.status === 0) !== ok && process.env.DEVILS_TEST_VERBOSE === "1")
      console.error(result.stderr.slice(-1000));
    check(ok ? result.status === 0 : result.status === 1, label + " unexpected exit " + result.status);
  }
  return result.status === 0;
}
function rust(args, ok = true, overrides = {}) {
  return run(exe, ["systems", ...args], "Rust " + args[0], ok, overrides);
}
function node(script, args, ok = true, overrides = {}) {
  return run(process.execPath, ["--import", "tsx", script, ...args], "Node " + script, ok, overrides);
}
async function copy(from, to) {
  await mkdir(to, { recursive: true });
  for (const name of ["devilsystem.json", "system.json", "traits.json", "items.json", "rules", "tables", "sounds"]) {
    try {
      await cp(path.join(from, name), path.join(to, name), {
        recursive: true,
        filter: async (file) => {
          const info = await lstat(file);
          return !info.isSymbolicLink();
        }
      });
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
}
async function walk(dir) {
  const files = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = path.join(entry.parentPath, entry.name);
    files[path.relative(dir, name).split(path.sep).join("/")] = await readFile(name);
  }
  return files;
}
function compare(first, second, label, exact = false) {
  const names = Object.keys(first).sort();
  check(isDeepStrictEqual(names, Object.keys(second).sort()), label + " file list");
  for (const [index, key] of names.entries()) {
    const a = Buffer.from(first[key]),
      b = Buffer.from(second[key]);
    const equal = exact || !key.endsWith(".json") ? a.equals(b) : isDeepStrictEqual(JSON.parse(a), JSON.parse(b));
    check(equal, label + " " + (exact ? "byte" : "content") + " comparison " + (index + 1));
  }
  return names.length;
}
async function install(bundle, dir, index) {
  const savedGame = process.env.DEVILS_TEST_GAME_BIN;
  delete process.env.DEVILS_TEST_GAME_BIN;
  try {
    await runSmoke("Cross-installation " + index, async ({ json, dataDir }) => {
      const { response } = await json(
        "/api/setup",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "Owner", password: "temporary-local-password" })
        },
        201
      );
      const header = response.headers.get("set-cookie").split(";")[0];
      const upload = new FormData();
      upload.append("bundle", new Blob([await readFile(bundle)]), "example.devilsystem.zip");
      await json("/api/admin/systems", { method: "POST", headers: { cookie: header }, body: upload }, 201);
      const { body } = await json("/api/status");
      check(body.systems.length === 1, "Installation was omitted");
      const id = body.systems[0].id;
      for (const rename of [false, true]) {
        const options = rename ? ["--as", "test-copy", "--name", "Sample copy"] : [];
        const nodeOut = path.join(dir, rename ? "node-copy" : "node-export");
        const rustOut = path.join(dir, rename ? "rust-copy" : "rust-export");
        node("server/src/export-system.ts", [id, ...options, "--out", nodeOut], true, {
          DEVILS_TOYS_DATA_DIR: dataDir
        });
        rust(["export", id, "--data-dir", dataDir, ...options, "--out", rustOut]);
        compare(await walk(nodeOut), await walk(rustOut), "Export" + (rename ? " renamed" : ""), true);
        rust(["validate", rustOut]);
      }
    });
  } finally {
    if (savedGame) process.env.DEVILS_TEST_GAME_BIN = savedGame;
  }
}
async function refusals() {
  const dir = path.join(temp, "changes");
  await copy("fixtures/toybox", dir);
  const marker = path.join(dir, "devilsystem.json");
  const raw = JSON.parse(await readFile(marker, "utf8"));
  for (const [props, ok] of [
    [{ formatVersion: 1 }, true],
    [{ formatVersion: 1, breaking: false }, false],
    [{ formatVersion: 2, breaking: true }, false],
    [{ formatVersion: 2, breaking: true, releaseNotes: ["Read first."] }, true],
    [{ formatVersion: 2, releaseNotes: ["a\nb"] }, false],
    [{ formatVersion: 2, releaseNotes: ["x".repeat(501)] }, false],
    [{ formatVersion: 3 }, false],
    [{ systemId: "foreign" }, false],
    [{ extra: 4 }, false]
  ]) {
    await writeFile(marker, JSON.stringify({ ...raw, ...props }));
    rust(["validate", dir], ok);
    node("server/src/validate-system.ts", [dir], ok);
  }
  await writeFile(marker, JSON.stringify({ ...raw, formatVersion: 2 }));
  const file = path.join(dir, "system.json");
  const def = JSON.parse(await readFile(file, "utf8"));
  for (const change of [
    (d) => {
      d.sourceDocuments[0].tablesFile = "absent.json";
    },
    (d) => {
      d.characterSheet.sections[0].fields[0].key = "";
    },
    (d) => {
      d.id = "../escaped";
    }
  ]) {
    const modified = structuredClone(def);
    change(modified);
    await writeFile(file, JSON.stringify(modified));
    rust(["validate", dir], false);
    node("server/src/validate-system.ts", [dir], false);
  }
}
async function exercise(source, index) {
  const root = path.join(temp, String(index));
  const a = path.join(root, "a"),
    b = path.join(root, "b");
  await copy(source, a);
  await copy(source, b);
  const tables = ["--repo", a];
  const reference = node("scripts/tables-md-to-json.ts", [...tables, "--check"], null);
  check(rust(["tables", "--repo", b, "--check"], null) === reference, "Original table freshness");
  rust(["validate", b]);
  const left = path.join(root, "node.devilsystem.zip"),
    right = path.join(root, "rust.devilsystem.zip");
  node("server/src/bundle-system.ts", [a, "--out", left]);
  rust(["bundle", b, "--out", right]);
  const first = await readFile(right);
  rust(["bundle", b, "--out", right]);
  check(first.equals(await readFile(right)), "Reproducible archive");
  const count = compare(unzipSync(await readFile(left)), unzipSync(first), "Bundle");
  rust(["validate", left]);
  node("server/src/validate-system.ts", [right]);
  // Install the exact archive in a clean reference instance, then export it
  // through the two tools including a change of namespace.
  await install(right, root, index);
  node("server/src/build-catalogs.ts", [a]);
  rust(["catalog", b]);
  rust(["catalog", b, "--check"]);
  for (const file of ["items.json", "traits.json"])
    compare(
      { [file]: await readFile(path.join(a, file)) },
      { [file]: await readFile(path.join(b, file)) },
      "Catalogue",
      true
    );
  node("scripts/tables-md-to-json.ts", tables);
  rust(["tables", "--repo", b]);
  const regenerated = compare(
    await walk(path.join(a, "tables")),
    await walk(path.join(b, "tables")),
    "Regenerated tables",
    true
  );
  rust(["tables", "--repo", b, "--check"]);
  console.log(
    JSON.stringify({ system: index, originalTablesCurrent: reference, regenerated, archiveFiles: count, checks })
  );
}
try {
  rust(["schema", "--check"]);
  for (const [i, source] of ["fixtures/toybox", "fixtures/plainbox", ...extra].entries()) {
    await exercise(source, i + 1);
  }
  await refusals();
  console.log("Authoring checks passed: " + checks);
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
}
