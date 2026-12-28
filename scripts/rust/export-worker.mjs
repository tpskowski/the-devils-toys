// Real Rust ZIP writer behind the optional Node integration. The local test
// wrapper lets us change authorization after the archive has been written,
// before the server has an opportunity to send the first byte.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { runSmoke } from "../harness.mjs";

assert.equal(process.platform, "linux");
assert(process.argv[2], "Pass the path to the packaged devils-toys executable.");
const root = await mkdtemp(path.join(tmpdir(), "devils-writer-"));
const ready = path.join(root, "done");
const hold = path.join(root, "hold");
const wrapper = path.join(root, "writer");
const env = {
  DEVILS_TOYS_ARCHIVE_BIN: wrapper,
  WRITER_BIN: path.resolve(process.argv[2]),
  WRITER_DONE: ready,
  WRITER_HOLD: hold
};
// This test always runs the integrated Node build, even when the comparison
// suite is using a separate copy of the reference release.
delete process.env.DEVILS_TEST_GAME_BIN;
delete process.env.DEVILS_TEST_REFERENCE_ROOT;
try {
  await writeFile(
    wrapper,
    `#!/bin/sh
set -eu
"$WRITER_BIN" "$@"
: > "$WRITER_DONE"
n=0
while test -f "$WRITER_HOLD"; do
  test "$n" -lt 2000
  n=$((n+1))
  sleep 0.01
done
`,
    { mode: 0o700 }
  );
  await runSmoke(
    "Campaign export through the Rust writer",
    async (h) => {
      const { request, base, setup, login, upload, dataDir, sleep } = h;
      const admin = await setup("Admin", "test-admin-password");
      const password = "test-writer-password";
      const username = "Writer";
      await request(
        "/api/accounts",
        { method: "POST", headers: admin.headers, body: JSON.stringify({ username, role: "gm", password }) },
        201
      );
      const gm = await login(username, password);
      const { room } = await request(
        "/api/rooms",
        { method: "POST", headers: gm.headers, body: JSON.stringify({ system: "toybox", name: "Writer trial" }) },
        201
      );
      const prefix = "/api/rooms/" + room.id;
      const image = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sL9sAAAAASUVORK5CYII=",
        "base64"
      );
      await upload(prefix + "/media", gm.cookie, {
        kind: "map",
        file: new File([image], "Bridge.png", { type: "image/png" })
      });
      const keys = "/api/account/cli-keys";
      const browser = (owner) => ({ ...owner.headers, "X-TDT-Keys": "1", "X-TDT-Account": String(owner.account.id) });
      const issue = async (owner) => {
        const { key, id } = await request(
          keys,
          { method: "POST", headers: browser(owner), body: JSON.stringify({ label: "Archive", days: 1 }) },
          201
        );
        return { id, headers: { authorization: "Bearer " + key } };
      };
      const maintenance = (enabled) =>
        request("/api/management/maintenance", {
          method: "PUT",
          headers: admin.headers,
          body: JSON.stringify({ enabled })
        });
      const jobs = path.join(dataDir, "exports");
      const noJobs = async () => !(await readdir(jobs)).some((name) => name.startsWith("job-"));
      async function waitFor(test, message) {
        for (let i = 0; i < 600; i++) {
          if (await test()) return;
          await sleep(20);
        }
        throw Error(message);
      }
      async function read(headers, status = 200, during) {
        await rm(ready, { force: true });
        if (during) await writeFile(hold, "");
        const reply = fetch(base + prefix + "/campaign/export", { headers, signal: AbortSignal.timeout(30000) });
        if (during) {
          try {
            await Promise.race([
              waitFor(() => existsSync(ready), "Writer did not finish"),
              reply.then((response) => {
                throw Error("Early HTTP " + response.status);
              })
            ]);
            await during();
          } finally {
            await rm(hold, { force: true });
          }
        }
        const response = await reply;
        const content = new Uint8Array(await response.arrayBuffer());
        assert.equal(response.status, status);
        if (during || status === 200) {
          assert(existsSync(ready), "The configured writer was not used");
          await waitFor(noJobs, "Export job not cleaned up");
        } else assert(!existsSync(ready), "Denied export reached the ZIP writer");
        if (status !== 200) {
          assert.match(response.headers.get("content-type"), /^application\/json/);
          assert(JSON.parse(Buffer.from(content).toString()).error);
          return;
        }
        assert.match(response.headers.get("content-type"), /^application\/zip/);
        const files = unzipSync(content);
        assert(Object.values(files).some((file) => image.equals(file)));
        const manifest = JSON.parse(Buffer.from(files["manifest.json"]).toString());
        assert.equal(manifest.name, room.name);
        delete manifest.exportedAt;
        return { ...files, "manifest.json": manifest };
      }
      // Leave a download unread after the headers. The archive must be large
      // enough to stop the server on socket backpressure. Closing the client
      // must release the file and job, and a subsequent copy must be intact.
      const large = await sharp(randomBytes(2048 * 2048 * 3), { raw: { width: 2048, height: 2048, channels: 3 } })
        .png({ compressionLevel: 0 })
        .toBuffer();
      const { body } = await upload(prefix + "/media", gm.cookie, {
        kind: "map",
        file: new File([large], "Stream.png", { type: "image/png" })
      });
      const response = await new Promise((resolve, reject) => {
        const options = { headers: gm.headers, agent: false, signal: AbortSignal.timeout(30000) };
        get(base + prefix + "/campaign/export", options, resolve).on("error", reject);
      });
      try {
        assert.equal(response.statusCode, 200);
        assert(Number(response.headers["content-length"]) >= large.length);
        assert.equal(await noJobs(), false);
      } finally {
        response.destroy();
      }
      await waitFor(noJobs, "Interrupted download left its export job behind");
      const complete = await read(gm.headers);
      assert(Object.values(complete).some((file) => file instanceof Uint8Array && large.equals(file)));
      await request(prefix + "/media/" + body.media.id, { method: "DELETE", headers: gm.headers }, 204);

      const expected = await read(gm.headers);
      const key = await issue(gm);
      assert.deepEqual(await read(key.headers), expected);
      const adminKey = await issue(admin);
      await read(adminKey.headers, 403);
      assert.deepEqual(await read({ ...adminKey.headers, "X-TDT-View-Private": "1" }), expected);
      await read(key.headers, 404, () => request(keys + "/" + key.id, { headers: browser(gm), method: "DELETE" }, 204));
      await read(key.headers, 401);
      const second = await issue(gm);
      await read(second.headers, 503, () => maintenance(true));
      await maintenance(false);
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      db.exec("PRAGMA busy_timeout = 3000");
      try {
        // Losing an admin's room seat changes the privacy requirement.
        // Checking the account role alone would release this archive.
        db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'gm')").run(
          room.id,
          admin.account.id
        );
        await read(adminKey.headers, 404, () =>
          db.prepare("DELETE FROM memberships WHERE room_id=? AND account_id=?").run(room.id, admin.account.id)
        );
        await read(adminKey.headers, 403);
        const shortLived = await issue(gm);
        await read(shortLived.headers, 404, () =>
          db.prepare("UPDATE cli_keys SET expires_at = datetime('now','-1 minute') WHERE id=?").run(shortLived.id)
        );
        await read(shortLived.headers, 401);
        await read(gm.headers, 404, () => db.prepare("DELETE FROM sessions WHERE account_id=?").run(gm.account.id));
        await read(second.headers, 404, () =>
          db
            .prepare("UPDATE memberships SET role='player' WHERE room_id=? AND account_id=?")
            .run(room.id, gm.account.id)
        );
        await read(second.headers, 404);
      } finally {
        db.close();
      }
    },
    { env }
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
