// Start a game and editor on a fresh copy after each clean stop. Keep
// sessions, content and rolls across builds and back on the Node release.
// node scripts/rust/portable-install.mjs BINARY [BINARY ...] [--system DIR ...]
// Supply directly executable binaries or trusted local runner scripts.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { bundleSystemRepo } from "../harness.mjs";
import { call, digest, trial, verifySession } from "./host-cases.mjs";
import { withHosts } from "./restart.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { system: { type: "string", multiple: true } }
});
assert(positionals.length, "Provide at least one Rust executable");
// Run a cold Node control before switching hosts. The Node registry is a Map
// in install order while running and reloads in origin/id order after restart.
const builds = [null, null, ...positionals.map((p) => path.resolve(p)), null];
const systems = ["fixtures/plainbox", ...(values.system ?? [])];
const directories = [];
const rooms = [];
const edits = new Map();
let installation,
  origin,
  phase = "initializing",
  hop = 0,
  rolls = 0;
function fingerprint(value) {
  return digest(
    JSON.stringify(value, (_key, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v
    )
  );
}
async function content(root) {
  const hashes = [];
  async function visit(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(file);
      else {
        assert(entry.isFile());
        hashes.push([path.relative(root, file).split(path.sep).join("/"), digest(await readFile(file))]);
      }
    }
  }
  await visit(path.join(root, "systems"));
  hashes.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  assert(hashes.length > 0);
  return { count: hashes.length, digest: fingerprint(hashes) };
}
function integrity(dir) {
  const db = new DatabaseSync(path.join(dir, "devils-toys.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("SELECT count(*) AS n FROM systems").get().n, rooms.length);
  } finally {
    db.close();
  }
}
async function step(base, editor) {
  if (!installation) {
    phase = "setting up sample account, websocket roll and map";
    installation = await trial(base, editor);
    rooms.push({ id: installation.id, system: "toybox", history: new Map() });
  }
  const { cookie } = installation;
  const json = async (url, body, service = base) => {
    if (!body) return (await call(service, url, { headers: { cookie } })).json();
    const form = body instanceof FormData;
    return (
      await call(
        service,
        url,
        {
          method: "POST",
          headers: form ? { cookie } : { cookie, "content-type": "application/json" },
          body: form ? body : JSON.stringify(body)
        },
        201
      )
    ).json();
  };
  if (!hop) {
    phase = "installing additional systems";
    for (const [i, source] of systems.entries()) {
      const { id, zip } = await bundleSystemRepo(source);
      const form = new FormData();
      form.append("bundle", new Blob([zip], { type: "application/zip" }), "example.devilsystem.zip");
      await json("/api/admin/systems", form);
      const { room } = await json("/api/rooms", { name: "Additional room " + (i + 1), system: id });
      rooms.push({ id: room.id, system: id, history: new Map() });
    }
  }
  phase = "checking shared session and map";
  await verifySession(base, editor, installation);
  const active = (await json("/api/rooms")).rooms;
  assert.equal(active.length, rooms.length);
  // Write on each outgoing editor. Verify raw Markdown in the next
  // editor and compare the in-game parsed table summary in every room.
  if (hop < builds.length - 1) {
    phase = "saving a custom table";
    const name = "Travel " + hop;
    const markdown = "### " + name + "\n\nNotes 🌦️\n\n| d6 | Result |\n| --- | --- |\n| 1-6 | Café |\n";
    const { set } = await json("/api/table-sets", { name, markdown, tags: [] }, editor);
    assert.match(set.id, /^custom:/);
    assert(!edits.has(set.id));
    edits.set(set.id, markdown);
  }
  phase = "reading saved editor changes";
  for (const [id, markdown] of edits) {
    const { set } = await json("/api/table-sets/" + id.split(":")[1], null, editor);
    assert.equal(set.markdown, markdown);
  }
  for (const [i, room] of rooms.entries()) {
    const prefix = "/api/rooms/" + room.id;
    phase = "reading room " + (i + 1);
    assert(active.some((v) => v.id === room.id && v.system === room.system));
    await json(prefix);
    if (!hop) {
      phase = "creating a sheet in room " + (i + 1);
      room.pc = (await json(prefix + "/characters", { name: "Élodie", unassigned: true })).character.id;
      room.custom = new Map();
    }
    for (const key of ["characters", "tables"]) {
      phase = "reading " + key + " in room " + (i + 1);
      const data = await json(prefix + "/" + key);
      if (key === "characters") {
        assert(data.characters.some((pc) => pc.id === room.pc && pc.name === "Élodie"));
      } else {
        const custom = data.sets.filter((s) => s.origin === "custom");
        assert.equal(custom.length, edits.size);
        for (const set of custom) {
          assert(edits.has(set.id));
          assert.equal(set.tables.length, 1);
          const value = fingerprint(set);
          if (room.custom.has(set.id)) assert.equal(room.custom.get(set.id), value);
          else room.custom.set(set.id, value);
        }
        assert.equal(room.custom.size, edits.size);
        data.sets = data.sets.filter((s) => s.origin !== "custom");
      }
      if (key === "tables" && hop === 0) {
        // Predict Node's cold order once, keeping repository sets in place.
        const first = data.sets.slice(0, rooms.length);
        assert.equal(first.length, rooms.length);
        assert(first.every((s) => s.origin === "system"));
        first.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        data.sets.splice(0, first.length, ...first);
      }
      if (!hop) room[key] = fingerprint(data);
      else assert.equal(fingerprint(data), room[key], phase);
    }
    phase = "writing roll in room " + (i + 1);
    const { message } = await json(prefix + "/messages", { body: "/roll 2d6+1" });
    assert.equal(message.kind, "roll");
    assert(!room.history.has(message.id));
    rolls++;
    phase = "reading persisted rolls in room " + (i + 1);
    const { messages } = await json(prefix + "/messages");
    for (const [id, saved] of room.history) {
      const matching = messages.filter((m) => m.id === id);
      assert.equal(matching.length, 1);
      assert.equal(fingerprint(matching[0]), saved);
    }
    const saved = messages.filter((m) => m.id === message.id);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].kind, "roll");
    room.history.set(message.id, fingerprint(saved[0]));
  }
}
try {
  for (const [index, binary] of builds.entries()) {
    hop = index;
    phase = "copying stopped installation";
    const previous = directories.at(-1);
    const dir = await mkdtemp(path.join(tmpdir(), "devils-portable-"));
    directories.push(dir);
    if (previous) {
      await cp(previous, dir, { recursive: true });
      assert.deepEqual(await content(dir), origin);
      integrity(dir);
    }
    phase = "starting game and editor";
    await withHosts(dir, binary, step);
    phase = "verifying stopped databases and system files";
    integrity(dir);
    const files = await content(dir);
    if (!origin) origin = files;
    else assert.deepEqual(files, origin);
    console.log("Verified step", index + 1, "of", builds.length, "for", rooms.length, "rooms.");
  }
  console.log(
    "Portable installation passed.",
    builds.length,
    "starts,",
    rooms.length,
    "systems with character sheets,",
    edits.size,
    "editor changes,",
    rolls,
    "new rolls,",
    origin.count,
    "unchanged files."
  );
} catch (error) {
  // Assertion text and child output might contain private rulebook content.
  if (values.system?.length)
    throw Error("Failed at step " + (hop + 1) + " while " + phase + ". Local system output suppressed.");
  throw error;
} finally {
  for (const dir of directories) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 });
}
