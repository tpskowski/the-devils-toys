// Validate the shipped archive, then execute the extracted binary from a new
// directory with an empty PATH. Verify a separate restore before testing account recovery.
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile, chmod } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { unzipSync } from "fflate";
import { assets } from "./assets.mjs";
import { host } from "./restart.mjs";
import { call, login, trial, verifySession, digest } from "./host-cases.mjs";

import { triple, runner, platform, architecture, execute, releaseIdentity } from "./platform.mjs";
const win = platform === "windows";
const bin = win ? "devils-toys.exe" : "devils-toys";
const launcher = win ? "run-rust.ps1" : "run-rust.sh";
const { version, commit, dirty, revision, title: name, out } = releaseIdentity();
const archive = path.join(out, name + ".zip");
const zip = await readFile(archive);
const checksum = digest(zip) + "  " + name + ".zip";
assert.equal((await readFile(archive + ".sha256", "utf8")).trim(), checksum);
const summary = await readFile(path.join(out, "package-checksums.txt"), "utf8");
assert.deepEqual(
  summary.split("\n").filter((line) => line.endsWith("  " + name + ".zip")),
  [checksum]
);
const contents = unzipSync(zip);
const expected = [
  bin,
  launcher,
  "LICENSE",
  "NOTICE.md",
  "credits.md",
  "START-HERE.md",
  "release.json",
  "THIRD-PARTY.txt",
  "rust/COPYRIGHT-library.html"
].map((f) => name + "/" + f);
assert.deepEqual(Object.keys(contents).sort(), expected.sort());
// Check the stored Unix permissions in the fixed-format, comment-free ZIP.
const end = zip.length - 22;
assert.equal(zip.readUInt32LE(end), 0x06054b50);
assert.equal(zip.readUInt16LE(end + 10), expected.length);
let offset = zip.readUInt32LE(end + 16);
const files = new Map();
for (let i = 0; i < expected.length; i++) {
  assert.equal(zip.readUInt32LE(offset), 0x02014b50);
  const len = zip.readUInt16LE(offset + 28);
  const file = zip.toString("utf8", offset + 46, offset + 46 + len);
  const mode = zip.readUInt32LE(offset + 38) >>> 16;
  assert.equal(mode, file === name + "/" + bin || file.endsWith(".sh") ? 0o100755 : 0o100644);
  files.set(file, mode & 0o777);
  offset += 46 + len + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
}
assert.equal(offset, end);
assert.deepEqual([...files.keys()].sort(), expected);
const release = JSON.parse(Buffer.from(contents[name + "/release.json"]));
assert.equal(digest(contents[name + "/" + bin]), release.sha256);
assert.equal(release.name, name);
assert.equal(release.version, version);
assert.equal(release.commit, commit);
assert.equal(release.dirty, dirty);
assert.equal(release.platform, platform);
assert.equal(release.architecture, architecture);
assert.equal(release.crossTarget, triple);
for (const lock of ["package-lock.json", "Cargo.lock"])
  assert.equal(release.dependencyLocks[lock], digest(await readFile(lock)));
const notices = Buffer.from(contents[name + "/THIRD-PARTY.txt"]).toString();
assert.doesNotMatch(notices, /npm zod(?:-to-json-schema)? /);
for (const key of [
  "QuickJS-NG",
  "SQLite",
  "npm react ",
  "npm @fontsource/great-vibes ",
  "Native dice tray adapted from cannon-es 0.20.0",
  "Launch angle math adapted from fdlibm",
  "cargo lofty ",
  "cargo lofty_attr ",
  "cargo ogg_pager ",
  "OFL-1.1",
  "Rust standard library"
])
  assert(notices.includes(key), key);
assert(notices.includes((await readFile("scripts/rust/licenses/lofty-rs.LICENSE-MIT", "utf8")).trim()));
for (const file of ["CANNON-LICENSE", "FDLIBM-LICENSE"])
  assert(
    notices.includes(
      (await readFile("crates/devils-toys/src/physics/tray/" + file, "utf8")).replaceAll("\r\n", "\n").trim()
    )
  );
assert(!notices.includes("cargo rapier3d-f64 "));
assert(
  notices.includes(
    (await readFile("node_modules/@fontsource/great-vibes/LICENSE", "utf8")).replaceAll("\r\n", "\n").trim()
  )
);
const inventory = assets(process.cwd(), true);
assert.deepEqual(
  release.assets.map((a) => a.path),
  inventory
);
assert(
  !inventory.some((f) => /(^|\/)(\.data|fixtures|uploads|systems|node_modules|\.git|\.env|logs|\.vite)(\/|$)/.test(f))
);
assert.equal(
  inventory.some((p) => p.endsWith(".wasm")),
  release.wasm
);
const roots = [];
async function temporary(label) {
  const dir = await mkdtemp(path.join(tmpdir(), "devils-" + label + " Dîce 夜 "));
  roots.push(dir);
  return dir;
}
async function address(dataDir) {
  const spec = createServer();
  spec.listen(0, "127.0.0.1");
  await once(spec, "listening");
  const port = spec.address().port;
  await new Promise((resolve) => spec.close(resolve));
  return { dataDir, base: "http://127.0.0.1:" + port, port };
}
const checkDb = (dir) => {
  const db = new DatabaseSync(path.join(dir, "devils-toys.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM systems").get().n, 1);
  } finally {
    db.close();
  }
};
try {
  const directory = await temporary("package");
  for (const [file, mode] of files) {
    const dest = path.join(directory, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, contents[file], { flag: "wx" });
    if (process.platform !== "win32") await chmod(dest, mode);
  }
  const executable = path.join(directory, name, bin);
  const dataDir = await temporary("data");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("DEVILS_") && k.toUpperCase() !== "PATH")
  );
  const cli = (args, input) =>
    execFileSync(...execute(executable, args), {
      cwd: directory,
      encoding: "utf8",
      input,
      env: { ...env, PATH: path.join(directory, "empty"), DEVILS_TOYS_DATA_DIR: dataDir }
    });
  const expectedVersion = `devils-toys ${version}+${revision}`;
  assert.equal(cli(["--version"]).trim(), expectedVersion);
  assert.deepEqual(JSON.parse(cli(["assets"])), release.assets);
  // Inspection must work in the packaged executable with no development tools.
  const shapes = JSON.parse(cli(["rules", "--shapes"]));
  assert(shapes.requests.character && shapes.documents.system && shapes.documents.theme);
  const schemaDir = path.join(directory, "schema");
  await mkdir(schemaDir);
  for (const [command, names] of [
    ["systems", ["devilsystem-2"]],
    ["themes", ["theme", "theme-listing"]]
  ]) {
    cli([command, "schema"]);
    for (const name of names) {
      const file = path.join(schemaDir, name + ".schema.json");
      assert.deepEqual(await readFile(file), await readFile("schema/" + name + ".schema.json"));
      await writeFile(file, "{}");
      assert.throws(
        () => cli([command, "schema", "--check"]),
        (error) => error.status === 1 && error.stderr.includes("out of date")
      );
      assert.equal(await readFile(file, "utf8"), "{}");
      cli([command, "schema"]);
      cli([command, "schema", "--check"]);
    }
  }
  // Exercise the extracted executable with no runtime tools on PATH.
  // These cases include both d7 ends and the d20 rounding boundary.
  const throws = [
    [7, 1],
    [7, 6],
    [20, 1735467527]
  ].map(([shape, seed]) => JSON.stringify({ dice: [{ shape }], seed }));
  const results = cli(["physics", "native"], throws.join("\n") + "\n")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).value);
  assert.deepEqual(
    results.map((v) => v.faces),
    [[5], [6], [3]]
  );
  assert.deepEqual(results[1].replay.frames.at(-1), [4.30306, 0.3889, 0.315, -0.83789, 0.54584, 0, 0]);
  const rotation = results[2].replay.frames.at(-1).slice(3);
  assert(Math.abs(Math.hypot(...rotation) - 1) < 1e-13);
  assert.match(cli(["maintenance", "enable", "Taking a break"]), /enabled.*Taking a break/);
  assert.match(cli(["maintenance", "status"]), /enabled.*Taking a break/);
  assert.match(cli(["maintenance", "disable"]), /disabled/);
  for (const args of [
    ["accounts", "list"],
    ["maintenance", "status"],
    ["campaign", "--help"],
    ["themes", "--help"],
    ["systems", "--help"],
    ["tables", "import", "--help"]
  ])
    assert(cli(args).trim());
  if (!win && !runner) {
    const output = execFileSync(path.join(directory, name, launcher), ["--version"], {
      encoding: "utf8",
      cwd: directory
    });
    assert.equal(output.trim(), expectedVersion);
  }
  // A hard stop bypasses tempfile destructors. Only game startup can reclaim the files.
  if (!runner) {
    const scratch = await temporary("crash");
    const interrupted = await host(await address(scratch), executable);
    const incoming = path.join(scratch, "incoming");
    const exports = path.join(scratch, "exports");
    try {
      await writeFile(path.join(incoming, "request-Ab12xy"), "partial");
      const job = path.join(exports, "job-Xy42ab");
      await mkdir(job);
      await writeFile(path.join(job, "campaign.zip"), "partial");
      const editor = await host(await address(scratch), executable, { tables: true });
      try {
        assert.deepEqual(await readdir(incoming), ["request-Ab12xy"]);
        assert.deepEqual(await readdir(exports), ["job-Xy42ab"]);
      } finally {
        await editor.stop();
      }
    } finally {
      await interrupted.stop("SIGKILL");
    }
    const restarted = await host(await address(scratch), executable);
    try {
      assert.deepEqual(await readdir(incoming), []);
      assert.deepEqual(await readdir(exports), []);
    } finally {
      await restarted.stop();
    }
  }
  async function run(dir, binary, callback) {
    const editor = await address(dir);
    const b = await host(editor, binary, { runner, tables: true });
    try {
      const game = await address(dir);
      const a = await host(game, binary, {
        runner,
        explicitDataDir: true,
        env: { DEVILS_TABLES_PORT: String(editor.port) }
      });
      try {
        return await callback(game.base, editor.base);
      } finally {
        await a.stop();
      }
    } finally {
      await b.stop();
    }
  }
  const state = await run(dataDir, executable, async (base, editor) => {
    const state = await trial(base, editor);
    const management = await call(base, "/api/management", { headers: { cookie: state.cookie } });
    assert.deepEqual((await management.json()).build, { version, revision });
    assert.equal(state.link.command, "devils-toys tables");
    assert.equal(state.link.explicitDataDir, true);
    assert(!JSON.stringify(state.link).includes(path.basename(dataDir)));
    for (const asset of release.assets) {
      const m = asset.path.match(/^(client|tables-client)\/dist\/(.*)$/);
      if (!m) continue;
      const res = await call(m[1] === "client" ? base : editor, "/" + m[2]);
      if (m[2].endsWith(".wasm")) assert.match(res.headers.get("content-type"), /^application\/wasm/);
      const contents = new Uint8Array(await res.arrayBuffer());
      assert.equal(contents.length, asset.bytes, asset.path);
      assert.equal(digest(contents), asset.sha256, asset.path);
    }
    return state;
  });
  checkDb(dataDir);
  const restored = await temporary("restore");
  await cp(dataDir, restored, { recursive: true });
  await run(restored, executable, (base, editor) => verifySession(base, editor, state));
  checkDb(restored);
  for (let i = 0; i < 2; i++) cli(["migrate", "--data-dir", dataDir]);
  assert.match(cli(["accounts", "list"]), /SampleAdmin/);
  const next = randomBytes(20).toString("hex");
  cli(["accounts", "reset", state.username], next + "\n" + next + "\n");
  await run(dataDir, executable, async (base, editor) => {
    for (const service of [base, editor]) await call(service, "/api/me", { headers: { cookie: state.cookie } }, 401);
    const cookie = await login(base, state.username, next);
    await verifySession(base, editor, { ...state, cookie });
  });
  checkDb(dataDir);
  console.log(
    "Verified package, " +
      inventory.length +
      " assets, shared accounts, live roll, media, campaign, migration and restart."
  );
} finally {
  for (const dir of roots) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
