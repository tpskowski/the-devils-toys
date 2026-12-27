// node --import tsx scripts/rust/dice-parity.mjs target/release/devils-toys
// Only deterministic draws. No database, browser or network is required.
import * as js from "../../server/src/dice.ts";
import { SUPPORTED_DIE_SIDES } from "../../shared/src/roll-tables.ts";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";

const library = process.env.DEVILS_TEST_WASM;
const wasm = library && (await import(pathToFileURL(path.resolve(library)))).rule;
const binary = spawn(process.argv[2], ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const finished = once(binary, "close");
const lines = createInterface({ input: binary.stdout })[Symbol.asyncIterator]();
let tests = 0;
async function verify(name, args, expected) {
  const op = "dice." + name;
  let result;
  try {
    result = { value: JSON.parse(JSON.stringify(expected() ?? null)) };
  } catch (e) {
    result = { error: e.message };
  }
  binary.stdin.write(JSON.stringify([op, args]) + "\n");
  const line = await lines.next();
  if (line.done) throw Error("Rust dice process stopped");
  const native = JSON.parse(line.value);
  assert.deepEqual(native, result, op + " case " + tests + " " + JSON.stringify(args).slice(0, 76));
  if (wasm) {
    let reply;
    try {
      reply = { value: JSON.parse(wasm(op, JSON.stringify(args))) };
    } catch (e) {
      reply = { error: String(e) };
    }
    assert.deepEqual(reply, result, "WASM " + op + " case " + tests);
  }
  tests++;
  return result.value;
}
let seed = 0x24ad7;
const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
try {
  for (const sides of SUPPORTED_DIE_SIDES) {
    for (const [count, selector] of [
      [1, ""],
      [4, "kh"],
      [4, "kl2"],
      [8, "dl1"],
      [8, "dh5"],
      [20, "kh20"]
    ]) {
      for (const mod of ["", "+0", "-03", "+999"]) {
        const expression = " " + count + " D" + sides + selector + " " + mod + " ";
        const draws = Array.from({ length: 40 }, (_, i) => (i < 4 ? [0, 0, 0.9999999, 0.9999999][i] : random()));
        let k = 0;
        const rolled = await verify("roll", [expression, draws], () => js.rollDice(expression, () => draws[k++]));
        await verify("count", [expression], () => k);
        await verify("faces", [expression, rolled.dice.map((d) => d.face)], () => rolled);
        if (mod === "-03")
          for (const mode of ["separate", "kh1", "kl1", "dh1", "dl1"]) {
            await verify("free", [rolled, mode], () => {
              const v = structuredClone(rolled);
              js.applyFreeRollResult(v, mode);
              return v;
            });
          }
      }
    }
  }
  for (const expr of [
    "d20",
    "3d00",
    "d%10",
    "d%",
    "d100",
    "d00",
    "d%10+2",
    "12d%10",
    "d20kh",
    "2d3kl0",
    "2d3dl2",
    "3d4kh4",
    "0d6",
    "d66kl2",
    "21d6",
    "d6+1000",
    "100d20",
    "d02",
    "d17",
    "",
    " d 4 ",
    "2d4\n+2",
    "1d20-0",
    "2d44dl1"
  ]) {
    await verify("prepare", [expr], () => js.rollDice(expr, () => 0));
  }
  for (const expr of ["/r d4", "/ROLL 2d12 kl1", " /Roll  d% ", "/r", "/r\n3d10", "/r d6\n+2", "attack", "/r💡"]) {
    await verify("command", [expr], () => js.parseRollCommand(expr));
  }
  for (const values of [
    [-1, -1, 0, 1, 2, 2],
    [0, 1, 0, 1],
    [0, 0, 0, 2, -1, 4, 5, 4]
  ]) {
    const die = { id: "risk", name: "Risk", shape: values.length, values };
    for (const n of [0, 1, 5, 20, 21]) {
      const draws = Array.from({ length: n }, random);
      let k = 0;
      const result = await verify("custom", ["example", die, n, draws], () =>
        js.rollCustomDie("example", die, n, () => draws[k++])
      );
      if (result) await verify("customFaces", ["example", die, n, result.dice.map((d) => d.face)], () => result);
    }
  }
  for (let sample = 0; sample < 120; sample++) {
    const pool = Array.from({ length: sample % 21 }, () => 1 + Math.floor(random() * 6));
    const prior = js.evaluateMatchingPool(pool.slice(0, 5));
    const matched = await verify("match", [pool], () => js.evaluateMatchingPool(pool));
    await verify("keep", [pool, matched], () => js.keepMatchedDice(pool, matched));
    await verify("moves", [pool, matched], () => js.matchingRollMoves(pool, matched));
    for (const move of ["free-reroll", "reroll", "all-in"]) {
      const r = await verify("resolve", [prior, pool, move, 1], () => js.resolveMatchingRoll(prior, pool, move, 1));
      await verify("moves", [pool, r, move, r.improved], () => js.matchingRollMoves(pool, r, move, r.improved));
    }
  }
  const labels = { success: "OK", failure: "Miss" };
  for (const success of ["equal-or-under", "equal-or-over"]) {
    const rules = {
      save: {
        sides: 20,
        automaticSuccess: 1,
        automaticFailure: 20,
        success,
        outcomes: { normal: labels, bad: { success: "Weak", failure: "Loss" } },
        automaticLabels: { success: "Best", failure: "Worst" }
      }
    };
    for (let face = 0; face <= 21; face++)
      for (const target of [0, 1, 10, 20, 21])
        for (const pos of ["bad", "normal", "good"]) {
          await verify("save", [face, target, pos, rules], () => js.evaluateSave(face, target, pos, rules));
        }
  }
  for (let d = 0; d <= 31; d++) {
    await verify("advance", [d, 5, 6], () => js.advanceRating(d, 5, 6));
    await verify("check", [12, d], () => js.evaluateCheck(12, d));
    for (const mode of ["active", "open"])
      for (const best of ["lower", "higher"]) {
        const a = { passed: d % 2 == 0, total: d },
          b = { passed: d % 3 > 0, total: 10 };
        await verify("opposed", [a, b, mode, best], () => js.opposedWinner(a, b, mode, best));
      }
  }
} finally {
  binary.stdin.end();
  assert.equal((await finished)[0], 0);
}
console.log("Matched", tests, "deterministic dice cases in TypeScript, Rust" + (wasm ? " and WASM." : "."));
