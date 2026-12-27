import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { PassThrough } from "node:stream";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { runSmoke } from "./harness.mjs";

await runSmoke(
  "Maintenance across the game, editor and CLI",
  async (harness) => {
    const { setup, login, redeem, json, tablesJson, connect, waitFor, restartServers, stopGameServer, dataDir } =
      harness;
    const password = "maintenance-test-password";
    const admin = await setup("MaintenanceAdmin", password);
    const native = process.env.DEVILS_TEST_GAME_BIN;
    const cli = async (...args) =>
      (
        await promisify(execFile)(
          native ?? process.execPath,
          [...(native ? [] : ["server/accounts.mjs"]), "maintenance", ...args],
          {
            env: { ...process.env, DEVILS_TOYS_DATA_DIR: dataDir }
          }
        )
      ).stdout;
    const pathControl = "/api/management/maintenance";
    const post = (user, data) => ({
      method: "POST",
      headers: user?.headers ?? { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    const change = (user, enabled, message) => ({ ...post(user, { enabled, message }), method: "PUT" });
    const status = "/api/maintenance";
    for (const request of [json, tablesJson]) {
      assert.deepEqual((await request(status)).body, { enabled: false, message: "", isAdmin: false });
    }
    assert.match(await cli("status"), /disabled/);
    await json("/api/accounts", post(admin, { username: "MaintGM", password, role: "gm" }), 201);
    const gm = await login("MaintGM", password);
    const room = (await json("/api/rooms", post(gm, { name: "Test Room", system: "toybox" }), 201)).body.room;
    const roomUrl = `/api/rooms/${room.id}`;
    const invitation = (await json(`${roomUrl}/invitations`, post(gm, { username: "MaintPlayer" }), 201)).body
      .invitation;
    const player = await redeem(invitation.token, password);
    const alice = await connect(player.cookie, room.id);
    const director = await connect(gm.cookie, room.id);
    const ping = JSON.stringify({ type: "scene-ping", x: 0.4, y: 0.3 });
    await waitFor(alice.events, "presence");
    await waitFor(director.events, "presence");
    await json(pathControl, change(undefined, true), 401);
    for (const user of [gm, player]) await json(pathControl, change(user, true), 403);
    await json(pathControl, change(admin, true, "x".repeat(501)), 400);
    await json(pathControl, change(admin, "false"), 400);
    const resetLink = async (id) =>
      (await json(`/api/management/players/${id}/password-reset`, post(admin, {}))).body.token;
    const playerReset = await resetLink(player.account.id);
    const recoveryAdmin = (
      await json("/api/accounts", post(admin, { username: "RecoveryAdmin", password, role: "admin" }), 201)
    ).body.account;
    const adminReset = await resetLink(recoveryAdmin.id);
    const reason = "Installing a new game system.";
    // Begin a real disk-backed upload before the pause and finish it after.
    // Both implementations stage multipart uploads on disk. Include the
    // separate incoming directory when the native host is in use.
    const files = () =>
      ["uploads", "incoming"]
        .flatMap((name) => {
          const dir = path.join(dataDir, name);
          return existsSync(dir) ? readdirSync(dir, { recursive: true }).map((file) => path.join(name, file)) : [];
        })
        .sort();
    const beforeUpload = files();
    const stream = new PassThrough();
    const streaming = json(
      `${roomUrl}/media`,
      {
        method: "POST",
        headers: { cookie: gm.cookie, "Content-Type": "multipart/form-data; boundary=hold" },
        body: stream,
        duplex: "half"
      },
      503
    );
    stream.write(
      '--hold\r\nContent-Disposition: form-data; name="kind"\r\n\r\nreference\r\n--hold\r\nContent-Disposition: form-data; name="file"; filename="slow.md"\r\nContent-Type: text/markdown\r\n\r\nUnpublished draft'
    );
    try {
      for (let i = 0; i < 100 && files().length === beforeUpload.length; i++) await harness.sleep(25);
      assert.ok(files().length > beforeUpload.length);
      await json(pathControl, change(admin, true, reason));
    } finally {
      stream.end("\r\n--hold--\r\n");
    }
    assert.equal((await streaming).body.code, "MAINTENANCE");
    assert.deepEqual(files(), beforeUpload);
    const paused = (event) => event.type === "maintenance" && event.enabled;
    assert.equal((await waitFor(alice.events, paused)).message, reason);
    await waitFor(director.events, paused);
    alice.events.length = director.events.length = 0;
    alice.socket.send(ping);
    director.socket.send(ping);
    for (const client of [alice, director]) {
      assert.equal((await waitFor(client.events, paused)).code, "MAINTENANCE");
      assert.ok(!client.events.some((e) => e.type === "scene-ping"));
    }
    const blocked = async (request, url, init) => {
      const { response, body } = await request(url, init, 503);
      assert.equal(body.code, "MAINTENANCE");
      assert.equal(body.error, reason);
      assert.equal(response.headers.get("set-cookie"), null);
    };
    const createSet = (user) =>
      post(user, {
        name: "Rumours",
        markdown: "# Rumours\n\n## Tavern\n\n| d6 | Rumour |\n| --- | --- |\n| 1-6 | Quiet. |\n"
      });
    const message = (user) => post(user, { body: "Do not replay" });
    const upload = () => {
      const form = new FormData();
      form.append("kind", "reference");
      form.append("file", new Blob(["Unpublished"], { type: "text/markdown" }), "notes.md");
      return { method: "POST", headers: { cookie: gm.cookie }, body: form };
    };
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"), { readOnly: true });
    const snapshot = () => ({
      files: files(),
      rows: ["accounts", "sessions", "password_resets", "messages", "media", "table_sets"].map((table) =>
        db.prepare("SELECT * FROM " + table).all()
      )
    });
    try {
      const original = snapshot();
      for (const request of [json, tablesJson]) {
        assert.deepEqual((await request(status, { headers: admin.headers })).body, {
          enabled: true,
          message: reason,
          isAdmin: true
        });
        await blocked(request, "/api/login", post(null, { username: "MaintGM", password }));
        await blocked(request, "/api/table-sets", createSet(gm));
        await blocked(request, "/api/logout", post(player, {}));
      }
      for (const user of [gm, player]) {
        await blocked(json, `${roomUrl}/messages`, message(user));
        await blocked(json, pathControl, change(user, false));
      }
      await blocked(json, `${roomUrl}/messages`, { method: "DELETE", headers: gm.headers });
      await blocked(json, `${roomUrl}/media`, upload());
      await blocked(tablesJson, "/api/table-import", upload());
      await blocked(json, "/api/password-reset/open", post(player, { token: playerReset }));
      await blocked(json, "/api/password-reset", post(null, { token: playerReset, password }));
      await blocked(json, "/api/setup", post(null, { username: "Other", password }));
      assert.deepEqual(snapshot(), original);
    } finally {
      db.close();
    }

    await json("/api/password-reset/open", post(null, { token: adminReset }));
    const recovered = password + "-changed";
    await json("/api/password-reset", post(null, { token: adminReset, password: recovered }), 204);
    const owner = await login(recoveryAdmin.username, recovered);
    await tablesJson("/api/login", post(null, { username: recoveryAdmin.username, password: recovered }));
    await tablesJson("/api/table-sets", createSet(owner), 201);
    assert.match(await cli("status"), /Installing a new game system/);
    await cli("disable");
    await waitFor(director.events, (e) => e.type === "maintenance" && !e.enabled);
    assert.equal((await json(`${roomUrl}/messages`, { headers: gm.headers })).body.messages.length, 0);
    alice.socket.send(ping);
    await waitFor(director.events, "scene-ping");
    await json(`${roomUrl}/messages`, message(player), 201);
    await cli("enable", reason);
    await blocked(json, `${roomUrl}/messages`, message(gm));
    await restartServers();
    await blocked(json, `${roomUrl}/messages`, message(player));
    await blocked(tablesJson, "/api/table-sets", createSet(gm));
    await json(pathControl, change(owner, false));
    assert.equal((await tablesJson(status)).body.enabled, false);
    assert.equal((await json(`${roomUrl}/messages`, { headers: gm.headers })).body.messages.length, 1);
    await stopGameServer();
    await cli("enable");
    assert.equal((await tablesJson(status)).body.enabled, true);
    await cli("disable");
    assert.equal((await tablesJson(status)).body.enabled, false);
  },
  { withTablesServer: true }
);
