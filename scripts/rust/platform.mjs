// Packaging normally targets the build host. Opt-in cross builds require an
// explicit runner so we actually execute the packaged code before accepting
// its version and asset inventory. Invoke it directly, without shell expansion.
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
