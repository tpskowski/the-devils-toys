// Optional developer build. No generated wasm-bindgen output is committed.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
const root = resolve("target");
const full = process.argv.includes("--rules");
const name = full ? "devils-rules" : "devils-tables";
const profile = full ? "release" : "browser";
const output = resolve(root, full ? "rules" : "editor");
const options = { encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: root } };
function run(command, args) {
  const result = spawnSync(command, args, { ...options, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const version = readFileSync("Cargo.lock", "utf8").match(/name = "wasm-bindgen"\s+version = "([^"]+)"/)?.[1];
const cli = spawnSync("wasm-bindgen", ["--version"], options);
if (!version || cli.stdout?.trim() !== "wasm-bindgen " + version) {
  throw Error(`Install the matching generator with cargo install --locked wasm-bindgen-cli --version ${version}`);
}
run("cargo", [
  "build",
  "--locked",
  "--profile",
  profile,
  "--target",
  "wasm32-unknown-unknown",
  "-p",
  name,
  ...(full ? [] : ["--features", "browser"])
]);
for (const kind of ["nodejs", "web"]) {
  run("wasm-bindgen", [
    resolve(root, "wasm32-unknown-unknown", profile, name.replaceAll("-", "_") + ".wasm"),
    "--target",
    kind,
    "--out-dir",
    resolve(output, kind)
  ]);
}
// The npm workspace defaults to modules. The Node test harness generated
// by wasm-bindgen uses require() and must stay isolated from that default.
writeFileSync(resolve(output, "nodejs", "package.json"), JSON.stringify({ type: "commonjs" }));
if (!full && process.argv.includes("--build")) {
  options.env.VITE_TABLES_WASM = "1";
  run(process.execPath, [process.env.npm_execpath, "run", "build", "-w", "tables-client"]);
}
