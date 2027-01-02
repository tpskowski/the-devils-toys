// Run from the root with the README workspace install, the locked Rust workspace and (for the
// accelerated editor) the matching wasm-bindgen CLI. Production needs
// only the executable, its notices and a writable data directory.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import assert from "node:assert/strict";
import { assets } from "./assets.mjs";
import { notices } from "./notices.mjs";
import { triple, platform, architecture, execute, releaseIdentity } from "./platform.mjs";

const flag = (name) => process.argv.includes("--" + name);
const options = ["--no-wasm", "--reuse-clients", "--build-only", "--stage-only"];
for (const arg of process.argv.slice(2)) if (!options.includes(arg)) throw Error("Unknown option " + arg);
if (flag("stage-only") && flag("build-only")) throw Error("Choose either a staged directory or a binary");
if (triple && flag("stage-only")) throw Error("Container builds use the builder platform");
if (!triple && process.env.CARGO_BUILD_TARGET)
  throw Error("Unset CARGO_BUILD_TARGET or set the package target and runner");
const wasm = !flag("no-wasm");
const root = process.cwd();
const portraits = "client/src/assets/local-portraits";
if (
  !flag("build-only") &&
  fs.existsSync(portraits) &&
  fs.readdirSync(portraits, { recursive: true, withFileTypes: true }).some((file) => file.name.endsWith(".webp"))
)
  throw Error("Build public releases in a clean checkout without local system portraits.");
const target = path.resolve("target");
const { version, commit, dirty, revision, title, out } = releaseIdentity();
const env = {
  ...process.env,
  CARGO_TARGET_DIR: target,
  DEVILS_TOYS_BUILD_REVISION: revision,
  DEVILS_TOYS_PACKAGE: flag("build-only") ? "local" : "1",
  VITE_TABLES_WASM: wasm ? "1" : "0"
};
const run = (command, argv) =>
  execFileSync(command, argv, {
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"]
  });
const npm = (...args) =>
  execFileSync(process.execPath, [process.env.npm_execpath, "run", ...args], { env, stdio: "inherit" });
const read = (p) => fs.readFileSync(p, "utf8");
const digest = (data) => createHash("sha256").update(data).digest("hex");
if (!flag("reuse-clients")) {
  npm("build", "-w", "client");
  if (wasm) npm("rust:editor");
  else npm("build", "-w", "tables-client");
}
const paths = assets(root, true, { distribution: !flag("build-only") });
assert.equal(
  paths.some((n) => n.endsWith(".wasm")),
  wasm,
  "Rebuild the editor for the selected WASM option"
);
const messages = run("cargo", [
  "build",
  "--locked",
  ...(triple ? ["--target", triple] : []),
  "--release",
  "-p",
  "devils-toys",
  "--message-format=json-render-diagnostics"
])
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
const artifact = messages.find(
  (m) => m.reason === "compiler-artifact" && m.target.name === "devils-toys" && m.executable
);
const compiled = messages.find((m) => m.reason === "build-script-executed" && m.package_id === artifact.package_id);
assert(compiled?.out_dir && artifact?.executable, "Missing native build outputs");
const binary = artifact.executable;
const bin = path.basename(binary);
assert.equal(run(...execute(binary, ["--version"])).trim(), `devils-toys ${version}+${revision}`);
const inventory = JSON.parse(run(...execute(binary, ["assets"])));
assert.deepEqual(
  inventory.map((item) => item.path),
  paths,
  "A bundled asset is missing or unexpected"
);
for (const item of inventory) assert.equal(digest(fs.readFileSync(item.path)), item.sha256, item.path);
console.log("Verified " + inventory.length + " embedded files in " + binary);
if (!flag("build-only")) {
  const adapters = JSON.parse(read(path.join(compiled.out_dir, "packages.json")));
  const launcher = platform === "windows" ? "run-rust.ps1" : "run-rust.sh";
  const bytes = fs.readFileSync(binary);
  const release = {
    name: title,
    version,
    commit,
    dirty,
    platform,
    architecture,
    crossTarget: triple,
    wasm,
    rustc: run("rustc", ["--version"]).trim(),
    node: process.version,
    sha256: digest(bytes),
    dependencyLocks: Object.fromEntries(
      ["Cargo.lock", "package-lock.json"].map((name) => [name, digest(fs.readFileSync(name))])
    ),
    assets: inventory
  };
  const contents = {
    [bin]: bytes,
    [launcher]: read("utils/" + launcher),
    LICENSE: read("LICENSE"),
    "NOTICE.md": read("NOTICE.md"),
    "credits.md": read("credits.md"),
    "START-HERE.md": read("docs/rust-host.md"),
    "release.json": JSON.stringify(release, null, 2) + "\n",
    ...notices(adapters, wasm, triple)
  };
  const mode = (name) => (name === bin || name === "run-rust.sh" ? 0o755 : 0o644);
  if (flag("stage-only")) {
    // The container copies only files created by this invocation. Never
    // merge a staging directory with old output or local files.
    const stage = path.join(target, "runtime");
    fs.mkdirSync(stage);
    for (const [name, content] of Object.entries(contents)) {
      const file = path.join(stage, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, { flag: "wx" });
      if (process.platform !== "win32") fs.chmodSync(file, mode(name));
    }
    console.log("Staged " + stage);
  } else {
    const mtime = new Date(2000, 0, 1);
    const zip = {};
    for (const [name, content] of Object.entries(contents)) {
      zip[title + "/" + name] = [Buffer.from(content), { mtime, os: 3, attrs: (0o100000 + mode(name)) * 65536 }];
    }
    const bundle = zipSync(zip, { level: 6 });
    const file = title + ".zip";
    fs.mkdirSync(out, { recursive: true });
    const staging = fs.mkdtempSync(path.join(out, "creating-"));
    try {
      fs.writeFileSync(path.join(staging, file), bundle);
      fs.writeFileSync(path.join(staging, file + ".sha256"), digest(bundle) + "  " + file + "\n");
      for (const name of [file, file + ".sha256"]) fs.renameSync(path.join(staging, name), path.join(out, name));
      // Only include this revision's artifacts, and never bless a modified sibling ZIP.
      const checksums = fs
        .readdirSync(out)
        .filter((entry) => entry.endsWith(".zip"))
        .sort()
        .map((entry) => {
          const line = digest(fs.readFileSync(path.join(out, entry))) + "  " + entry + "\n";
          assert.equal(read(path.join(out, entry + ".sha256")), line, "Checksum mismatch for " + entry);
          return line;
        });
      const summary = "package-checksums.txt";
      fs.writeFileSync(path.join(staging, summary), checksums.join(""));
      fs.renameSync(path.join(staging, summary), path.join(out, summary));
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
    console.log("Packed " + path.join(out, file) + " (" + bundle.byteLength + " bytes)");
  }
}
