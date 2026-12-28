// Run a trusted checkout's original Playwright specs on either host. Only
// the service launcher and its test fixtures come from this branch. The
// previous service pair for maintenance must follow the selected host too.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
assert(process.env.DEVILS_TEST_REFERENCE_ROOT, "Set DEVILS_TEST_REFERENCE_ROOT to a trusted, built Git checkout");
const reference = path.resolve(process.env.DEVILS_TEST_REFERENCE_ROOT);
const host = process.argv[2];
assert(host && (host === "node" || !host.startsWith("-")), "Supply node or a path to the native host");
const env = { ...process.env, DEVILS_TEST_REFERENCE_ROOT: reference };
delete env.DEVILS_TEST_PREVIOUS_CLIENT;
delete env.DEVILS_TEST_GAME_BIN;
delete env.DEVILS_TEST_TABLES_BIN;
if (host !== "node") {
  env.DEVILS_TEST_PREVIOUS_CLIENT = reference;
  env.DEVILS_TEST_GAME_BIN = env.DEVILS_TEST_TABLES_BIN = path.resolve(host);
}
const git = (...args) => execFileSync("git", ["-C", reference, ...args]);
const commit = git("rev-parse", "HEAD").toString().trim();
const files = git("ls-tree", "-r", "--name-only", "-z", commit, "--", "e2e").toString().split("\0").filter(Boolean);
assert(files.length && files.every((file) => file.startsWith("e2e/") && file.endsWith(".ts")));
await mkdir("target", { recursive: true });
const dir = await mkdtemp(path.resolve("target/reference-specs-"));
try {
  // Read the committed bytes, even if another test run changed the checkout.
  for (const file of files) {
    const dest = path.join(dir, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, git("show", commit + ":" + file));
  }
  for (const rel of ["shared/src", "client/src/group-rows.ts"]) {
    await cp(path.join(reference, rel), path.join(dir, rel), { recursive: true });
  }
  await mkdir(path.join(dir, "scripts"));
  await writeFile(
    path.join(dir, "scripts/harness.mjs"),
    'export { FIXTURE_SYSTEM, MINIMAL_SYSTEM, bundleSystemRepo } from "../../../scripts/harness.mjs";\n' +
      'export { runBrowserSmoke as runSmoke } from "../../../scripts/rust/previous-client.mjs";\n'
  );
  const config = path.join(dir, "playwright.config.ts");
  await writeFile(
    config,
    'import base from "../../playwright.config";\n' +
      "export default { ...base, webServer: base.webServer.map(s => ({ cwd: process.cwd(), ...s })) };\n"
  );
  const output = path.resolve("target", host === "node" ? "reference-node-results" : "reference-rust-results");
  console.log("Running", files.length, "original test files at", commit, "on", host === "node" ? "Node" : "Rust");
  const args = ["test", "--config", config, "--output", output, "--reporter=list", "--timeout=90000"];
  if (process.argv.includes("--list")) args.push("--list");
  const child = spawnSync(process.execPath, [require.resolve("@playwright/test/cli"), ...args], {
    env,
    stdio: "inherit"
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
