import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runSmoke } from "./harness.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "tdt-recovery-"));
const location = (name) => path.join(root, name);
const data = location("live");
const file = path.join(data, "devils-toys.sqlite");
const options = {
  withTablesServer: true,
  env: {
    DEVILS_TOYS_DATA_DIR: data,
    DEVILS_TOYS_BUILD: "test-original",
    DEVILS_TOYS_BACKUP_DIR: location("vault"),
    DEVILS_TOYS_BACKUP_KEY_FILE: location("secret.key"),
    DEVILS_TOYS_BACKUP_MIRROR_DIR: location("offsite")
  }
};
const api = "/api/admin/backups";
const password = randomUUID();
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);
const image = () => new File([png], "portrait.png", { type: "image/png" });
const sql = (file, query) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare(query).all();
  } finally {
    db.close();
  }
};
// Leave the event loop free to handle expiration of pooled HTTP connections
// while the separate CLI process works on an archive.
const execute = promisify(execFile);
async function cli(args, status = 0, env = {}) {
  const child = await execute(process.execPath, ["server/dist/backup-cli.js", ...args], {
    env: { ...process.env, ...options.env, ...env },
    encoding: "utf8"
  }).then(
    (result) => ({ ...result, code: 0 }),
    (error) => error
  );
  assert.equal(child.code, status, child.stderr + " " + child.stdout);
  return status === 1 ? child.stderr : JSON.parse(child.stdout);
}
const archive = (id) => location("vault/" + id + ".tdtbackup.zip.enc");
const later = "An edit after taking the point";
let room, other, oldCookie, rollId, point, full, saved, character, handout, portrait, person, oldMap, secondMap;
try {
  fs.mkdirSync(location("offsite"));
  await cli(["keygen", location("secret.key")]);
  // A failed schedule must signal failure to cron even with no completed jobs.
  const emptySite = { DEVILS_TOYS_DATA_DIR: location("no-points") };
  const policy = await cli(["settings"]);
  fs.mkdirSync(location("no-points/backup-control"), { recursive: true });
  fs.writeFileSync(
    location("no-points/backup-control/settings.json"),
    JSON.stringify({
      ...policy,
      enabled: true,
      jobs: policy.jobs.filter((j) => j.profile === "test")
    })
  );
  const failures = await cli(["run-due"], 2, emptySite);
  assert.equal(failures[0].job, "test");
  assert.equal(failures[0].ok, false);
  assert.match(failures[0].problem, /No recovery point/);
  assert.deepEqual(await cli(["run-due"], 0, emptySite), []);
  await runSmoke(
    "Create encrypted checkpoints with both services live",
    async ({ request, login, setup, upload, bytes, stopGameServer }) => {
      const admin = await setup("BackupAdmin", password);
      oldCookie = admin.cookie;
      const headers = admin.headers;
      const post = (url, body, status = 201) =>
        request(url, { method: "POST", headers, body: JSON.stringify(body) }, status);
      const gmPassword = randomUUID();
      await post("/api/accounts", { username: "BackupGM", role: "gm", password: gmPassword });
      const gm = await login("BackupGM", gmPassword);
      room = (await post("/api/rooms", { name: "Rewind", system: "toybox" })).room.id;
      other = (await post("/api/rooms", { name: "Untouched", system: "toybox" })).room.id;
      const url = "/api/rooms/" + room;
      await request(api, {}, 401);
      await request(api, { headers: gm.headers }, 403);
      await request(
        api,
        { method: "POST", headers: gm.headers, body: JSON.stringify({ profile: "full", roomId: room }) },
        403
      );
      await request(api + "/settings", { method: "PUT", headers: gm.headers, body: "{}" }, 403);
      const sheet = (await post(url + "/characters", { name: "Recover me", sheet: { notes: "Before the edit." } }))
        .character;
      character = url + "/characters/" + sheet.id;
      portrait = (await upload(character + "/portrait", oldCookie, { file: image() })).body.character.portraitUrl;
      const hireling = (await post(url + "/group/hirelings", { name: "Scout" })).hireling;
      person = url + "/group/hirelings/" + hireling.id + "/image";
      await upload(person, oldCookie, { file: image() });
      const map = async (content) =>
        (
          await upload(url + "/media", oldCookie, {
            kind: "map",
            file: new File([content], "battle.png", { type: "image/png" })
          })
        ).body.media;
      oldMap = await map(png);
      await post(url + "/wiki/pages", { title: "Private page", markdown: "A secret." });
      await post(url + "/encounters", { name: "Over the bridge" });
      await post(url + "/invitations", { username: "PendingInvitation" });
      rollId = (await post(url + "/rolls", { expression: "d20", private: true })).message.id;
      full = await post(api, { profile: "full", label: "Weekly" });
      assert.equal(full.status, "complete");
      assert.ok(full.encrypted && full.mirrored);
      assert.ok(
        fs
          .readFileSync(archive(full.id))
          .equals(fs.readFileSync(location("offsite/" + path.basename(archive(full.id)))))
      );
      await request(url + "/media/" + oldMap.id, { method: "DELETE", headers }, 204);
      secondMap = await map(Buffer.concat([png, Buffer.from([0, 0, 0])]));
      handout = (
        await upload(url + "/media", oldCookie, {
          kind: "reference",
          file: new File(["# Friday"], "brief.md", { type: "text/markdown" })
        })
      ).body.media;
      point = await post(api, { profile: "differential", roomId: room, label: "Before the gate" });
      assert.equal(point.base, full.id);
      assert.equal(point.room.id, room);
      const report = await post(api + "/" + point.id + "/verify", {}, 200);
      assert.equal(report.status, "complete", report.problem);
      assert.equal(report.runtime.node, process.versions.node);
      assert.equal(report.runtime.sqlite, process.versions.sqlite ?? "unknown");
      assert.equal(report.counts.uploads, 4);
      assert.equal(report.counts.includedUploads, 2);
      assert.equal(report.room.id, room);
      saved = await cli(["create", "differential"]);
      assert.equal(saved.base, full.id);
      assert.equal((await cli(["restore", saved.id, "--to", location("complete")])).applied, true);
      assert.equal((await cli(["restore", full.id, "--to", location("sunday")])).applied, true);
      assert.match(await cli(["restore", saved.id, "--replace"], 1), /Stop both/);
      assert.match(await cli(["delete", full.id], 1), /required/);
      await request(api + "/" + full.id + "/download", { headers }, 403);
      await post(api + "/" + full.id + "/download", { password: "wrong" }, 403);
      await post(api + "/" + full.id + "/download", { password }, 204);
      const downloaded = await bytes(api + "/" + full.id + "/download", { headers });
      assert.deepEqual(downloaded.bytes, fs.readFileSync(archive(full.id)));
      await request(api + "/" + full.id + "/download", { headers }, 403);
      for (const profile of ["compact", "database"]) {
        const partial = await cli(["create", profile]);
        assert.equal(partial.status, "partial");
        assert.equal((await cli(["verify", partial.id], 2)).status, "partial");
        assert.match(await cli(["restore", partial.id, "--to", location("fail-" + profile)], 1), /Missing/);
        assert.equal((await cli(["restore", partial.id, "--assets", data, "--to", location(profile)])).applied, true);
      }
      await cli(["keygen", location("another.key")]);
      assert.match(
        await cli(["verify", archive(full.id)], 1, { DEVILS_TOYS_BACKUP_KEY_FILE: location("another.key") }),
        /authentication failed/
      );
      // A disconnected mirror shouldn't block a verified local point or be silently recreated.
      fs.renameSync(location("offsite"), location("offline"));
      const local = await cli(["create", "differential"]);
      assert.equal(local.status, "complete");
      assert.equal(local.mirrored, false);
      assert.ok(!fs.existsSync(location("offsite")));
      fs.renameSync(location("offline"), location("offsite"));
      assert.ok((await cli(["mirror", local.id])).mirrored);
      assert.ok(
        fs
          .readFileSync(archive(local.id))
          .equals(fs.readFileSync(location("offsite/" + path.basename(archive(local.id)))))
      );
      const stored = archive(full.id);
      fs.renameSync(stored, stored + ".moved");
      try {
        assert.equal((await cli(["verify", saved.id], 2)).status, "partial");
        assert.equal((await cli(["create", "differential"])).profile, "full");
      } finally {
        fs.renameSync(stored + ".moved", stored);
      }
      const mirrorFile = location("offsite/" + path.basename(stored));
      fs.unlinkSync(stored);
      const repaired = await cli(["import", mirrorFile]);
      assert.equal(repaired.reason, "manual");
      assert.equal(repaired.label, "Weekly");
      assert.equal((await cli(["verify", saved.id])).status, "complete");
      fs.writeFileSync(stored, "corrupt archive");
      assert.equal((await cli(["import", mirrorFile])).id, full.id);
      assert.deepEqual(fs.readFileSync(stored), fs.readFileSync(mirrorFile));
      assert.match(await cli(["import", mirrorFile], 1), /already registered/);
      const damaged = fs.readFileSync(archive(saved.id));
      damaged[27] ^= 1;
      fs.writeFileSync(location("damaged"), damaged);
      assert.match(await cli(["verify", location("damaged")], 1), /authentication failed/);
      await request(character, { method: "PATCH", headers, body: JSON.stringify({ name: "Changed" }) });
      await request(url + "/media/" + handout.id, { method: "DELETE", headers }, 204);
      await post(url + "/messages", { body: later });
      await post("/api/rooms/" + other + "/messages", { body: later });
      // A room trial creates a full *merged* copy, preserving recent work
      // elsewhere. An explicit room point cannot be redirected to a neighbour.
      assert.match(
        await cli(["restore", point.id, "--room", String(other), "--to", location("wrong-room")], 1),
        /different room/
      );
      assert.equal(
        (await cli(["restore", saved.id, "--room", String(room), "--to", location("merged")])).applied,
        true
      );
      const merged = location("merged/devils-toys.sqlite");
      assert.equal(sql(merged, "SELECT name FROM characters")[0].name, "Recover me");
      assert.equal(sql(merged, "SELECT * FROM messages WHERE room_id=" + other).length, 1);
      // A trial must remain independent even if a host edits files in place.
      const uploadName = sql(file, "SELECT portrait_stored_name FROM characters")[0].portrait_stored_name;
      for (const relative of ["uploads/" + uploadName, "systems/toybox/system.json"]) {
        const live = fs.readFileSync(path.join(data, relative));
        fs.writeFileSync(location("merged/" + relative), "trial edit");
        assert.deepEqual(fs.readFileSync(path.join(data, relative)), live);
      }
      assert.equal(sql(file, "SELECT name FROM characters")[0].name, "Changed");
      await post(api + "/" + point.id + "/restore", { digest: report.digest, password: "wrong" }, 403);
      await post(api + "/" + point.id + "/restore", { digest: report.digest, password }, 202);
      assert.equal((await request(api, { headers })).pending.roomId, room);
      await stopGameServer();
      assert.match(await cli(["restore", saved.id, "--replace"], 1), /pending|Stop both/);
    },
    options
  );

  // An operator listing accounts between shutdown and startup must never
  // cause a queued restore to be applied.
  const maintenance = spawnSync(process.execPath, ["server/dist/accounts-cli.js", "list"], {
    env: { ...process.env, ...options.env },
    encoding: "utf8"
  });
  assert.equal(maintenance.status, 0, maintenance.stderr);
  assert.equal((await cli(["list"])).pending.roomId, room);
  assert.equal(sql(file, "SELECT name FROM characters")[0].name, "Changed");
  for (const name of ["complete", "sunday", "database", "compact"]) {
    const db = location(name + "/devils-toys.sqlite");
    assert.deepEqual(sql(db, "PRAGMA foreign_key_check"), []);
    assert.equal(sql(db, "SELECT * FROM sessions").length, 0);
    assert.equal(sql(db, "SELECT * FROM invitations WHERE revoked_at IS NULL").length, 0);
    const files = sql(
      db,
      "SELECT stored_name FROM media UNION SELECT portrait_stored_name FROM characters UNION SELECT portrait_stored_name FROM group_hirelings"
    );
    assert.deepEqual(fs.readdirSync(location(name + "/uploads")).sort(), files.map((f) => f.stored_name).sort());
    assert.equal(files.length, name === "sunday" ? 3 : 4);
  }

  // The rollback must retain verified replacements for lost, truncated and
  // same-size damaged uploads alongside the pre-restore database.
  const mapPath = path.join(
    data,
    "uploads",
    sql(file, "SELECT stored_name FROM media WHERE id=" + secondMap.id)[0].stored_name
  );
  const heroImage = path.join(
    data,
    "uploads",
    sql(file, "SELECT portrait_stored_name FROM characters")[0].portrait_stored_name
  );
  const scoutImage = path.join(
    data,
    "uploads",
    sql(file, "SELECT portrait_stored_name FROM group_hirelings")[0].portrait_stored_name
  );
  const mapBytes = fs.readFileSync(mapPath);
  fs.unlinkSync(mapPath);
  fs.truncateSync(heroImage, 2);
  fs.writeFileSync(scoutImage, Buffer.alloc(png.length));
  await runSmoke(
    "Queued room recovery on restart with three damaged originals",
    async ({ request, login, bytes }) => {
      const { headers } = await login("BackupAdmin", password);
      const { pending, history } = await request(api, { headers });
      assert.equal(pending, undefined);
      assert.equal(history[0].action, "restore");
      assert.ok(history[0].ok, history[0].message);
      const messages = async (id) => (await request("/api/rooms/" + id + "/messages", { headers })).messages;
      const rewind = await messages(room);
      assert.ok(rewind.some((m) => m.private && m.id === rollId));
      assert.ok(!rewind.some((m) => m.body === later));
      assert.ok((await messages(other)).some((m) => m.body === later));
      assert.equal(sql(file, "SELECT name FROM characters")[0].name, "Recover me");
      assert.deepEqual((await bytes(portrait, { headers })).bytes, png);
      assert.deepEqual((await bytes(person, { headers })).bytes, png);
      assert.equal((await bytes(handout.url, { headers })).bytes.toString(), "# Friday");
      assert.equal((await bytes(secondMap.url, { headers })).bytes.length, png.length + 3);
      assert.equal(sql(file, "SELECT markdown FROM wiki_pages")[0].markdown, "A secret.");
      assert.equal(sql(file, "SELECT * FROM encounter_sides").length, 2);
      assert.equal(sql(file, "SELECT COUNT(*) n FROM room_admin_sessions")[0].n, 0);
    },
    options
  );

  const [beforeRoom] = fs.readdirSync(location("live/backup-rollback"));
  assert.ok(beforeRoom);
  for (const [flag, value] of [
    ["--room", String(room)],
    ["--to", location("unexpected")],
    ["--base", archive(full.id)]
  ]) {
    assert.match(await cli(["rollback", beforeRoom, "--replace", flag, value], 1), /does not accept/);
    assert.equal(sql(file, "SELECT name FROM characters")[0].name, "Recover me");
  }
  assert.ok(!fs.existsSync(location("unexpected")));
  const installed = location("live/systems/toybox/system.json");
  const original = fs.readFileSync(installed);
  const replacement = location("live/systems/toybox/new-system.json");
  fs.writeFileSync(replacement, Buffer.concat([original, Buffer.from("\n")]));
  fs.renameSync(replacement, installed);
  assert.match(await cli(["rollback", beforeRoom, "--replace"], 1), /Installed systems changed/);
  fs.writeFileSync(installed, original);
  // Verify the repair copy independently of the current live file.
  const repair = path.join(data, "backup-rollback", beforeRoom, "repairs", "uploads", path.basename(mapPath));
  assert.deepEqual(fs.readFileSync(repair), mapBytes);
  fs.writeFileSync(repair, Buffer.alloc(mapBytes.length));
  assert.match(await cli(["rollback", beforeRoom, "--replace"], 1), /repair failed verification/);
  assert.deepEqual(fs.readFileSync(mapPath), mapBytes);
  fs.writeFileSync(repair, mapBytes);
  const undoRoom = await cli(["rollback", beforeRoom, "--replace"]);
  assert.equal(sql(file, "SELECT name FROM characters")[0].name, "Changed");
  assert.deepEqual(fs.readFileSync(mapPath), mapBytes);
  assert.deepEqual(fs.readFileSync(heroImage), png);
  assert.deepEqual(fs.readFileSync(scoutImage), png);
  await cli(["rollback", undoRoom.rollback, "--replace"]);
  assert.equal(sql(file, "SELECT name FROM characters")[0].name, "Recover me");

  const reversed = await cli(["restore", full.id, "--replace"]);
  assert.ok(reversed.rollback);
  // Simulate a worker killed after registration, partway through copying a
  // differential. There is no handled error to set the retry timer.
  const indexFile = path.join(data, "backup-control", "index.json");
  const interrupted = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  delete interrupted.retryMirror;
  interrupted.entries.find((e) => e.id === saved.id).mirrored = false;
  fs.writeFileSync(indexFile, JSON.stringify(interrupted));
  const remoteDaily = location("offsite/" + path.basename(archive(saved.id)));
  fs.renameSync(remoteDaily, remoteDaily + ".part");
  fs.truncateSync(remoteDaily + ".part", 10);
  await runSmoke(
    "Full offline restore and sign-in",
    async ({ request, login, bytes }) => {
      await request(api, { headers: { cookie: oldCookie } }, 401);
      const { headers } = await login("BackupAdmin", password);
      for (let i = 0; i < 100 && !fs.existsSync(remoteDaily); i++)
        await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(fs.readFileSync(remoteDaily), fs.readFileSync(archive(saved.id)));
      assert.ok(!fs.existsSync(remoteDaily + ".part"));
      assert.equal((await request(api, { headers })).entries.find((e) => e.id === saved.id).mirrored, true);
      assert.deepEqual((await bytes(oldMap.url, { headers })).bytes, png);
      assert.ok((await bytes(oldMap.thumbnailUrl, { headers })).bytes.length);
      assert.equal(sql(file, "SELECT * FROM messages WHERE room_id=" + other).length, 0);
      assert.ok((await request("/api/admin/systems", { headers })).systems.every((s) => s.loaded));
    },
    options
  );
  await cli(["rollback", reversed.rollback, "--replace"]);
  assert.equal(sql(file, "SELECT * FROM messages WHERE room_id=" + other).length, 1);
  assert.ok(fs.statSync(path.join(data, "logs/server.log")).size > 0);

  const configured = location("settings.json");
  fs.writeFileSync(configured, JSON.stringify({ ...(await cli(["settings"])), beforeUpgrade: true }));
  await cli(["configure", configured]);
  const admin = sql(file, "SELECT id FROM accounts WHERE account_role='admin'")[0].id;
  const review = await cli(["verify", full.id]);
  await cli(["queue", full.id, "--by", String(admin), "--digest", review.digest]);
  const upgraded = { ...options, env: { ...options.env, DEVILS_TOYS_BUILD: "test-upgrade" } };
  await runSmoke(
    "Exactly one safety copy before a queued restore and two-service upgrade",
    async ({ login, request }) => {
      const { headers } = await login("BackupAdmin", password);
      const { entries } = await request(api, { headers });
      const upgrades = entries.filter((e) => e.reason === "upgrade");
      assert.equal(upgrades.length, 1);
      assert.equal((await cli(["verify", upgrades[0].id])).build, "test-original");
      assert.equal(sql(file, "SELECT * FROM messages WHERE room_id=" + other).length, 0);
      const trial = location("before-upgrade");
      await cli(["restore", upgrades[0].id, "--to", trial]);
      assert.equal(
        sql(path.join(trial, "devils-toys.sqlite"), "SELECT * FROM messages WHERE room_id=" + other)[0].body,
        later
      );
    },
    upgraded
  );

  // Simulate losing the data volume, the local catalogue and the primary
  // archives. A new installation can recover from the encrypted mirror alone.
  const rescue = {
    ...options.env,
    DEVILS_TOYS_DATA_DIR: location("replacement"),
    DEVILS_TOYS_BACKUP_DIR: location("new-vault"),
    DEVILS_TOYS_BACKUP_MIRROR_DIR: ""
  };
  await runSmoke(
    "Import encrypted mirror copies on a fresh server",
    async ({ setup, upload, request }) => {
      const { cookie, headers } = await setup("RecoveryAdmin", password);
      const local = await cli(["create", "full"], 0, rescue);
      const importFile = (content, status = 201) =>
        upload(
          api + "/import",
          cookie,
          {
            archive: new File([content], "backup.zip.enc", { type: "application/octet-stream" })
          },
          status
        );
      const remote = (id) => fs.readFileSync(location("offsite/" + path.basename(archive(id))));
      await importFile(Buffer.from("plaintext"), 409);
      await importFile(remote(saved.id), 409);
      assert.equal((await importFile(remote(full.id))).body.id, full.id);
      assert.match(await cli(["delete", local.id], 1, rescue), /verified full backup for this installation/);
      assert.equal((await importFile(remote(saved.id))).body.id, saved.id);
      const post = (url, body, status = 200) =>
        request(url, { method: "POST", headers, body: JSON.stringify(body) }, status);
      const report = await post(api + "/" + saved.id + "/verify", {});
      assert.equal(report.status, "complete", report.problem);
      const foreign = await post(api + "/" + saved.id + "/verify", { roomId: room });
      assert.equal(foreign.status, "invalid");
      assert.match(foreign.problem, /same server identity/);
      const afterConflict = await request(api, { headers });
      assert.equal(afterConflict.history[0].ok, false);
      assert.match(afterConflict.history[0].message, /same server identity/);
      assert.equal(afterConflict.entries.find((entry) => entry.id === saved.id).status, "complete");
      assert.equal(afterConflict.entries.find((e) => e.id === saved.id).local, false);
      assert.equal(afterConflict.entries.find((e) => e.id === local.id).local, true);
      await post(api + "/" + saved.id + "/restore", { digest: report.digest, password }, 202);
    },
    { env: rescue }
  );
  await runSmoke(
    "Queued whole-server recovery from the mirror",
    async ({ login, request, bytes }) => {
      const { headers } = await login("BackupAdmin", password);
      const state = await request(api, { headers });
      assert.ok(!state.pending);
      assert.equal(state.entries.length, 3);
      assert.equal(state.entries.find((e) => e.id === saved.id).local, true);
      assert.equal(state.entries.filter((e) => e.local).length, 2);
      assert.equal(state.history[0].action, "restore");
      assert.ok(state.history[0].ok, state.history[0].message);
      assert.equal((await bytes(handout.url, { headers })).bytes.toString(), "# Friday");
    },
    { env: rescue, withTablesServer: true }
  );
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
