// Emulate the three fixed HTTPS sources in a throwaway network namespace.
// Only loopback is available. Never change the host DNS or certificate store.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  mkdirSync,
  cpSync,
  existsSync,
  readdirSync,
  copyFileSync
} from "node:fs";
import { once } from "node:events";
import { createServer } from "node:https";
import { lookup } from "node:dns/promises";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";
import { runSmoke } from "../harness.mjs";
import { cliSystems } from "./cli-source.mjs";

const names = ["codeload.github.com", "raw.githubusercontent.com", "pictures.test"];
const loopback = [...names, "localhost", "127.0.0.1", "::1"].join(",");
const release = "debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979";

function launch(exe) {
  assert(exe, "Provide a Rust binary");
  assert.equal(process.platform, "linux");
  const dir = mkdtempSync(path.join(tmpdir(), "devils-sources-"));
  const reference = process.env.DEVILS_TEST_REFERENCE_ROOT || process.cwd();
  const coverage = process.env.DEVILS_TEST_COVERAGE_DIR;
  const tls = path.join(dir, "tls"),
    output = path.join(dir, "records");
  mkdirSync(tls);
  mkdirSync(output);
  try {
    const ssl = (args) => execFileSync("openssl", args.split(" "), { cwd: tls, stdio: "ignore" });
    ssl(
      "req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=TemporaryCA -keyout ca.key -out ca.crt -addext basicConstraints=critical,CA:true"
    );
    ssl("req -newkey rsa:2048 -nodes -subj /CN=pictures.test -keyout server.key -out server.csr");
    writeFileSync(
      path.join(tls, "ext"),
      "subjectAltName=" +
        names.map((n) => "DNS:" + n).join(",") +
        "\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n"
    );
    ssl("x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 1 -extfile ext");
    // A normal tarball as served by a repository, including its wrapper directory.
    const marker = JSON.parse(readFileSync("fixtures/toybox/devilsystem.json"));
    for (const version of ["1.0.0", "1.0.1"]) {
      const folder = "example-" + version,
        source = path.join(dir, folder);
      cpSync("fixtures/toybox", source, { recursive: true });
      writeFileSync(path.join(source, "devilsystem.json"), JSON.stringify({ ...marker, version }));
      execFileSync("tar", ["--format=ustar", "-czf", version + ".tgz", folder], { cwd: dir });
    }
    copyFileSync(path.join(dir, "example-1.0.1/devilsystem.json"), path.join(dir, "marker.json"));
    const args = [
      "run",
      "--rm",
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--user",
      process.getuid() + ":" + process.getgid(),
      "--tmpfs",
      "/tmp:rw,mode=1777,noexec,nosuid,size=256m",
      "--tmpfs",
      "/limited:rw,mode=1777,noexec,nosuid,size=16m",
      "--workdir",
      "/app"
    ];
    const mount = (src, dst, rw = false) => {
      assert(!src.includes(","), "A comma in a bind path is unsupported");
      assert(existsSync(src), src);
      args.push("--mount", "type=bind,src=" + path.resolve(src) + ",dst=" + dst + (rw ? "" : ",readonly"));
    };
    for (const name of names) args.push("--add-host", name + ":127.0.0.1");
    mount(process.execPath, "/usr/local/bin/node");
    mount(exe, "/devils-toys");
    if (process.argv[3]) {
      mount(process.argv[3], "/tdt");
      mount("scripts/cli-systems.mjs", "/app/scripts/cli-systems.mjs");
    }
    for (const file of ["tls/ca.crt", "tls/server.key", "tls/server.crt", "1.0.0.tgz", "1.0.1.tgz", "marker.json"])
      mount(path.join(dir, file), "/test/" + file);
    for (const file of ["scripts/harness.mjs", "scripts/rust", "fixtures/toybox", "fixtures/plainbox", "node_modules"])
      mount(file, "/app/" + file);
    for (const file of [
      "server/dist",
      "server/package.json",
      "raw/tables",
      "shared",
      "package.json",
      "schema",
      "client/dist",
      "docs/guide",
      "NOTICE.md",
      "changelog.md",
      "credits.md",
      "devils-tables.md"
    ])
      mount(path.resolve(reference, file), "/app/" + file);
    if (coverage) {
      copyFileSync(path.join(coverage, "registrations.json"), path.join(output, "registrations.json"));
      mount(output, "/observed", true);
      args.push("-e", "DEVILS_TEST_COVERAGE_DIR=/observed");
    }
    execFileSync("docker", [...args, release, "node", "scripts/rust/source-contract.mjs", "--inside"], {
      stdio: "inherit"
    });
    if (coverage)
      for (const name of readdirSync(output).filter((n) => /^[\da-f-]+\.observed\.json$/.test(n)))
        copyFileSync(path.join(output, name), path.join(coverage, name));
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

async function isolated() {
  assert(
    Object.values(networkInterfaces())
      .flat()
      .every((n) => n.internal)
  );
  for (const host of names) assert.equal((await lookup(host)).address, "127.0.0.1");
  await (await import("./disk-contract.mjs")).diskContract();
  const cert = "/test/tls/ca.crt";
  const png = await sharp({ create: { width: 4, height: 5, channels: 3, background: "#705444" } })
    .withMetadata({ orientation: 1 })
    .png()
    .toBuffer();
  let version = "1.0.0";
  let pauseDownload;
  const hits = [];
  const server = createServer(
    { key: readFileSync("/test/tls/server.key"), cert: readFileSync("/test/tls/server.crt") },
    (req, res) => {
      hits.push([req.headers.host, req.url, !!req.headers.authorization]);
      if (req.headers.host === names[0] && req.url === "/example/books/tar.gz/main") {
        if (version === "broken") return res.end("truncated");
        const payload = readFileSync("/test/" + version + ".tgz");
        if (pauseDownload) {
          const pause = pauseDownload;
          pauseDownload = undefined;
          return pause(() => res.end(payload));
        }
        return res.end(payload);
      }
      if (req.headers.host === names[1] && req.url === "/example/books/main/devilsystem.json")
        return res.end(readFileSync("/test/marker.json"));
      if (req.headers.host === names[2] && req.url === "/pic.png") return res.end(png);
      if (req.headers.host === names[2] && req.url === "/redirect") {
        res.writeHead(302, { location: "https://raw.githubusercontent.com/denied" });
        return res.end();
      }
      res.writeHead(404);
      res.end();
    }
  );
  server.listen(443, "127.0.0.1");
  await once(server, "listening");
  try {
    for (const mode of ["node", "rust"]) {
      version = "1.0.0";
      hits.length = 0;
      if (mode === "rust") process.env.DEVILS_TEST_GAME_BIN = "/devils-toys";
      else delete process.env.DEVILS_TEST_GAME_BIN;
      await runSmoke(
        mode + " isolated system imports, marker checks and theme images",
        async ({ base: origin, json, bytes, login }) => {
          const password = "demo-password-alfresco";
          const username = "Editor";
          await json(
            "/api/setup",
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ username, password })
            },
            201
          );
          const { headers, account } = await login(username, password);
          const post = async (path, data, status = 200) => {
            const res = await fetch(origin + path, { method: "POST", headers, body: JSON.stringify(data) });
            const body = await res.json();
            assert.equal(res.status, status, path + " " + (body.error ?? "") + ", fixture requests " + hits.length);
            return { body };
          };
          const base = "/api/admin/systems";
          const repo = "example/books";
          const first = await post(base + "/import", { repository: repo, ref: "main" }, 201);
          assert.equal(first.body.system.version, "1.0.0");
          assert.equal(first.body.source.revision, "example-1.0.0");
          assert.equal(first.body.replaced, false);
          const entry = async () => (await json(base, { headers })).body.systems.find((row) => row.id === "toybox");
          const updates = (await json(base + "/updates", { headers })).body.systems;
          assert.equal(updates.find((row) => row.id === "toybox").state, "newer");
          // The installed row can change between checking the marker and
          // receiving the archive. An in-flight CLI request must not overwrite
          // a separate installation, even when it uses the same repository.
          const { body: credential } = await json(
            "/api/account/cli-keys",
            {
              method: "POST",
              headers: { ...headers, "X-TDT-Keys": "1", "X-TDT-Account": String(account.id) },
              body: JSON.stringify({ label: "Update test", days: 1 })
            },
            201
          );
          const update = (body) =>
            json(
              base + "/toybox/update",
              {
                method: "POST",
                headers: { authorization: "Bearer " + credential.key, "content-type": "application/json" },
                body: JSON.stringify(body)
              },
              400
            );
          assert.match((await update({ reinstall: "true" })).body.error, /reinstall option/);
          version = "1.0.1";
          const arrived = new Promise((resolve) => {
            pauseDownload = resolve;
          });
          const pending = update({});
          const deliver = await Promise.race([
            arrived,
            pending.then(() => {
              throw Error("Update returned before downloading");
            })
          ]);
          try {
            version = "1.0.0";
            await post(base + "/import", { repository: repo, ref: "main" });
          } finally {
            deliver();
          }
          assert.match((await pending).body.error, /installed system changed/);
          assert.equal((await entry()).version, "1.0.0");
          version = "broken";
          await post(base + "/toybox/update", {}, 400);
          assert.equal((await entry()).version, "1.0.0");
          version = "1.0.1";
          const replaced = await post(base + "/toybox/update", {});
          assert.equal(replaced.body.replaced, true);
          assert.equal(replaced.body.source.repository, repo);
          assert.equal(replaced.body.source.revision, "example-1.0.1");
          assert.equal((await entry()).version, "1.0.1");
          const image = "/api/management/themes/image";
          const result = await bytes(image, {
            method: "POST",
            headers,
            body: JSON.stringify({ url: "https://pictures.test/pic.png" })
          });
          assert.equal(result.response.headers.get("content-type"), "image/png");
          // Each host re-encodes the raster. Compare decoded pixels and removed metadata.
          assert.equal(result.response.headers.get("x-content-type-options"), "nosniff");
          const pixels = async (b) => sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
          assert.deepEqual(await pixels(result.bytes), await pixels(png));
          assert((await sharp(png).metadata()).exif);
          assert.equal((await sharp(result.bytes).metadata()).exif, undefined);
          await post(image, { url: "https://pictures.test/redirect" }, 400);
          assert(!hits.some(([, path, auth]) => auth || path === "/denied"));
          assert.equal(hits.filter(([host]) => host === names[0]).length, 5);
        },
        {
          env: {
            // Docker may inject a client proxy. Every fixture host resolves to loopback.
            NO_PROXY: loopback,
            no_proxy: loopback,
            SSL_CERT_FILE: cert,
            NODE_EXTRA_CA_CERTS: cert,
            DEVILS_TOYS_GITHUB_TOKEN: "fixture-only",
            DEVILS_TOYS_THEME_HOSTS: names[2]
          }
        }
      );
    }
    if (existsSync("/tdt")) {
      server.closeAllConnections();
      server.removeAllListeners("request");
      await cliSystems("/tdt", server, "/devils-toys", {
        NO_PROXY: loopback,
        no_proxy: loopback,
        SSL_CERT_FILE: cert,
        NODE_EXTRA_CA_CERTS: cert
      });
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
if (process.argv[2] === "--inside") await isolated();
else launch(process.argv[2]);
