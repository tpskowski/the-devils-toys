// node scripts/cli-systems.mjs /path/to/tdt
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync, spawnSync } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MINIMAL_SYSTEM, runSmoke } from "./harness.mjs";

const exe = process.argv[2];
assert.ok(exe, "Provide the path to the Rust tdt executable.");
await runSmoke(
  "Headless CLI system installs and updates",
  async ({ base, dataDir, request, login, bundleSystemRepo }) => {
    if (process.env.DEVILS_TEST_GAME_BIN) {
      assert.ok(
        process.send && process.env.DEVILS_CLI_ISOLATED_SOURCE === "1",
        "Test a native server only in the isolated source harness."
      );
      const ready = once(process, "message");
      process.send({ dataDir });
      const [reply] = await ready;
      assert.equal(reply, "ready");
    }
    const credentials = { username: "SystemAdmin", password: "test-system-admin-password" };
    await request(
      "/api/setup",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(credentials)
      },
      201
    );
    const admin = await login(credentials.username, credentials.password);
    const { key } = await request(
      "/api/account/cli-keys",
      {
        method: "POST",
        headers: { ...admin.headers, "X-TDT-Keys": "1", "X-TDT-Account": String(admin.account.id) },
        body: JSON.stringify({ label: "Installer", days: 1 })
      },
      201
    );
    function tdt(args, expected = 0, plain = false) {
      const result = spawnSync(exe, plain ? args : [...args, "--json"], {
        env: { ...process.env, TDT_HOST: base, TDT_KEY: key, TDT_CONFIG_DIR: path.join(dataDir, "cli") },
        encoding: "utf8",
        timeout: 30000,
        input: ""
      });
      if (result.error) throw result.error;
      assert.ok(!result.stdout.includes(key) && !result.stderr.includes(key));
      assert.equal(result.status, expected, args.join(" ") + " " + result.stderr);
      if (expected) assert.equal(result.stdout, "");
      const answer = expected ? result.stderr : result.stdout;
      return plain ? answer : JSON.parse(answer);
    }
    const system = (args, ...options) => tdt(["admin", "system", ...args], ...options);
    const root = path.join(dataDir, "box");
    const zip = path.join(dataDir, "test box.devilsystem.zip");
    const jsonFile = async (file) => JSON.parse(await readFile(file, "utf8"));
    const markerFile = path.join(root, "devilsystem.json");
    const systemFile = path.join(root, "system.json");
    const installedFile = path.join(dataDir, "systems", "plainbox", "system.json");
    await cp(MINIMAL_SYSTEM, root, { recursive: true });
    const marker = await jsonFile(markerFile);
    const definition = await jsonFile(systemFile);
    const writeJson = (file, data) => writeFile(file, JSON.stringify(data));
    async function release(version, note = "") {
      await writeJson(markerFile, {
        ...marker,
        formatVersion: 2,
        version,
        breaking: Boolean(note),
        releaseNotes: note ? [note] : []
      });
      await writeJson(systemFile, { ...definition, tagline: "Release " + version });
      await writeFile(zip, (await bundleSystemRepo(root)).zip);
      execFileSync("tar", ["-czf", "release.tar.gz", "box"], { cwd: dataDir });
    }
    async function snapshot() {
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"), { readOnly: true });
      try {
        return {
          row: db.prepare("SELECT * FROM systems WHERE id = ?").get("plainbox"),
          content: await readFile(installedFile, "utf8")
        };
      } finally {
        db.close();
      }
    }
    await writeJson(path.join(dataDir, "catalog.json"), {
      formatVersion: 1,
      systems: [{ id: "plainbox", name: "Plainbox", repository: "example/box", ref: "release/test", version: "0.1" }]
    });
    const file = ["install", zip];
    const update = ["update", "plainbox"];
    const repo = ["install", "--repo", "example/box", "--ref", "release/test"];
    const ack = (fingerprint) => ["--acknowledge-breaking", fingerprint];
    await release("1.0");
    assert.equal(tdt(["status"]).cli.systemInstall, true);
    assert.deepEqual(system(["list"]).systems, []);
    assert.equal(system(file).replaced, false);
    assert.equal(system(update).update.state, "unsourced");
    const room = tdt(["room", "create", "Ongoing game", "--system", "plainbox"]).room;
    const before = await snapshot();
    await writeFile(zip, "invalid archive");
    assert.ok(system(file, 5).error);
    assert.deepEqual(await snapshot(), before);
    await release("1.1", "Read the migration guide.");
    const warning = system(file, 5);
    assert.equal(warning.code, "breaking_system_change");
    assert.match(warning.change.fingerprint, /^[a-f0-9]{64}$/);
    assert.deepEqual(warning.change.notes, ["Read the migration guide."]);
    const text = system(file, 5, true);
    assert.ok(text.includes(warning.change.fingerprint) && text.includes(warning.change.notes[0]));
    await release("1.1", "New migration instructions.");
    const changed = system([...file, ...ack(warning.change.fingerprint)], 5);
    assert.notEqual(changed.change.fingerprint, warning.change.fingerprint);
    assert.deepEqual(await snapshot(), before);
    await release("1.2");
    assert.match(system([...file, ...ack(changed.change.fingerprint)], 5).error, /reviewed release changed/);
    assert.deepEqual(await snapshot(), before);
    await release("1.1", "New migration instructions.");
    assert.equal(system([...file, ...ack(changed.change.fingerprint)]).breakingAcknowledged, true);
    assert.equal((await jsonFile(installedFile)).tagline, "Release 1.1");

    await release("1.9");
    assert.equal(system(["catalog"]).systems[0].id, "plainbox");
    const catalog = system(["install", "--catalog", "plainbox"]);
    assert.equal(catalog.system.version, "1.9");
    assert.equal(catalog.source.ref, "release/test");
    assert.equal(system(update).update.state, "current");
    await release("1.10");
    const upgraded = system(update);
    assert.equal(upgraded.from, "1.9");
    assert.equal(upgraded.system.version, "1.10");
    assert.equal(upgraded.source.repository, "example/box");
    assert.equal(upgraded.source.ref, "release/test");
    assert.equal((await jsonFile(installedFile)).tagline, "Release 1.10");
    assert.equal(tdt(["room", "show", "--room", String(room.id)]).room.system, "plainbox");
    const stable = await snapshot();
    await writeJson(markerFile, marker);
    assert.equal(system(update).update.state, "unknown");
    assert.deepEqual(await snapshot(), stable);
    await release("1.0");
    assert.equal(system(update).update.state, "differs");
    assert.deepEqual(await snapshot(), stable);
    assert.equal(system([...update, "--reinstall"]).system.version, "1.0");
    await release("2.0", "Back up the game.");
    const review = system(update, 5);
    assert.equal(review.change.toVersion, "2.0");
    await release("2.1", "Back up and migrate.");
    const fresh = system([...update, ...ack(review.change.fingerprint)], 5);
    assert.equal(fresh.change.toVersion, "2.1");
    assert.equal(system([...update, ...ack(fresh.change.fingerprint)]).system.version, "2.1");
    await release("3.0");
    assert.equal(system(["install", "--repo", "example/box", "--ref", "abcdef123"]).source.ref, "abcdef123");
    assert.equal(system(update).update.state, "pinned");
    assert.equal(system(repo).source.ref, "release/test");
    // The archive has gone backwards since the marker was checked.
    const original = await snapshot();
    await release("1.0");
    await writeJson(markerFile, { ...marker, version: "4.0" });
    assert.match(system(update, 5).error, /release changed/);
    assert.deepEqual(await snapshot(), original);
  },
  {
    env: {
      NODE_OPTIONS: "--import=" + new URL("./cli-system-upstream.mjs", import.meta.url).href,
      DEVILS_TOYS_SYSTEM_HOSTS: "raw.githubusercontent.com,codeload.github.com",
      DEVILS_TOYS_SYSTEM_CATALOG_URL: "https://raw.githubusercontent.com/example/catalog/main/index.json",
      DEVILS_TOYS_SYSTEM_CATALOG_TTL: "0"
    }
  }
);
