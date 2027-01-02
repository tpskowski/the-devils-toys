// Requires a locally built image. Use a unique project, a new volume and
// loopback-only random ports. Keep real project settings and volumes out.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { trial, call, verifySession, login } from "./host-cases.mjs";

const [image, legacy] = process.argv.slice(2);
assert(image && /^[a-z0-9][a-z0-9_./:-]+$/.test(image), "Provide a local test image tag.");
const key = "devilstrial" + randomBytes(8).toString("hex");
const root = await mkdtemp(path.join(tmpdir(), "devils-container-"));
const extra = path.join(root, "isolation.yml");
const editorUrl = "https://tables.example.test";
const docker = (args, input) =>
  execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"], timeout: 120000 }).trim();
const compose = (args, input) =>
  docker(
    ["compose", "-p", key, "--env-file", path.join(root, "empty"), "-f", "docker-compose.yml", "-f", extra, ...args],
    input
  );
async function ready(service, port) {
  const address = compose(["port", service, String(port)]);
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const url = "http://" + address;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url + "/api/status", { signal: AbortSignal.timeout(1000) });
      if (r.ok && (await r.json())) return url;
    } catch {}
    await delay(150);
  }
  throw Error("Service unavailable: " + service);
}
// Exercise the same HTTP and WebSocket upgrade path as a TLS-terminating
// reverse proxy. The isolated hop between proxy and upstream uses HTTP.
async function proxy(upstream) {
  const origin = new URL(upstream);
  const server = createServer((req, res) => {
    const next = request(
      {
        host: origin.hostname,
        port: origin.port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-host": req.headers.host }
      },
      (remote) => {
        res.writeHead(remote.statusCode, remote.headers);
        remote.pipe(res);
      }
    );
    next.on("error", () => res.destroy());
    req.pipe(next);
  });
  server.on("upgrade", (req, client, head) => {
    const remote = connect(Number(origin.port), origin.hostname, () => {
      remote.write(req.method + " " + req.url + " HTTP/1.1\r\n");
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        remote.write(req.rawHeaders[i] + ": " + req.rawHeaders[i + 1] + "\r\n");
      remote.write("X-Forwarded-Proto: https\r\n\r\n");
      if (head.length) remote.write(head);
      remote.pipe(client).pipe(remote);
    });
    remote.on("error", () => client.destroy());
    client.on("error", () => remote.destroy());
    client.on("close", () => remote.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + server.address().port,
    stop() {
      server.closeAllConnections();
      server.close();
    }
  };
}

const config = ["table", "tables"]
  .map((service, i) =>
    [
      "  " + service + ":",
      "    image: " + image,
      "    pull_policy: never",
      '    restart: "no"',
      "    read_only: true",
      "    tmpfs: [/tmp]",
      "    ports: !override",
      '      - "127.0.0.1::' + (i ? 4100 : 4000) + '"',
      "    environment:",
      "      DEVILS_TABLES_URL: " + editorUrl,
      '      DEVILS_TOYS_SYSTEM_CATALOG_URL: ""',
      '      DEVILS_TOYS_THEME_CATALOG_URL: ""',
      '      DEVILS_TOYS_GITHUB_TOKEN: ""'
    ].join("\n")
  )
  .join("\n");
let started = false;
try {
  docker(["image", "inspect", image, "--format", "{{.Id}}"]);
  await writeFile(path.join(root, "empty"), "");
  await writeFile(extra, "services:\n" + config + "\n");
  const spec = JSON.parse(compose(["config", "--format", "json"]));
  assert.equal(spec.volumes["devils-toys-data"].name, key + "_devils-toys-data");
  for (const [name, service] of Object.entries(spec.services)) {
    assert.deepEqual(service.command, [name === "table" ? "serve" : "tables"]);
    assert.equal(service.build.dockerfile, "Dockerfile");
    assert.equal(service.volumes.length, 1);
    assert.equal(service.volumes[0].source, "devils-toys-data");
    assert.equal(service.ports.length, 1);
    assert.equal(service.ports[0].host_ip, "127.0.0.1");
  }
  const start = (...services) => compose(["up", "--no-build", "--pull", "never", "-d", ...services]);
  started = true;
  if (legacy) {
    assert(/^[a-z0-9][a-z0-9_./:-]+$/.test(legacy));
    // Populate the volume with the actual root-run Node services and media.
    const old = config
      .replaceAll("image: " + image, "image: " + legacy)
      .replace("  table:", '  table:\n    command: ["node", "server/dist/index.js"]')
      .replace("  tables:", '  tables:\n    command: ["node", "server/dist/tables-server.js"]');
    await writeFile(extra, "services:\n" + old + "\n");
    start("table", "tables");
    const oldEditor = await ready("tables", 4100);
    // Node probes only its own loopback. Both old services still have to serve the session.
    const saved = await trial(await ready("table", 4000), oldEditor, undefined, false);
    compose(["exec", "-T", "table", "sh", "-ec", 'test "$(stat -c %u /data/devils-toys.sqlite)" = 0']);
    compose(["down"]);
    await writeFile(extra, "services:\n" + config + "\n");
    const prepare = await readFile("utils/prepare-node-volume.sh", "utf8");
    for (let pass = 0; pass < 2; pass++)
      compose(["run", "--rm", "--no-deps", "-T", "--user", "0:0", "--entrypoint", "sh", "table", "-s"], prepare);
    compose(["run", "--rm", "--no-deps", "-T", "table", "migrate", "--data-dir", "/data"]);
    start("table", "tables");
    const upgradedEditor = await ready("tables", 4100);
    await verifySession(await ready("table", 4000), upgradedEditor, saved);
    compose(["exec", "-T", "table", "sh", "-ec", 'test -z "$(find /data/uploads -user root -print -quit)"']);
    console.log("Node volume upgrade preserved accounts, rooms and media.");
    // Only the random disposable project is removed. Also test a fresh install below.
    compose(["down", "--volumes"]);
  }
  start("table", "tables");
  const game = await ready("table", 4000);
  const editor = await ready("tables", 4100);
  for (const service of ["table", "tables"]) {
    const check = compose([
      "exec",
      "-T",
      service,
      "sh",
      "-ec",
      [
        'test "$(id -u)" = 10001',
        "test -w /data",
        'test -s "$SSL_CERT_FILE"',
        "test -s /app/rust/COPYRIGHT-library.html",
        'grep -q "^cargo lofty " /app/THIRD-PARTY.txt',
        'grep -q "Serial-ATA" /app/THIRD-PARTY.txt',
        'for c in node npm sqlite3 cargo; do if command -v "$c"; then exit 1; fi; done',
        "/app/devils-toys --version"
      ].join("\n")
    ]);
    assert.match(check, /devils-toys \d+/);
  }
  const gateway = await proxy(game);
  let state;
  try {
    state = await trial(gateway.url, editor);
  } finally {
    gateway.stop();
  }
  assert.equal(state.link.url, editorUrl);
  assert.match(state.link.command, /docker compose/);
  compose(["stop", "tables"]);
  await delay(2200);
  const headers = { cookie: state.cookie };
  assert.equal((await (await call(game, "/api/tables-app", { headers })).json()).running, false);
  await call(game, state.prefix, { headers });
  start("tables");
  await delay(2200);
  const resumed = await ready("tables", 4100);
  await verifySession(game, resumed, state);
  compose(["stop", "table"]);
  await call(resumed, "/api/table-sets", { headers });
  compose(["stop", "tables"]);
  const data = path.join(root, "backup");
  compose(["cp", "table:/data/.", data]);
  const db = new DatabaseSync(path.join(data, "devils-toys.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    db.close();
  }
  const next = randomBytes(20).toString("hex");
  compose(["run", "--rm", "-T", "--no-deps", "table", "accounts", "reset", state.username], next + "\n" + next + "\n");
  start("table", "tables");
  const base = await ready("table", 4000);
  const after = await ready("tables", 4100);
  await call(base, "/api/me", { headers }, 401);
  await call(after, "/api/me", { headers }, 401);
  const cookie = await login(base, state.username, next);
  await verifySession(base, after, { ...state, cookie });
  console.log("Docker game, editor discovery, proxy, WebSocket roll, backup, account reset and restart passed.");
} finally {
  if (started) compose(["down", "--volumes", "--timeout", "10"]);
  await rm(root, { recursive: true, force: true });
}
