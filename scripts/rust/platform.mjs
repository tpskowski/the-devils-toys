// Packaging normally targets the build host. Opt-in cross builds require an
// explicit runner so we actually execute the packaged code before accepting
// its version and asset inventory. Invoke it directly, without shell expansion.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";

export const triple = process.env.DEVILS_TOYS_PACKAGE_TARGET || undefined;
export const runner = process.env.DEVILS_TOYS_PACKAGE_RUNNER || undefined;
assert.equal(Boolean(triple), Boolean(runner), "Supply a package target and runner together");
if (runner) assert(path.isAbsolute(runner), "Package runner must be an absolute path");

const cross = new Map([
  ["aarch64-unknown-linux-gnu", ["linux", "arm64"]],
  ["x86_64-pc-windows-gnu", ["windows", "x64"]]
]);
const native = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform;
if (triple) assert(cross.has(triple), "Unknown package target");
export const [platform, architecture] = triple ? cross.get(triple) : [native, process.arch];
export const execute = (binary, args) => (runner ? [runner, [binary, ...args]] : [binary, args]);

// Use Cargo's workspace version for the host. Installed systems have independent versions.
export function releaseIdentity() {
  const metadata = JSON.parse(
    execFileSync("cargo", ["metadata", "--locked", "--no-deps", "--format-version", "1"], { encoding: "utf8" })
  );
  const version = metadata.packages.find((pkg) => pkg.name === "devils-toys").version;
  let commit = process.env.DEVILS_TOYS_BUILD_COMMIT || null;
  let dirty = false;
  if (existsSync(".git")) {
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
    commit = git("rev-parse", "--verify", "HEAD");
    dirty = Boolean(git("status", "--porcelain", "--untracked-files=normal"));
  }
  if (commit) assert.match(commit, /^[0-9a-f]{40}$/, "Supply the full Git commit for an exported source tree");
  const revision = (commit || "unknown") + (dirty ? ".dirty" : "");
  const id = version + "-" + (commit?.slice(0, 12) || "unknown") + (dirty ? ".dirty" : "");
  const title = "devils-toys-" + id + "-experimental-" + platform + "-" + architecture;
  return { version, commit, dirty, revision, title, out: path.resolve("target", "package", id) };
}
