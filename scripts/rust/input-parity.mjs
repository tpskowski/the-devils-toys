// Compare the compiled, native schemas to Zod on successful and unsuccessful
// inputs. Exercise every discriminated variant and every reachable field.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { compileContracts, contracts } from "./reference/inputs.ts";
import { compileDefinitions } from "./reference/definitions.ts";
const bin = path.resolve(process.argv[2]);
const deck = 5;
const original = contracts(deck);
// Check all fields, even when the generated examples do not reach a branch.
// The reference interns shared objects. Rust builds the trees directly.
const { roots, definitions } = compileDefinitions();
function expand(value) {
  if (value?.type === "Ref") return expand(definitions[value.index]);
  if (Array.isArray(value)) return value.map(expand);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, expand(v)]));
  return value;
}
const { requests: shapes, documents } = JSON.parse(
  execFileSync(process.env.DEVILS_TEST_WIRE_BIN ?? path.resolve("target/debug/devils-contracts"), ["--shapes"], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024
  })
);
assert.deepEqual(shapes, JSON.parse(JSON.stringify(compileContracts())));
assert.deepEqual(documents, JSON.parse(JSON.stringify(expand(roots))));
const uuid = "b4c0be81-002e-4992-a3fd-3e7cfd880013";
const OMIT = Symbol("absent");
function example(shape) {
  switch (shape.type) {
    case "Unknown":
      return { nested: true };
    case "String": {
      const check = (k) => shape.checks.find((c) => c.kind === k);
      const s = check("regex")?.pattern;
      if (s) {
        const re = new RegExp(s.replace("(?i)", ""), "i");
        for (const v of ["2d6", "2", "test", "a".repeat(32), "a".repeat(43), "b".repeat(64)]) if (re.test(v)) return v;
        throw Error("No sample for " + s);
      }
      if (check("uuid")) return uuid;
      return "x".repeat(check("length")?.value ?? check("min")?.value ?? 1);
    }
    case "Number": {
      const c = shape.checks.find((c) => c.kind === "min");
      return c ? c.value + (c.inclusive ? 0 : 1) : 0;
    }
    case "Boolean":
      return true;
    case "Literal":
      return shape.value;
    case "Enum":
      return shape.values[0];
    case "Default":
      return shape.value;
    case "Optional":
      return example(shape.inner);
    case "Union":
      return example(shape.options[0]);
    case "DiscriminatedUnion":
      return example(shape.options[0][1]);
    case "Object":
      return Object.fromEntries(shape.fields.map(([key, s]) => [key, example(s)]));
    case "Array":
      return Array.from({ length: shape.exact ?? shape.min ?? 1 }, () => example(shape.inner));
    case "Record":
      return { [example(shape.key)]: example(shape.value) };
    case "Effects":
      return shape.name === "attributes" ? { ...example(shape.inner), crime: 5 } : example(shape.inner);
    case "Nullable":
    case "Catch":
      return example(shape.inner);
    default:
      throw Error(shape.type);
  }
}
function* variations(s) {
  yield null;
  switch (s.type) {
    case "Optional":
    case "Default":
    case "Nullable":
    case "Effects":
    case "Catch":
      yield* variations(s.inner);
      return;
    case "Enum":
      yield* s.values;
      yield "wrong";
      yield 4;
      return;
    case "String":
      yield* [
        "",
        "a",
        "  \t\r",
        "\ufeffβ𐍈  \n",
        "\u0085",
        "á".repeat(161),
        "🌐".repeat(90),
        uuid,
        "bad-guid",
        "1D20",
        "12d6-2",
        "3د2",
        42,
        []
      ];
      return;
    case "Number":
      yield* [-101, -1, 0, 1.2, 1, 2, 4, 5, 7, 11, 21, 99, Number.MAX_SAFE_INTEGER + 1, true, "2"];
      return;
    case "Boolean":
      yield* [false, 1];
      return;
    case "Literal":
      yield* [1, false, "bad"];
      return;
    case "Array": {
      const v = example(s);
      yield {};
      yield [];
      yield [v[0], null];
      if (s.deck) yield Array(deck + 1).fill(v[0]);
      if (s.max && s.max <= 100) yield Array(s.max + 1).fill(v[0]);
      for (const variant of variations(s.inner)) yield [variant, ...v.slice(1)];
      return;
    }
    case "Record": {
      yield [];
      yield {};
      yield JSON.parse('{"__proto__":{},"constructor":"x"}');
      yield { "": example(s.value) };
      for (const variant of variations(s.value)) yield { [example(s.key)]: variant };
      return;
    }
    case "DiscriminatedUnion":
      yield { [s.key]: "bad" };
      for (const [, option] of s.options) {
        yield example(option);
        yield* variations(option);
      }
      return;
    case "Union":
      for (const opt of s.options) {
        yield example(opt);
        yield* variations(opt);
      }
      return;
    case "Object": {
      const seed = example(s);
      yield {};
      yield [];
      yield { ...seed, surprise: true, mystery: "field" };
      for (const [k, inner] of s.fields) {
        for (const v of [OMIT, ...variations(inner)]) {
          const next = { ...seed, [k]: v };
          if (v === OMIT) delete next[k];
          yield next;
        }
      }
      return;
    }
  }
}
let passed = 0,
  rejected = 0,
  success = 0;
for (const [name, schema] of Object.entries(shapes)) {
  const cases = new Set();
  for (const value of [example(schema), ...variations(schema)]) cases.add(JSON.stringify(value));
  if (name === "character") cases.add(JSON.stringify({ name: "A", sheet: { a: "🌍".repeat(125000) } }));
  if (name === "group") cases.add(JSON.stringify({ state: { x: "a".repeat(250000) } }));
  const docs = [...cases].map((v) => JSON.parse(v));
  const inputs = docs.map((value) => JSON.stringify(["input." + name, [value, deck]]) + "\n").join("");
  const run = spawnSync(bin, ["rules"], { input: inputs, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const replies = run.stdout
    .trimEnd()
    .split("\n")
    .map((v) => JSON.parse(v));
  assert.equal(replies.length, docs.length);
  let good = 0;
  for (let i = 0; i < docs.length; i++) {
    const parsed = original[name].safeParse(docs[i]);
    const expected = parsed.success ? { value: parsed.data } : { error: parsed.error.issues[0].message };
    const actual = replies[i];
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      console.log(name, JSON.stringify(docs[i]).slice(0, 360));
      assert.deepEqual(actual, expected);
      assert.fail("Object property order changed");
    }
    if (!parsed.success) rejected++;
    else good++;
    passed++;
  }
  assert(good > 0, "No successful parse for " + name);
  success += good;
}
console.log(
  "Compared",
  passed,
  "inputs in",
  Object.keys(shapes).length,
  "contracts including",
  success,
  "accepted and",
  rejected,
  "rejected."
);
