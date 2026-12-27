// Optional route observation for the disposable smoke harness. Persist only
// static route patterns from the manifest, status codes and test filenames.
// A 2xx response demonstrates execution, not full semantic equivalence.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const load = (file) => JSON.parse(readFileSync(file, "utf8"));
const registered = (dir) => path.join(dir, "registrations.json");
const origins = new Map();
let coverage;
function start(dir) {
  const script = path.basename(process.argv[1]);
  assert(/^[a-zA-Z0-9-]+\.mjs$/.test(script));
  const map = load(registered(dir));
  const patterns = {};
  const samples = new Map();
  for (const [name, group] of Object.entries(map)) {
    patterns[name] = group.map((route) => {
      const [method, pathname] = route.split(" ");
      const pattern = pathname
        .split("/")
        .map((part) => (part.startsWith(":") ? "[^/]+" : part.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, "\\$&")))
        .join("/");
      return { method, route, test: new RegExp("^" + pattern + "/?$", "i") };
    });
  }
  const fetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const address = new URL(input instanceof Request ? input.url : input);
    const host = origins.get(address.origin);
    const response = await fetch(input, init);
    if (host) {
      const method = (init?.method ?? input.method ?? "GET").toUpperCase();
      const entry = patterns[host.service].find((p) => p.method === method && p.test.test(address.pathname));
      if (entry) {
        const key = [host.service, host.mode, entry.route, response.status].join("\t");
        samples.set(key, (samples.get(key) ?? 0) + 1);
      }
    }
    return response;
  };
  process.once("exit", (code) => {
    if (code !== 0 || !samples.size) return;
    const rows = [...samples].map(([key, n]) => [...key.split("\t"), n]);
    writeFileSync(path.join(dir, randomUUID() + ".observed.json"), JSON.stringify({ script, rows }), { flag: "wx" });
  });
  return true;
}
export function observeOrigin(base, executable, tables) {
  const dir = process.env.DEVILS_TEST_COVERAGE_DIR;
  if (!dir) return;
  coverage ??= start(dir);
  origins.set(new URL(base).origin, { service: tables ? "editor" : "game", mode: executable ? "rust" : "node" });
}

function initialize(dir, executable) {
  const data = {};
  for (const [name, args] of [
    ["game", []],
    ["editor", ["--tables"]]
  ]) {
    const raw = JSON.parse(execFileSync(path.resolve(executable), ["routes", ...args], { encoding: "utf8" }));
    data[name] = [...new Set(raw.map((r) => r.method + " " + r.path))];
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(registered(dir), JSON.stringify(data), { flag: "wx" });
}
function summarize(dir, out) {
  const map = load(registered(dir));
  const groups = { game: new Map(), editor: new Map() };
  for (const [name, routes] of Object.entries(map)) {
    for (const route of routes)
      groups[name].set(route, {
        node: {},
        rust: {},
        serverErrors: new Map(),
        tests: new Set(),
        success: { node: new Set(), rust: new Set() }
      });
  }
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".observed.json"))) {
    const { script, rows } = load(path.join(dir, file));
    for (const [service, mode, route, status, n] of rows) {
      const r = groups[service].get(route);
      r.tests.add(script);
      if (status.startsWith("2")) r.success[mode].add(script);
      r[mode][status] = (r[mode][status] ?? 0) + n;
      // Retain the cause of deliberate failures and make an unexpected 5xx
      // traceable after the temporary data and individual hit files are gone.
      if (status.startsWith("5")) {
        const key = [mode, status, script].join(" ");
        r.serverErrors.set(key, (r.serverErrors.get(key) ?? 0) + n);
      }
    }
  }
  const report = {};
  for (const [name, items] of Object.entries(groups)) {
    const all = [...items];
    const total = all.length;
    const success = (r, k) => Object.keys(r[k]).some((s) => Number(s) >= 200 && Number(s) < 300);
    const both = all.filter(([, r]) => success(r, "node") && success(r, "rust")).length;
    for (const host of ["node", "rust"]) {
      const seen = all.filter(([, r]) => Object.keys(r[host]).length > 0).length;
      const ok = all.filter(([, r]) => success(r, host)).length;
      const denied = all.filter(([, r]) =>
        Object.keys(r[host]).some((s) => Number(s) >= 400 && Number(s) < 500)
      ).length;
      console.log(name, host, { total, seen, ok, denied, both });
    }
    report[name] = all.map(([route, { node, rust, serverErrors, tests, success }]) => ({
      route,
      node,
      rust,
      ...(serverErrors.size
        ? {
            serverErrors: [...serverErrors].sort().map(([key, count]) => {
              const [host, status, test] = key.split(" ");
              return { host, status: Number(status), test, count };
            })
          }
        : {}),
      pairedTests: [...success.node].filter((file) => success.rust.has(file)).sort(),
      tests: [...tests].sort()
    }));
  }
  writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [command, dir, file] = process.argv.slice(2);
  if (command === "init") initialize(dir, file);
  else if (command === "report") summarize(dir, file);
  else throw Error("Use init DIR BINARY or report DIR OUTPUT");
}
