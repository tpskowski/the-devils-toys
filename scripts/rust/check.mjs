// Linux acceptance suite. Run after the Node, native and wasm builds.
// All servers start on loopback with fresh data trees. No external systems
// are needed for the public run. Read optional sources only as data.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { createCore } from "./synthetic-core.mjs";
import { createDcc } from "./synthetic-dcc.mjs";

const string = { type: "string" };
const { values: opts } = parseArgs({
  options: {
    binary: string,
    reference: string,
    legacy: { ...string, multiple: true },
    coverage: string,
    system: { ...string, multiple: true },
    core: string,
    dcc: string,
    importer: string,
    tdt: string,
    source: { type: "boolean" },
    expiry: { type: "boolean" },
    jobs: string
  }
});
const concurrency = Number(opts.jobs ?? "1");
assert([1, 2].includes(concurrency), "Use --jobs 1 (default) or --jobs 2");

assert.equal(process.platform, "linux", "Use Linux for the interruption and file tests");

const bin = path.resolve(opts.binary ?? "target/release/devils-toys");
const reference = path.resolve(opts.reference ?? ".");
const out = path.resolve(opts.coverage ?? "target/http-coverage.json");
const external = [
  ...new Set([...(opts.system ?? []), opts.core, opts.dcc].filter(Boolean).map((p) => path.resolve(p)))
];
const wire = path.resolve("target/debug/devils-contracts");
const wasm = path.resolve("target/rules/nodejs/devils_rules.js");
const tables = path.resolve("target/editor/nodejs/devils_tables.js");
for (const [file, command] of [
  [path.join(reference, "server/dist/index.js"), "build at the reference checkout"],
  [bin, "rust:package"],
  [wire, "rust:contracts"],
  [wasm, "rust:rules"],
  [tables, "rust:editor"]
])
  assert(existsSync(file), "Build prerequisite missing. Run npm run " + command);
for (const root of external) assert(existsSync(path.join(root, "system.json")), "Expected a system source directory");
const temp = mkdtempSync(path.join(tmpdir(), "devils-check-"));
const hits = path.join(temp, "hits");
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^DEVILS_|^(HOST|PORT|GITHUB_TOKEN|GH_TOKEN)$/.test(k))
);
Object.assign(env, {
  DEVILS_TOYS_DATA_DIR: path.join(temp, "offline"),
  DEVILS_TOYS_SYSTEM_CATALOG_URL: "",
  DEVILS_TOYS_THEME_CATALOG_URL: "",
  DEVILS_TEST_WIRE_BIN: wire,
  DEVILS_TEST_REFERENCE_ROOT: reference,
  DEVILS_TEST_COVERAGE_DIR: hits,
  DEVILS_TEST_WASM: wasm,
  DEVILS_TOYS_DICE_ENGINE: "rapier",
  HOST: "127.0.0.1",
  TDT_TEST_KEYRING: "0"
});
const native = { DEVILS_TEST_GAME_BIN: bin, DEVILS_TEST_TABLES_BIN: bin };
let total = 0;
// Each command creates its own installation and coverage files. The
// manifest must be ready first and reporting waits for every process.
const tasks = [];
function run(...args) {
  tasks.push(() => execute(...args));
}
async function drain() {
  const lane = async () => {
    while (tasks.length) {
      try {
        await tasks.shift()();
      } catch (error) {
        // Stop scheduling. Let any other in-flight command finish cleanup
        // before removing the shared temporary directory.
        tasks.length = 0;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: concurrency }, lane));
  for (const r of results) if (r.status === "rejected") throw r.reason;
}
async function execute(
  name,
  args = [bin],
  { tsx = false, extra = {}, local = false, script = "scripts/rust/" + name + ".mjs" } = {}
) {
  const start = performance.now();
  console.log("Running", name);
  const r = await new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [...(tsx ? ["--import", "tsx"] : []), script, ...args],
      { env: { ...env, ...extra }, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" },
      (error, stdout, stderr) => resolve({ error, stdout, stderr })
    );
    child.stdin?.end();
  });
  if (r.error) {
    // An assertion may include a book excerpt, path, or JSON diff. Keep all
    // output for these runs private, even on a failed comparison.
    if (!local) console.error(r.stdout, r.stderr);
    throw Error(
      "Failed " +
        name +
        " (" +
        (r.error.code ?? r.error.signal ?? "unknown error") +
        ")" +
        (local ? ". Local system output suppressed." : "")
    );
  }
  const summary = r.stdout
    .split("\n")
    .filter((l) => /^(?:Matched|Checked|Compared|Passed|Verified|Replayed) \d+ /.test(l));
  if (!local) for (const line of summary) console.log(line);
  else if (summary.length) console.log("Local comparison counts", summary.map((l) => l.split(" ")[1]).join(", "));
  console.log("Passed", name, "in", ((performance.now() - start) / 1000).toFixed(1) + "s");
  total++;
}
const tsx = { tsx: true };
try {
  await execute("coverage", ["init", hits, bin]);
  run("route-contract", [bin, reference], tsx);
  if (opts.reference) run("type-parity", [reference], tsx);
  const smokes = JSON.parse(readFileSync("package.json", "utf8")).scripts.smoke.split(" && ");
  for (const [mode, extra] of [
    ["node", {}],
    ["rust", native]
  ]) {
    for (const command of smokes) {
      const [, script] = /^node (scripts\/[a-z-]+\.mjs)$/.exec(command) ?? [];
      assert(script, "Update acceptance runner for changed smoke command");
      run(mode + " " + path.basename(script, ".mjs"), [], { script, extra });
    }
    for (const name of ["gm-contract", "playback-contract"]) run(name, [], { extra });
    if (mode === "node" && opts.tdt)
      run("node CLI systems", [path.resolve(opts.tdt)], { script: "scripts/cli-systems.mjs" });
    if (opts.tdt) run(mode + " tdt", [path.resolve(opts.tdt)], { script: "scripts/cli-integration.mjs", extra });
    for (const name of ["account-contract", "media-contract", "table-contract", "system-rollback", "download-contract"])
      run(name, mode === "node" ? [] : [bin]);
  }
  for (const scenario of [
    "room",
    "upgrade",
    "ownership",
    "creation",
    "supplement",
    "group",
    "encounter",
    "roll",
    "theme",
    "chat",
    "live",
    "notification",
    "book",
    "campaign",
    "wiki",
    "npc",
    "cli",
    "export",
    "http",
    "access",
    "switches",
    "shared"
  ])
    run(scenario + "-contract");
  for (const name of [
    "campaign-errors",
    "campaign-books",
    "room-actions",
    "campaign-interrupt",
    "export-pressure",
    "shutdown"
  ])
    run(name);
  run("wizard-contract", [bin], tsx);
  run("campaign-restart", [bin, reference]);
  for (const seed of opts.legacy ?? [reference]) run("migration-contract", [bin, reference, path.resolve(seed)]);
  if (opts.source) run("source-contract", opts.tdt ? [bin, path.resolve(opts.tdt)] : [bin]);
  run("archive-parity", [bin, ...(opts.importer ? [path.resolve(opts.importer)] : [])], tsx);
  for (const name of ["repository-contract", "css-parity", "input-parity", "dice-parity"]) run(name, [bin], tsx);
  const local = external.length > 0;
  // Use installed Toybox variants for optional mechanics when the caller
  // hasn't supplied their own repositories. Exercise the same HTTP cases.
  const core = opts.core ? path.resolve(opts.core) : await createCore(path.join(temp, "core"));
  const dcc = opts.dcc ? path.resolve(opts.dcc) : await createDcc(path.join(temp, "levels"));
  const trials = [...new Set([core, dcc, ...external])];
  for (const name of [
    "definition",
    "reference",
    "markdown",
    "rules",
    "inventory",
    "composition",
    "creation",
    "core",
    "level",
    "spell"
  ])
    run(name + "-parity", [bin, ...(["core", "level", "spell"].includes(name) ? trials : external)], {
      tsx: true,
      local
    });
  run("editor-parity", [tables, ...external], { tsx: true, local });
  run("author-parity", [bin, ...external], { local });
  if (opts.importer) run("importer-contract", [bin, path.resolve(opts.importer), ...external], { local });
  run("systems-parity", [bin, ...trials], { local });
  if (local) run("campaign-systems", [bin, ...external], { local });
  for (const scenario of ["dcc", "level", "spell"]) run(scenario + "-contract", [bin, dcc], { tsx: true, local });
  for (const scenario of [
    "hero",
    "support",
    "growth",
    "feats",
    "time",
    "chase",
    "matching",
    "combat",
    "pursuit",
    "recovery",
    "tactics",
    "arsenal",
    "decision",
    ...(opts.expiry ? ["expiry"] : [])
  ])
    run(scenario + "-contract", [bin, core], { tsx: true, local });
  await drain();
  mkdirSync(path.dirname(out), { recursive: true });
  await execute("coverage", ["report", hits, out]);
  const result = JSON.parse(readFileSync(out, "utf8"));
  for (const [role, rows] of Object.entries(result)) {
    const successes = (mode) =>
      rows.filter((row) => Object.keys(row[mode]).some((code) => code.startsWith("2"))).map((row) => row.route);
    const paired = successes("node");
    assert.deepEqual(successes("rust"), paired, role + " HTTP coverage differs");
    console.log(role, paired.length, "of", rows.length, "routes observed with 2xx on both hosts");
    const missing = rows.filter((r) => !paired.includes(r.route)).map((r) => r.route);
    // The network source cases require the isolated local TLS server.
    // All gameplay, including optional mechanics, must run in public CI.
    const needsSource = [
      "POST /api/management/themes/image",
      "GET /api/admin/systems/updates",
      "POST /api/admin/systems/import",
      "POST /api/admin/systems/:systemId/update"
    ];
    const exempt = role === "game" && !opts.source ? needsSource : [];
    assert.deepEqual(
      missing.filter((route) => !exempt.includes(route)),
      []
    );
    if (missing.length) console.log("Use --source to include", missing);
    const unpaired = rows.filter((r) => paired.includes(r.route) && !r.pairedTests.length).map((r) => r.route);
    assert.deepEqual(unpaired, [], role + " needs a shared success scenario on both hosts");
  }
  console.log("All", total, "acceptance commands passed.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
