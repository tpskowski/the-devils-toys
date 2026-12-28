// Recheck every recorded throw on a separate build. Use the fast native
// run for timing. This program only checks reproducibility, including all
// poses, and can resume an emulated run at a completed batch boundary.
// node scripts/rust/physics-replay.mjs BINARY BASELINE.json CORPUS.json [--runner=...] [--cache=...] [--jobs=1]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const {
  values: { runner, cache, jobs: workers },
  positionals
} = parseArgs({
  allowPositionals: true,
  options: { runner: { type: "string" }, cache: { type: "string" }, jobs: { type: "string", default: "1" } }
});
const jobs = Number(workers);
assert(Number.isInteger(jobs) && jobs >= 1 && jobs <= 4, "Use one to four replay processes");
assert.equal(positionals.length, 3, "Provide an executable, a physics report and its --corpus output");
const [binary, baseline, source] = positionals.map((p) => path.resolve(p));
const sha = (value) => createHash("sha256").update(value).digest("hex");
const report = JSON.parse(readFileSync(baseline));
const bytes = readFileSync(source);
assert.equal(sha(bytes), report.corpusSha256, "Wrong physics input file");
assert(report.samples === 16 || report.pass === true, "Full reference checks must pass first");
const tests = JSON.parse(bytes);
const tallies = [...Object.values(report.shapes), ...Object.values(report.scenarios)].map((r) => r.native);
const total =
  Object.keys(report.shapes).length * report.samples +
  Object.values(report.scenarios).reduce((a, r) => a + r.native.n, 0);
assert.equal(tests.length, total);
const binarySha256 = sha(readFileSync(binary));
const block = 64;
const key = sha(JSON.stringify([block, binarySha256, report.corpusSha256, runner ? sha(readFileSync(runner)) : null]));
const directory = cache && path.resolve(cache, key);
if (directory) mkdirSync(directory, { recursive: true });

const pending = [];
let resumed = 0;
for (let first = 0; first < tests.length; first += block) {
  const batch = tests.slice(first, first + block);
  const evidence = directory && path.join(directory, first + ".sha256");
  if (evidence && existsSync(evidence)) {
    const expected = batch.map((t) => t.digest).join("\n") + "\n";
    assert.equal(readFileSync(evidence, "utf8"), expected, "Stored replay results differ at trial " + first);
    resumed += batch.length;
  } else pending.push({ first, batch, evidence });
}
let matched = resumed;
let failed = false;
// Every process receives the original inputs including explicit seeds and
// held poses. Work distribution cannot change the next launch.
async function replay() {
  const child = spawn(runner || binary, [...(runner ? [binary] : []), "physics", "native"], {
    stdio: ["pipe", "pipe", "inherit"]
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  try {
    await once(child, "spawn");
    const responses = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    while (pending.length && !failed) {
      const { first, batch, evidence } = pending.shift();
      const digests = [];
      for (const { args, digest } of batch) {
        if (failed) return;
        child.stdin.write(JSON.stringify(args) + "\n");
        const answer = await responses.next();
        assert(!answer.done, "Peer stopped before returning a result");
        const { value, error } = JSON.parse(answer.value);
        const actual = sha(JSON.stringify([args.seed, value ?? error]) + "\n");
        assert.equal(actual, digest, "Replay changed at trial " + (first + digests.length) + ", seed " + args.seed);
        digests.push(actual);
      }
      if (evidence) {
        const tmp = evidence + "." + randomUUID() + ".part";
        writeFileSync(tmp, digests.join("\n") + "\n", { flag: "wx" });
        renameSync(tmp, evidence);
      }
      matched += batch.length;
      console.error("Matched", matched, "of", total, "throws.");
    }
    child.stdin.end();
    assert.equal(await closed, 0);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
const results = await Promise.allSettled(Array.from({ length: Math.min(jobs, pending.length) }, replay));
for (const r of results) if (r.status === "rejected") throw r.reason;
assert.equal(matched, total);
console.log(
  JSON.stringify(
    {
      referenceSha256: report.binarySha256,
      binarySha256,
      corpusSha256: report.corpusSha256,
      posesSha256: report.posesSha256,
      trials: total,
      verifiedFaces: tallies.reduce((a, r) => a + r.verified, 0),
      unsettled: tallies.reduce((a, r) => a + r.failures, 0),
      resumed,
      jobs,
      matched
    },
    null,
    2
  )
);
