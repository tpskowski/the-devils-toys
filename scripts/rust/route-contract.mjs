// Read the actual Express registrations in order. Never bind a port or
// load a developer database. Use node --import tsx after npm ci.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { Server } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const native = path.resolve(process.argv[2]);
const reference = path.resolve(process.argv[3] ?? ".", "server/src");
const express = createRequire(path.join(reference, "index.js"))("express");
const dataDir = mkdtempSync(path.join(tmpdir(), "devils-routes-"));
process.env.DEVILS_TOYS_DATA_DIR = dataDir;
process.env.DEVILS_TOYS_SYSTEM_CATALOG_URL = "";
const mounts = new WeakMap();
const use = express.Router.prototype.use;
const listen = Server.prototype.listen;
const apps = [];
express.Router.prototype.use = function (...args) {
  const first = this.stack.length;
  const result = use.apply(this, args);
  for (const layer of this.stack.slice(first))
    if (layer.handle?.stack) {
      assert.equal(typeof args[0], "string", "Router needs an explicit mount.");
      mounts.set(layer, args[0]);
    }
  return result;
};
Server.prototype.listen = function () {
  const [app] = this.listeners("request");
  assert(app?.router?.stack);
  apps.push(app);
  return this;
};
function walk(stack, prefix = "") {
  const results = [];
  for (const layer of stack) {
    if (layer.handle?.stack) {
      assert(mounts.has(layer));
      results.push(...walk(layer.handle.stack, prefix + mounts.get(layer)));
    }
    if (!layer.route) continue;
    for (const pattern of [layer.route.path].flat()) {
      const url = (prefix + pattern).replace(/\/$/, "");
      if (!url.startsWith("/api/")) continue;
      for (const method of Object.keys(layer.route.methods)) results.push(method.toUpperCase() + " " + url);
    }
  }
  return results;
}
const load = (name) => import(pathToFileURL(path.join(reference, name + ".ts")));
let db;
try {
  const { config } = await load("config");
  assert.equal(config.dataDir, dataDir);
  ({ db } = await load("db"));
  const all = new Set();
  for (const [entry, args] of [
    ["index", []],
    ["tables-server", ["--tables"]]
  ]) {
    await load(entry);
    const expected = walk(apps.shift().router.stack);
    const raw = JSON.parse(execFileSync(native, ["routes", ...args], { encoding: "utf8" }));
    const actual = raw.map(({ method, path }) => method + " " + path);
    assert.deepEqual(actual, expected, entry + " HTTP routes differ in exposure or dispatch order");
    for (const name of actual) all.add(name);
    console.log(
      entry,
      actual.length,
      "registrations including",
      new Set(actual).size,
      "distinct method and path pairs, in the same order."
    );
  }
  console.log(all.size, "unique method and path pairs across both services.");
} finally {
  Server.prototype.listen = listen;
  express.Router.prototype.use = use;
  db?.close();
  rmSync(dataDir, { recursive: true, force: true });
}
