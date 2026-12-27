// No public network. A private, short-lived test CA is trusted by the child
// server only. The HTTP handler deliberately waits for a second live request.
import { createServer } from "node:https";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { runSmoke } from "../harness.mjs";

const binary = process.argv[2];
if (binary) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
const temp = await mkdtemp(path.join(os.tmpdir(), "dt-source-"));
const ssl = (args) => execFileSync("openssl", args.split(" "), { cwd: temp, stdio: "pipe" });
let server;
try {
  ssl(
    "req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=TemporaryCA -keyout ca.key -out ca.crt -addext basicConstraints=critical,CA:true"
  );
  ssl("req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout server.key -out server.csr");
  await writeFile(
    path.join(temp, "ext"),
    "subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n"
  );
  ssl("x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 1 -extfile ext");
  let mode = "valid",
    entered,
    release;
  const seen = [];
  server = createServer(
    { key: await readFile(path.join(temp, "server.key")), cert: await readFile(path.join(temp, "server.crt")) },
    (req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization });
      if (req.url === "/catalog") {
        if (mode === "tooLarge") {
          res.writeHead(200, { "Content-Length": 2 ** 21 });
          return res.end();
        }
        if (mode === "chunks") {
          res.writeHead(200);
          res.write(Buffer.alloc(2 ** 20));
          return res.end("oversize");
        }
        if (mode === "loop") {
          res.writeHead(302, { Location: "/catalog" });
          return res.end();
        }
        if (mode === "blocked") {
          res.writeHead(302, { Location: "https://localhost:" + server.address().port + "/denied" });
          return res.end();
        }
        res.writeHead(307, { Location: "/real" });
        return res.end();
      }
      if (req.url !== "/real") {
        res.writeHead(404);
        return res.end();
      }
      const done = () => res.end(JSON.stringify({ formatVersion: 1, systems: [] }));
      if (mode === "delayed") {
        release = done;
        entered();
      } else done();
    }
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const cert = path.join(temp, "ca.crt");
  const env = {
    DEVILS_TOYS_SYSTEM_CATALOG_URL: "https://127.0.0.1:" + server.address().port + "/catalog",
    DEVILS_TOYS_SYSTEM_CATALOG_TTL: "0",
    DEVILS_TOYS_SYSTEM_HOSTS: "127.0.0.1",
    DEVILS_TOYS_GITHUB_TOKEN: "example-only",
    DEVILS_TOYS_SYSTEM_LIMIT_MB: "1",
    SSL_CERT_FILE: cert,
    NODE_EXTRA_CA_CERTS: cert,
    NO_PROXY: "127.0.0.1,localhost"
  };
  await runSmoke(
    "HTTPS permissions, redirects, byte caps and event-loop responsiveness",
    async ({ json, login, serverOutput }) => {
      const password = "example-for-tests-123";
      await json(
        "/api/setup",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "Owner", password })
        },
        201
      );
      const admin = await login("Owner", password);
      await json(
        "/api/accounts",
        { method: "POST", headers: admin.headers, body: JSON.stringify({ username: "Reader", password }) },
        201
      );
      const player = await login("Reader", password);
      const url = "/api/admin/systems/catalog";
      const load = (status = 200) => json(url, { headers: admin.headers }, status);
      try {
        assert.deepEqual((await load()).body, { configured: true, systems: [] });
        for (const [policy, message] of [
          ["blocked", /does not fetch/],
          ["tooLarge", /larger/],
          ["chunks", /larger/],
          ["loop", /redirected too many/]
        ]) {
          mode = policy;
          assert.match((await load(502)).body.error, message);
        }
        assert.ok(!seen.some((item) => item.url === "/denied"));
        assert.ok(seen.every((item) => !item.auth));
        for (const revoke of [false, true]) {
          if (revoke && !binary) continue;
          mode = "delayed";
          const wait = new Promise((resolve) => {
            entered = resolve;
          });
          const inFlight = load(revoke ? 401 : 200);
          const timeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Handler stalled during a download")), 5000).unref()
          );
          try {
            await Promise.race([
              wait,
              timeout,
              inFlight.then(() => {
                throw new Error("Download did not wait");
              })
            ]);
            await Promise.race([
              Promise.all([
                json("/api/accounts", { headers: player.headers }, 403),
                json("/api/rooms", { headers: player.headers }),
                json("/api/accounts", { headers: admin.headers }),
                json(url, { headers: player.headers }, 403)
              ]),
              timeout
            ]);
            if (revoke) await json("/api/logout", { method: "POST", headers: admin.headers }, 204);
          } finally {
            release?.();
          }
          await inFlight;
        }
      } catch (err) {
        console.error(serverOutput().slice(-800));
        throw err;
      }
    },
    { env }
  );
} finally {
  if (server) {
    server.closeAllConnections();
    server.close();
  }
  await rm(temp, { recursive: true, force: true });
}
