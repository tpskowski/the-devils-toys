// Reproducible browser comparison using the same TypeScript implementation
// the editor falls back to. Only generated sets are measured. No live server.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const dir = resolve(process.argv[2] || "target/editor/web");
const quick = process.argv.includes("--quick");
const script = await build({
  stdin: {
    contents:
      'export {parseRollTables} from "./shared/src/index.ts";export {applyTableEdit} from "./tables-client/src/tables.ts";',
    resolveDir: process.cwd()
  },
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "api",
  minify: true,
  write: false
});
const files = {
  "/": ["text/html", Buffer.from('<!doctype html><meta charset=utf-8><script src="/browser.js"></script>')],
  "/browser.js": ["text/javascript", script.outputFiles[0].contents],
  "/devils_tables.js": ["text/javascript", await readFile(join(dir, "devils_tables.js"))],
  "/devils_tables_bg.wasm": ["application/wasm", await readFile(join(dir, "devils_tables_bg.wasm"))]
};
const server = createServer((req, res) => {
  const file = files[req.url];
  if (!file) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "content-type": file[0],
    "cache-control": "no-store",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-embedder-policy": "require-corp"
  });
  res.end(file[1]);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const bytes = Object.fromEntries(
  Object.entries(files)
    .filter(([path]) => path.startsWith("/devils"))
    .map(([path, [, buf]]) => [path.slice(1), { raw: buf.length, gzip: gzipSync(buf, { level: 9 }).length }])
);
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROME_PATH });
  const result = {
    browser: browser.version(),
    bytes,
    unit: "milliseconds",
    samples: quick ? 12 : 120,
    cold: [],
    sets: []
  };
  for (let sample = 0; sample < (quick ? 1 : 6); sample++) {
    const page = await browser.newPage();
    await page.goto(origin);
    const cold = await page.evaluate(async () => {
      const t = performance.now();
      globalThis.engine = await import("/devils_tables.js");
      await engine.default();
      const loaded = performance.now();
      const first = engine.parseTables("### Example\n| d6 | Result |\n| --- | --- |\n| 1-6 | Example |");
      if (JSON.parse(first).length !== 1) throw Error("Unexpected parse");
      return { load: loaded - t, firstParse: performance.now() - loaded };
    });
    result.cold.push(cold);
    if (sample === 0) {
      for (const count of [8, 280]) {
        result.sets.push(
          await page.evaluate(
            ({ count, samples }) => {
              const source = Array.from({ length: count }, (_, i) => {
                const rows = Array.from(
                  { length: 6 },
                  (_, j) =>
                    "| " +
                    (j + 1) +
                    " | Result " +
                    j +
                    " — " +
                    i +
                    (j === 3 && i > 0 ? " <!-- next-table: event-" + (i - 1) + " -->" : "") +
                    " |"
                ).join("\n");
                return (
                  "### Event " +
                  i +
                  "\n\nNotes should survive.\n\n<!-- tags: gear -->\n| d6 | Result |\n| --- | --- |\n" +
                  rows +
                  "\n"
                );
              }).join("\n");
              const tables = api.parseRollTables(source);
              if (tables.length !== count) throw Error("Fixture did not parse.");
              const t = tables[Math.floor(count / 2)];
              const edit = { ...t, name: "Other event" };
              const input = {
                parse: [() => api.parseRollTables(source), () => JSON.parse(engine.parseTables(source))],
                edit: [
                  () => api.applyTableEdit(source, t.id, edit),
                  () => engine.applyTableEdit(source, t.id, JSON.stringify(edit))
                ]
              };
              if (input.edit[0]() !== input.edit[1]()) throw Error("Link repair changed the document");
              function stats(values) {
                const times = values.sort((a, b) => a - b);
                const percentile = (p) => +times[Math.ceil(p * times.length) - 1].toFixed(3);
                return { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) };
              }
              const summary = { count, rows: count * 6, utf8: new TextEncoder().encode(source).length };
              for (const [key, pair] of Object.entries(input)) {
                const samplesByEngine = [[], []];
                for (let i = -12; i < samples; i++) {
                  for (const index of i % 2 ? [1, 0] : [0, 1]) {
                    const start = performance.now();
                    const output = pair[index]();
                    const elapsed = performance.now() - start;
                    if (!output.length) throw Error("Missing output");
                    if (i >= 0) samplesByEngine[index].push(elapsed);
                  }
                }
                summary[key] = { typescript: stats(samplesByEngine[0]), wasm: stats(samplesByEngine[1]) };
              }
              return summary;
            },
            { count, samples: result.samples }
          )
        );
      }
    }
    await page.close();
  }
  console.log(JSON.stringify(result, (_k, v) => (typeof v === "number" ? Number(v.toFixed(3)) : v), 2));
} finally {
  await browser?.close();
  server.close();
}
