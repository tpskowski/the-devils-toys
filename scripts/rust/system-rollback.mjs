// Fail after file replacement and before the database commit in a disposable
// instance. Check the HTTP registry, on-disk book, old row and the next install.
import assert from "node:assert/strict";
import path from "node:path";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { runSmoke } from "../harness.mjs";

const binary = process.argv[2];
if (binary) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);

await runSmoke("Installation transaction, review fingerprint and rollback", async ({ dataDir, setup, json, bytes }) => {
  const { headers, cookie } = await setup("Owner", "example-password-123");
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  try {
    const base = "/api/admin/systems";
    const info = async () => (await json(base, { headers })).body.systems.find((row) => row.id === "toybox");
    const live = path.join(dataDir, "systems", "toybox", "rules", "Toybox.md");
    const before = await readFile(live, "utf8");
    const row = () => db.prepare("SELECT * FROM systems WHERE id='toybox'").get();
    const old = row();
    const prior = await info();
    const source = unzipSync((await bytes(base + "/toybox/export", { headers })).bytes);
    const manifest = JSON.parse(strFromU8(source["manifest.json"]));
    const notes = ['Read "the rules" — 🎲'];
    const version = "r1";
    const replacement = before + "\n\nReplacement test.\n";
    source["rules/Toybox.md"] = strToU8(replacement);
    async function put(notes, code, fingerprint) {
      const form = new FormData();
      source["manifest.json"] = strToU8(
        JSON.stringify({ ...manifest, bundleVersion: 2, version, breaking: true, releaseNotes: notes })
      );
      form.append("bundle", new Blob([zipSync(source)]), "example.devilsystem.zip");
      if (fingerprint) form.append("acknowledgeBreaking", fingerprint);
      return (await json(base, { method: "POST", headers: { cookie }, body: form }, code)).body;
    }
    const key = createHash("sha256")
      .update(JSON.stringify(["toybox", version, true, notes]))
      .digest("hex");
    assert.equal((await put(notes, 409)).change.fingerprint, key);
    assert.notEqual((await put([...notes, "A new note."], 409, key)).change.fingerprint, key);
    db.exec("CREATE TRIGGER example_rejection BEFORE UPDATE ON systems BEGIN SELECT RAISE(ABORT,'test failure'); END");
    await put(notes, 400, key);
    assert.equal(await readFile(live, "utf8"), before);
    assert.deepEqual(row(), old);
    assert.deepEqual(await info(), prior);
    db.exec("DROP TRIGGER example_rejection");
    assert.equal((await put(notes, 200, key)).breakingAcknowledged, true);
    assert.equal(await readFile(live, "utf8"), replacement);
    assert.equal((await info()).version, version);
    assert.equal((await put(notes, 200)).breakingAcknowledged, false);
    assert.deepEqual((await readdir(path.join(dataDir, "systems"))).sort(), ["plainbox", "toybox"]);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    db.close();
  }
});
