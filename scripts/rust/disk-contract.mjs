// Invoked by source-contract.mjs inside its isolated Linux container. Limit
// only the test server's disposable volume. Never fill the host filesystem.
import { runSmoke } from "../harness.mjs";
import { readdir, statfs, unlink, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import sharp from "sharp";
import { unzipSync } from "fflate";

async function interrupt(url, cookie, png, files) {
  const pending = async (n) => {
    for (let i = 0; i < 500; i++) {
      if ((await files("incoming")).filter((f) => f.startsWith("request-")).length === n) return;
      await delay(10);
    }
    throw Error("Expected " + n + " pending uploads");
  };
  const client = httpRequest(url, {
    method: "POST",
    headers: { cookie, "content-type": "multipart/form-data; boundary=Part" }
  });
  // Wait for the staging file before aborting, so a refused connection
  // or a request cancelled too early cannot be mistaken for cleanup.
  const closed = new Promise((resolve, reject) => {
    client.on("close", resolve);
    client.on("error", (e) => {
      if (e.code !== "ECONNRESET") reject(e);
    });
  });
  try {
    client.write(
      '--Part\r\nContent-Disposition: form-data; name="file"; filename="partial.png"\r\nContent-Type: image/png\r\n\r\n'
    );
    client.write(png.subarray(0, 384 * 1024));
    await pending(1);
  } finally {
    client.destroy();
    await closed;
  }
  await pending(0);
}

// Keep the end of the body in flight past the first failed disk write.
// Dropping the reader immediately can reset the TCP connection and hide
// the server's 507 from the client. Use a real chunked HTTP upload.
async function slowRefusal(url, cookie, png) {
  const split = 768 * 1024;
  assert(png.length > split);
  const { status, finished, text } = await new Promise((resolve, reject) => {
    const client = httpRequest(
      url,
      {
        method: "POST",
        headers: { cookie, "content-type": "multipart/form-data; boundary=Slow" },
        signal: AbortSignal.timeout(10000)
      },
      (response) => {
        const finished = client.writableFinished;
        let text = "";
        response.setEncoding("utf8");
        response.on("error", reject);
        response.on("data", (s) => {
          text += s;
        });
        response.on("end", () => resolve({ status: response.statusCode, finished, text }));
      }
    );
    client.on("error", reject);
    client.write(
      '--Slow\r\nContent-Disposition: form-data; name="campaign"; filename="fixture.zip"\r\nContent-Type: application/zip\r\n\r\n'
    );
    client.write(png.subarray(0, split), () => {
      const timer = setTimeout(() => {
        client.write(png.subarray(split));
        client.end("\r\n--Slow--\r\n");
      }, 300);
      client.on("close", () => clearTimeout(timer));
    });
  });
  assert.equal(status, 507);
  assert.match(JSON.parse(text).error, /space/i);
  assert(finished, "The host dropped the upload before the client finished sending it");
}

export async function diskContract() {
  const root = "/limited";
  const cap = 16 * 1024 * 1024;
  const stat = await statfs(root);
  assert.equal(stat.type, 0x01021994, "Require a dedicated tmpfs");
  assert.equal(stat.blocks * stat.bsize, cap);
  const env = { TMPDIR: process.env.TMPDIR, DEVILS_TEST_GAME_BIN: process.env.DEVILS_TEST_GAME_BIN };
  process.env.TMPDIR = root;
  process.env.DEVILS_TEST_GAME_BIN = "/devils-toys";
  try {
    await runSmoke(
      "Full data volume",
      async ({ base, dataDir, setup, request, upload, bytes, restartServers, redeem }) => {
        assert.equal(path.dirname(dataDir), root);
        const { cookie, headers } = await setup("Keeper", "test-strong-password");
        const { room } = await request(
          "/api/rooms",
          {
            method: "POST",
            headers,
            body: JSON.stringify({ name: "Test", system: "toybox" })
          },
          201
        );
        const prefix = "/api/rooms/" + room.id;
        const { invitation } = await request(
          prefix + "/invitations",
          {
            method: "POST",
            headers,
            body: JSON.stringify({ username: "Player" })
          },
          201
        );
        const member = await redeem(invitation.token, "test-player-password");
        const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: "teal" } })
          .png({ compressionLevel: 0 })
          .toBuffer();
        assert(png.length > 512 * 1024);
        const post = (expected, session = cookie) =>
          upload(
            prefix + "/media",
            session,
            {
              kind: "map",
              file: new File([png], "test.png", { type: "image/png" })
            },
            expected
          );
        const {
          body: { media }
        } = await post(201);
        const files = async (name) => (await readdir(path.join(dataDir, name))).sort();
        const stored = await files("uploads");
        await interrupt(base + prefix + "/media", cookie, png, files);
        assert.deepEqual(await files("uploads"), stored);
        const archive = prefix + "/campaign/export";
        const filler = path.join(dataDir, "reserve.bin");
        const free = async () => {
          const { bavail, bsize } = await statfs(dataDir);
          return bavail * bsize;
        };
        const reserve = (await free()) - 256 * 1024;
        assert(reserve > 0 && reserve < cap);
        await writeFile(filler, Buffer.alloc(reserve, 1), { flag: "wx" });
        try {
          assert((await free()) < png.length);
          const exportError = await request(archive, { headers }, 507);
          assert.match(exportError.error, /space/i);
          const { body } = await post(507);
          assert.match(body.error, /space/i);
          // Disk errors must not override the route's authorization check.
          await post(403, member.cookie);
          await slowRefusal(base + prefix + "/campaign/stage", cookie, png);
          for (const [route, key] of [
            [prefix + "/campaign/stage", "campaign"],
            ["/api/admin/systems", "bundle"],
            ["/api/management/themes/preview", "bundle"]
          ]) {
            const refusal = await upload(route, cookie, { [key]: new File([png], "fixture.zip") }, 507);
            assert.match(refusal.body.error, /space/i);
          }
          assert.deepEqual(await files("uploads"), stored);
          for (const dir of ["exports", "uploads/.pending", "incoming"]) assert.deepEqual(await files(dir), [], dir);
          assert.deepEqual((await bytes(media.url, { headers })).bytes, png);
        } finally {
          await unlink(filler);
        }
        await restartServers();
        const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"), { readOnly: true });
        try {
          assert.equal(db.prepare("SELECT count(*) AS n FROM media").get().n, 1);
          assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
          assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
        } finally {
          db.close();
        }
        assert.deepEqual((await bytes(media.url, { headers })).bytes, png);
        const entries = unzipSync((await bytes(archive, { headers })).bytes);
        assert(Object.values(entries).some((entry) => png.equals(entry)));
        await post(201);
      }
    );
  } finally {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
