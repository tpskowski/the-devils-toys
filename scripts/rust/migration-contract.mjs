// Rehearse a real directory upgrade, including cross-open and a return to
// the previous server. A third, optional path supplies a still older Node
// checkout to generate the starting directory. Use built, trusted code only.
import { trial, verifySession, digest } from "./host-cases.mjs";
import { host } from "./restart.mjs";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { execFileSync } from "node:child_process";

const binary = path.resolve(process.argv[2]);
const current = path.resolve(process.argv[3] ?? ".");
const legacy = path.resolve(process.argv[4] ?? current);
const dirs = [];
const env = { DEVILS_TOYS_THEME_CATALOG_URL: "" };
async function directory(from) {
  const root = await mkdtemp(path.join(tmpdir(), "devils-upgrade-"));
  dirs.push(root);
  if (from) await cp(from, root, { recursive: true });
  return root;
}
async function address(dataDir) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return { dataDir, port, base: "http://127.0.0.1:" + port };
}
async function servers(dataDir, cwd, game, tables, test) {
  const app = await address(dataDir);
  let editor;
  do editor = await address(dataDir);
  while (editor.port === app.port);
  const started = await Promise.allSettled([
    host(app, game, { cwd, env: { ...env, DEVILS_TABLES_PORT: String(editor.port) } }),
    host(editor, tables, { cwd, env, tables: true })
  ]);
  try {
    for (const result of started) if (result.status === "rejected") throw result.reason;
    return await test(app.base, editor.base);
  } finally {
    await Promise.all(started.filter((r) => r.status === "fulfilled").map((r) => r.value.stop()));
  }
}
// Compare stored schema and every row, including sessions and invite digests.
// Keep values out of diagnostic output by comparing table hashes.
async function snapshot(dir) {
  const db = new DatabaseSync(path.join(dir, "devils-toys.sqlite"), { readOnly: true });
  const data = { schema: {}, records: {}, files: {} };
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    const objects = db.prepare("SELECT name,type,sql FROM sqlite_master ORDER BY type,name").all();
    for (const { name, type, sql } of objects) {
      data.schema[type + " " + name] = sql;
      if (type !== "table") continue;
      const rows = db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all();
      data.records[name] = [
        rows.length,
        digest(
          rows
            .map((row) => JSON.stringify(row))
            .sort()
            .join("\n")
        )
      ];
    }
  } finally {
    db.close();
  }
  for (const folder of ["systems", "uploads"]) {
    const root = path.join(dir, folder);
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (file.isDirectory()) continue;
      assert(file.isFile());
      const full = path.join(file.parentPath, file.name);
      data.files[path.relative(dir, full)] = digest(await readFile(full));
    }
  }
  return data;
}
try {
  const original = await directory();
  const state = await servers(original, legacy, null, null, (game, editor) =>
    trial(game, editor, path.join(legacy, "fixtures", "toybox"))
  );
  const before = await snapshot(original);
  const check = (a, b) => verifySession(a, b, state);
  const ref = await directory(original);
  await servers(ref, current, null, null, check);
  const expected = await snapshot(ref);
  assert.deepEqual(expected.files, before.files);
  const migrated = await directory(original);
  const migrate = () => execFileSync(binary, ["migrate", "--data-dir", migrated], { stdio: "pipe" });
  for (let i = 0; i < 2; i++) {
    migrate();
    assert.deepEqual(await snapshot(migrated), expected, "Direct migration " + (i + 1));
  }
  let checks = 2;
  for (const [game, editor] of [
    [binary, binary],
    [binary, null],
    [null, binary],
    [null, null]
  ]) {
    const clone = await directory(original);
    for (const [a, b] of [
      [game, editor],
      [binary, binary],
      [null, null]
    ]) {
      await servers(clone, current, a, b, check);
      assert.deepEqual(await snapshot(clone), expected, "Restart " + checks);
      checks++;
    }
  }
  assert.deepEqual(await snapshot(original), before);
  const count = (data) => Object.keys(data.records).filter((k) => !k.startsWith("sqlite_")).length;
  const oldTables = count(before);
  console.log(
    "Compared",
    checks,
    "migrations and restarts,",
    oldTables,
    "starting tables,",
    count(expected),
    "final tables and",
    Object.keys(expected.files).length,
    "files."
  );
} finally {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
