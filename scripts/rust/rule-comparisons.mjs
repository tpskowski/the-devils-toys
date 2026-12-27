import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import path from "node:path";
export const [binary, ...inputs] = process.argv.slice(2);
const wasm = process.env.DEVILS_TEST_WASM
  ? (await import(pathToFileURL(path.resolve(process.env.DEVILS_TEST_WASM)))).rule
  : null;
const child = spawn(binary, ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const closed = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let checks = 0,
  errors = 0,
  failures = 0;
function call(fn) {
  try {
    return { value: JSON.parse(JSON.stringify(fn() ?? null)) };
  } catch (e) {
    return { error: e.message ?? String(e) };
  }
}
function diff(a, b, i = 0) {
  if (i === 6 || !a || !b || typeof a !== "object" || typeof b !== "object") return "";
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!isDeepStrictEqual(a[key], b[key]))
      return "." + (/^[0-9]+$/.test(key) || i < 3 ? key : "*") + diff(a[key], b[key], i + 1);
  }
  return "";
}
export const check = (op, args, fn) => compareRule("dcc." + op, args, fn);
export async function compareRule(op, args, fn) {
  const expected = call(fn);
  child.stdin.write(JSON.stringify([op, args]) + "\n");
  const line = await lines.next();
  if (line.done) throw new Error("Rules process stopped early");
  const native = JSON.parse(line.value);
  const web = wasm ? call(() => JSON.parse(wasm(op, JSON.stringify(args)))) : expected;
  checks++;
  if (expected.error) errors++;
  if (!isDeepStrictEqual(native, expected) || !isDeepStrictEqual(web, expected)) {
    failures++;
    if (failures <= 16)
      console.error(
        "Mismatch",
        checks,
        op,
        expected.error ? "failure" : "success",
        "native",
        diff(expected, native),
        "web",
        diff(expected, web)
      );
  }
  return expected.value;
}

export function end() {
  child.stdin.end();
}
export async function summary(name) {
  const [code] = await closed;
  if (code || failures) throw new Error(failures + " " + name + " comparisons failed");
  console.log("Matched", checks, name, "results with", errors, "expected errors.");
}
