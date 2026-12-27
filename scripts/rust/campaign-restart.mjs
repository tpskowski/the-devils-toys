import { runSmoke } from "../harness.mjs";
import { host } from "./restart.mjs";
import { sample, stage, png } from "./campaign-cases.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
const hash = (v) => createHash("sha256").update(v).digest("hex");
const digest = (...values) => hash(values.join("\0"));
const clean = (body) => JSON.parse(JSON.stringify(body, (k, v) => (k === "importedAt" ? undefined : v)));
delete process.env.DEVILS_TEST_GAME_BIN;
await runSmoke("Node → Rust → Node campaign ledger and stage continuity", async (h) => {
  const { json, setup, dataDir } = h;
  const gm = await setup("Tester", "working-example-pw");
  const create = async (name) =>
    (
      await json(
        "/api/rooms",
        { method: "POST", headers: gm.headers, body: JSON.stringify({ name, system: "toybox" }) },
        201
      )
    ).body.room.id;
  const a = await create("Room A");
  const b = await create("Room B");
  const ctx = (id) => ({ ...h, gm, prefix: "/api/rooms/" + id });
  const bundle = {
    ...sample(),
    "characters/river.json": { name: "River", sheet: { hpCurrent: 8, notes: "Quick 🐈" } }
  };
  bundle["assets/boat.json"].sheet = {
    weight: 1e-7,
    level: 1e21,
    special: { 8: "first", 23: "last" },
    label: "Name ☁"
  };
  const apply = async (id, token, policy = "skip") =>
    (
      await json(ctx(id).prefix + "/campaign/" + token + "/apply", {
        method: "POST",
        headers: gm.headers,
        body: JSON.stringify({ takeRoomSettings: true, policy })
      })
    ).body;
  const preview = async (id, token) =>
    (await json(ctx(id).prefix + "/campaign/" + token, { headers: gm.headers })).body;
  const check = (room, fn) => {
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
    try {
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
      const entries = db
        .prepare(
          "SELECT e.* FROM room_import_entries e JOIN room_imports i ON i.id=e.import_id WHERE i.room_id=? ORDER BY e.kind,e.path"
        )
        .all(room);
      return fn ? fn(db, entries) : entries;
    } finally {
      db.close();
    }
  };
  const files = () => {
    const dir = path.join(dataDir, "uploads");
    return readdirSync(dir)
      .filter((name) => !name.startsWith("."))
      .sort()
      .map((name) => [name, hash(readFileSync(path.join(dir, name)))]);
  };
  const base = await apply(a, (await stage(ctx(a), bundle)).token);
  assert.equal(base.characters.added, 1);
  const before = check(a);
  assert(before.length >= 12);
  const initialFiles = files();
  const nodeStage = await stage(ctx(a), bundle);
  const nodeSpare = await stage(ctx(b), bundle);
  await h.stopGameServer();
  const legacy = process.argv[3] ? { cwd: path.resolve(process.argv[3]) } : {};
  const changed = structuredClone(bundle);
  changed["maps/shore-2.png"] = png(80);
  changed["assets/boat.png"] = png(90);
  changed["npcs/bird.json"].notes = "New upstream";
  changed["playlists/storm.json"].name = "Storm revision";
  changed["wiki/Top.md"] = "# Revised";
  changed["characters/river.json"].sheet.hpCurrent = 2;
  changed["manifest.json"].version = "2.0";
  let native = await host(h, binary);
  let rustStage, rustSpare, asWritten, fromRust;
  try {
    assert.deepEqual(clean(await preview(a, nodeStage.token)), clean(nodeStage));
    const unchanged = await apply(a, nodeStage.token);
    assert.equal(unchanged.media.unchanged, 5);
    assert.equal(unchanged.wiki.unchanged, 2);
    assert.equal(unchanged.group.unchanged, 3);
    assert.deepEqual(check(a), before);
    assert.deepEqual(files(), initialFiles);
    const newContent = await apply(b, nodeSpare.token);
    assert.equal(newContent.media.added, base.media.added);
    const updated = await apply(a, (await stage(ctx(a), changed)).token);
    assert.equal(updated.media.replaced, 1);
    assert.equal(updated.group.replaced, 1);
    assert.equal(updated.npcs.replaced, 1);
    assert.equal(updated.characters.skipped, 1);
    asWritten = [check(a), check(b)];
    fromRust = files();
    rustStage = await stage(ctx(a), changed);
    rustSpare = await stage(ctx(b), bundle);
  } finally {
    await native.stop();
  }
  const node = await host(h, null, legacy);
  let final;
  try {
    assert.deepEqual(clean(await preview(a, rustStage.token)), clean(rustStage));
    const current = await apply(a, rustStage.token);
    const other = await apply(b, rustSpare.token);
    assert.equal(other.npcs.unchanged, 2);
    assert.equal(current.group.unchanged, 3);
    assert.equal(current.media.unchanged, 5);
    assert.deepEqual([check(a), check(b)], asWritten);
    assert.deepEqual(files(), fromRust);
    const updated = await apply(b, (await stage(ctx(b), changed)).token);
    assert.equal(updated.media.replaced, 1);
    assert.equal(updated.wiki.replaced, 1);
    assert.equal(updated.characters.skipped, 1);
    final = await stage(ctx(b), changed);
  } finally {
    await node.stop();
  }
  const updated = check(b);
  native = await host(h, binary);
  try {
    assert.deepEqual(clean(await preview(b, final.token)), clean(final));
    await apply(b, final.token);
    assert.deepEqual(check(b), updated);
    // Reproduce a legacy ledger that recorded the image path without its
    // digest. Upgrade only if both the old row and the portrait still agree.
    check(b, (db, entries) => {
      const row = db.prepare("SELECT id,name,sheet_json FROM group_hirelings WHERE room_id=?").get(b);
      const previous = entries.find((e) => e.kind === "hirelings");
      assert.equal(previous.row_id, row.id);
      db.prepare("UPDATE room_import_entries SET source_digest=?,state_digest=? WHERE import_id=? AND path=?").run(
        digest(row.name, row.sheet_json, "hirelings/guide.png"),
        digest(row.name, row.sheet_json, "", "", ""),
        previous.import_id,
        previous.path
      );
    });
    const upgraded = await apply(b, (await stage(ctx(b), changed)).token);
    assert.equal(upgraded.group.unchanged, 3);
    assert.deepEqual(check(b), updated);
    // Simulate a deleted NPC. Its next import must re-create it without
    // claiming a new local NPC in another room that re-used the same row ID.
    const local = check(b, (db) => {
      const row = db.prepare("SELECT id,created_by FROM custom_npcs WHERE room_id=? AND name='Captain'").get(b);
      db.prepare("DELETE FROM custom_npcs WHERE id=?").run(row.id);
      db.prepare("INSERT INTO custom_npcs(id,room_id,created_by,name) VALUES(?,?,?,'Local')").run(
        row.id,
        a,
        row.created_by
      );
      return row.id;
    });
    const restored = await apply(b, (await stage(ctx(b), changed)).token);
    assert.equal(restored.npcs.added, 1);
    check(b, (db) =>
      assert.equal(db.prepare("SELECT name FROM custom_npcs WHERE id=? AND room_id=?").get(local, a).name, "Local")
    );
  } finally {
    await native.stop();
  }
  console.log(
    "Compared",
    before.length + asWritten.flat().length + updated.length,
    "complete ledger rows, including host-assigned upload state hashes."
  );
});
