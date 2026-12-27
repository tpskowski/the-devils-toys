import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, expect, it } from "vitest";
import { unzipSync, zipSync } from "fflate";
import { db } from "../db.js";
import { installToybox } from "../test-fixture.js";
import { generateKey, openArchive, writeArchive } from "./archive.js";
import { capture, snapshot } from "./capture.js";
import { data, database, newId, sha, withDatabase, writeJson } from "./files.js";
import { allowedPath, validateManifest } from "./manifest.js";
import { promote, recoverSwitch } from "./promote.js";
import { rehearse } from "./rehearse.js";
import { catalog, fileFor, lookup, legacyPendingFile, save } from "./policy.js";
import { create, sourceFor } from "./operations.js";
import { applyPending, restore } from "./restore.js";

const child = (prefix = "stage-") => fs.mkdtempSync(path.join(data, prefix));
const location = (file: string) => path.join(data, file);
beforeAll(() => {
  installToybox();
  db.exec(`
    INSERT INTO accounts(id,username,password_hash,is_admin,account_role) VALUES (1,'admin','hash',1,'admin');
    INSERT INTO rooms(id,name,slug,system,theme,created_by) VALUES (1,'Game','game','toybox','used',1);
    INSERT INTO room_state(room_id) VALUES (1);
    INSERT INTO sessions(id,account_id,expires_at) VALUES ('sensitive-cookie',1,'2099-01-01');
    INSERT INTO password_resets(account_id,token_hash,password_hash,expires_at) VALUES (1,'reset','hash','2099-01-01');
    INSERT INTO media(room_id,uploaded_by,kind,filename,stored_name,mime_type,size)
    VALUES (1,1,'scene','map.png','same.png','image/png',5), (1,1,'scene','other.png','duplicate.png','image/png',5);
  `);
  fs.writeFileSync(location("uploads/same.png"), "bytes");
  fs.writeFileSync(location("uploads/duplicate.png"), "bytes");
  fs.writeFileSync(location("uploads/orphan"), "unused");
  fs.writeFileSync(location("logs/server.log"), "log contents");
});
afterEach(() => {
  fs.writeFileSync(location("uploads/same.png"), "bytes");
});
it("keeps generated keys out of the live data and archive tree", () => {
  const key = location("secret.tdtbackup.key");
  expect(() => generateKey(key)).toThrow(/outside/);
  expect(fs.existsSync(key)).toBe(false);
});

it("pins the SQLite WAL view and immutable media before allowing deletions", () => {
  const root = child();
  capture(root);
  fs.unlinkSync(location("uploads/same.png"));
  db.prepare("UPDATE rooms SET name='Later' WHERE id=1").run();
  expect(fs.readFileSync(path.join(root, "uploads/same.png"), "utf8")).toBe("bytes");
  expect(withDatabase(path.join(root, database), (d) => d.prepare("SELECT name FROM rooms").get()?.name)).toBe("Game");
  expect(() => capture(child())).toThrow(/Missing/);
  db.prepare("UPDATE rooms SET name='Game' WHERE id=1").run();
});
it("keeps logs optional and excludes caches, orphaned media, sessions, access links and host credentials", async () => {
  const root = child();
  const manifest = await snapshot(root, { profile: "full" });
  expect(manifest.files.map((f) => f.path)).not.toContain("logs/server.log");
  expect(manifest.files.map((f) => f.path)).not.toContain("uploads/orphan");
  expect(manifest.files.filter((f) => f.from === "duplicate")).toHaveLength(1);
  expect(manifest.systems[0].version).toBeNull();
  expect(fs.readFileSync(path.join(root, "configuration.json"), "utf8")).not.toMatch(/SECRET|TOKEN|DATA_DIR|KEY_FILE/);
  expect(withDatabase(path.join(root, database), (d) => d.prepare("SELECT * FROM sessions").all())).toEqual([]);
  expect(withDatabase(path.join(root, database), (d) => d.prepare("SELECT * FROM password_resets").all())).toEqual([]);
  expect(db.prepare("SELECT id FROM sessions").get()?.id).toBe("sensitive-cookie");
  expect((await snapshot(child(), { profile: "full", logs: true })).files.map((f) => f.path)).toContain(
    "logs/server.log"
  );
});
it.each([
  "../evil",
  "/absolute",
  "C:/host",
  "systems/a/../evil",
  "uploads/..",
  "uploads/foo:stream",
  "uploads/CON.md",
  "uploads/a\\b",
  "backup-control/settings.json",
  "systems/toybox/../../file"
])("refuses unsafe path %s", (name) => {
  expect(() => allowedPath(name)).toThrow();
});
it("checks manifest structure, declared inventory and actual bytes independently", async () => {
  const root = child(),
    scratch = child(),
    file = location("checkpoint.zip");
  const manifest = await snapshot(root, { profile: "full" });
  const digest = await writeArchive(file, root, manifest);
  const archive = await openArchive(file, scratch);
  expect(archive.digest).toBe(digest);
  archive.close();
  expect(() => validateManifest({ ...manifest, format: 999 })).toThrow(/Unsupported/);
  expect(() => validateManifest({ ...manifest, files: [...manifest.files, manifest.files[0]] })).toThrow(/Duplicate/);
  expect(() => validateManifest({ ...manifest, profile: "differential" })).toThrow(/base/);
  const omitted = manifest.files.find((f) => f.from === "duplicate")!;
  const understated = manifest.files.map((f) => (f === omitted ? { ...f, size: f.size - 1 } : f));
  expect(() => validateManifest({ ...manifest, files: understated })).toThrow(/duplicate media/);
  const without = {
    ...manifest,
    files: manifest.files.filter((f) => f !== omitted),
    counts: { ...manifest.counts, uploads: 1, includedUploads: 1 }
  };
  const missing = location("missing.zip");
  await writeArchive(missing, root, without);
  expect((await rehearse({ file: missing }, child(), scratch)).details.problem).toMatch(/inventory/);
  const contents = unzipSync(fs.readFileSync(file));
  const payload = manifest.files.find((f) => f.path.startsWith("uploads/") && f.from === "archive")!;
  contents[payload.path] = Buffer.from("wrong");
  fs.writeFileSync(file, zipSync(contents));
  expect((await rehearse({ file }, child(), scratch)).details.problem).toMatch(/Checksum/);
  contents["malicious.txt"] = Buffer.from("no");
  fs.writeFileSync(file, zipSync(contents));
  await expect(openArchive(file, scratch)).rejects.toThrow(/Unexpected file/);
  expect(fs.readdirSync(scratch)).toEqual([]);
});
it("refuses a substituted base even when the same system versions are installed", async () => {
  const scratch = child();
  const root = child();
  const manifest = await snapshot(root, { profile: "full" });
  const deltaRoot = child();
  const diff = await snapshot(deltaRoot, { profile: "differential" }, { manifest, digest: sha("other") });
  const file = location("differential.zip"),
    base = location("substitute.zip");
  await writeArchive(file, deltaRoot, diff);
  await writeArchive(base, root, manifest);
  expect((await rehearse({ file, base }, child(), scratch)).details.problem).toMatch(/exact full backup/);
});
it("repairs the selected room's lost originals and reports a failed merge if another room is damaged", async () => {
  const state = catalog();
  const point = await create(state, child(), { profile: "full", roomId: 1 }, "room");
  const source = sourceFor(state, point.id);
  const image = location("uploads/same.png");
  fs.unlinkSync(image);
  const work = child();
  const check = await restore(state, work, source, { entry: point.id });
  expect(check.status, check.problem).toBe("complete");
  expect(fs.readFileSync(path.join(work, "merged/uploads/same.png"), "utf8")).toBe("bytes");
  expect(fs.existsSync(image)).toBe(false);
  fs.writeFileSync(image, "wrong");
  const second = child();
  expect((await restore(state, second, source, { entry: point.id })).status).toBe("complete");
  expect(fs.readFileSync(path.join(second, "merged/uploads/same.png"), "utf8")).toBe("bytes");
  expect(fs.readFileSync(image, "utf8")).toBe("wrong");
  db.exec(`INSERT INTO rooms(id,name,slug,system,theme,created_by) VALUES (2,'Other','other','toybox','used',1);
    INSERT INTO room_state(room_id) VALUES (2);
    INSERT INTO media(room_id,uploaded_by,kind,filename,stored_name,mime_type,size)
    VALUES (2,1,'scene','lost.png','lost.png','image/png',5);`);
  try {
    const lastGood = lookup(catalog(), point.id).verified;
    const failed = await restore(state, child(), source, { entry: point.id });
    expect(failed.status).toBe("invalid");
    expect(failed.problem).toMatch(/retained uploads\/lost.png/);
    const saved = catalog();
    expect(lookup(saved, point.id)).toMatchObject({ status: "invalid", verified: lastGood, problem: failed.problem });
    expect(saved.history[0]).toMatchObject({ action: "verify", ok: false });
    expect(saved.history[0].message).toContain(failed.problem);
  } finally {
    db.exec("DELETE FROM rooms WHERE id=2");
  }
}, 30000);
it("still saves the database after upload loss and requires a matching full for that file", async () => {
  const state = catalog();
  const full = await create(state, child(), { profile: "full" });
  fs.unlinkSync(location("uploads/same.png"));
  const partial = await create(state, child(), { profile: "database" });
  expect(partial.status).toBe("partial");
  expect(partial.problem).toMatch(/unavailable at capture/);
  const source = { ...sourceFor(state, partial.id), assets: data };
  // An arbitrary loose file of the right size has no trustworthy checksum.
  fs.writeFileSync(location("uploads/same.png"), "wrong");
  expect((await restore(state, child(), source)).status).toBe("partial");
  const work = child();
  const recovered = await restore(state, work, { ...source, base: fileFor(full) });
  expect(recovered.status, recovered.problem).toBe("complete");
  expect(fs.readFileSync(path.join(work, "recovered/uploads/same.png"), "utf8")).toBe("bytes");
}, 30000);
it("recovers the installation identity of an older catalogue entry only after verification", async () => {
  const state = catalog();
  const point = await create(state, child(), { profile: "full" });
  const original = point.instance;
  expect(original).toBeTruthy();
  delete point.instance;
  save(state);
  expect((await restore(state, child(), sourceFor(state, point.id), { entry: point.id })).status).toBe("complete");
  expect(lookup(catalog(), point.id).instance).toBe(original);
}, 15000);
it("rolls back a failed promotion, including the previous WAL, without touching the catalog", () => {
  const root = child(),
    stage = child();
  fs.writeFileSync(path.join(root, database), "original");
  fs.writeFileSync(path.join(root, database + "-wal"), "original log");
  writeJson(path.join(root, "backup-control/index.json"), { kept: true });
  fs.writeFileSync(path.join(stage, database), "invalid");
  expect(() => promote(root, stage)).toThrow();
  expect(fs.readFileSync(path.join(root, database), "utf8")).toBe("original");
  expect(fs.readFileSync(path.join(root, database + "-wal"), "utf8")).toBe("original log");
  expect(fs.existsSync(path.join(root, "backup-control/index.json"))).toBe(true);
  expect(recoverSwitch(root)).toBe(false);
});
it("recovers an interrupted switch after only some files have moved", () => {
  const root = child(),
    id = newId(),
    prior = path.join(root, "backup-rollback", id);
  fs.mkdirSync(prior, { recursive: true });
  fs.writeFileSync(path.join(prior, database), "before");
  fs.writeFileSync(path.join(root, database), "after");
  fs.mkdirSync(path.join(root, "uploads"));
  writeJson(path.join(root, "backup-control/switch.json"), {
    id,
    names: [database, "uploads"],
    originals: [database, "uploads"]
  });
  expect(recoverSwitch(root)).toBe(true);
  expect(fs.readFileSync(path.join(root, database), "utf8")).toBe("before");
  expect(fs.existsSync(path.join(root, "uploads"))).toBe(true);
});

it.each([
  ["2000-01-01T00:00:00Z", /expired/],
  ["2099-01-01T00:00:00Z", /no longer has access/]
] as const)("discards expired or revoked single-use requests (%s) before touching data", async (until, reason) => {
  const state = catalog();
  state.pending = { id: newId(), digest: sha("unused"), until, by: 1, token: "former-administrator" };
  save(state);
  expect(await applyPending(state, child())).toMatchObject({ applied: false });
  expect(state.history[0]).toMatchObject({ ok: false, action: "restore" });
  expect(state.history[0].message).toMatch(reason);
  expect(catalog().pending).toBeUndefined();
  expect(db.prepare("SELECT name FROM rooms WHERE id=1").get()?.name).toBe("Game");
});
it("requires a fresh confirmation for a legacy queue file left by an older build", async () => {
  writeJson(legacyPendingFile, { id: newId(), until: "2099-01-01T00:00:00Z" });
  expect(await applyPending(catalog(), child())).toMatchObject({ applied: false });
  expect(fs.existsSync(legacyPendingFile)).toBe(false);
  expect(catalog().history[0].message).toMatch(/legacy/);
});
