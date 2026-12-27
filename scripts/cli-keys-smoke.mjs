import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { runSmoke } from "./harness.mjs";

await runSmoke(
  "CLI keys",
  async ({ setup, request, json, tablesJson, login, dataDir, serverOutput }) => {
    const admin = await setup("CliAdmin", "test-admin-for-cli");
    const keys = "/api/account/cli-keys";
    const browser = (user) => ({ ...user.headers, "X-TDT-Keys": "1", "X-TDT-Account": String(user.account.id) });
    const issue = async (user) => {
      const { response, body } = await json(
        keys,
        { method: "POST", headers: browser(user), body: JSON.stringify({ label: "Test laptop", days: 30 }) },
        201
      );
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.match(body.key, /^tdt_[A-Za-z0-9_-]{43}$/);
      return { ...body, headers: { authorization: "Bearer " + body.key, "content-type": "application/json" } };
    };
    assert.deepEqual((await request("/api/status")).cli, { version: 1, auth: ["key"], systemInstall: true, gm: true });
    assert.equal((await tablesJson("/api/status")).body.cli, undefined);
    await json(keys, { headers: admin.headers }, 403);
    await json(keys, { headers: { ...admin.headers, "X-TDT-Keys": "1" } }, 409);
    await json(keys, { headers: { ...browser(admin), "sec-fetch-site": "cross-site" } }, 403);
    await json(keys, { method: "POST", headers: browser(admin), body: JSON.stringify({ label: "", days: -1 }) }, 400);
    const key = await issue(admin);
    const me = "/api/me";
    assert.deepEqual((await request(me, { headers: key.headers })).account, admin.account);
    await json(me, { headers: { ...key.headers, cookie: admin.cookie } }, 401);
    await json(me, { headers: { authorization: "Bearer invalid" } }, 401);
    await tablesJson(me, { headers: key.headers }, 401);
    await json(keys, { headers: key.headers }, 403);
    await json("/api/accounts", { headers: key.headers }, 403);
    await json("/api/logout", { headers: key.headers, method: "POST" }, 403);
    const listed = await request(keys, { headers: browser(admin) });
    assert.ok(listed.keys[0].lastUsedAt);
    assert.deepEqual(Object.keys(listed.keys[0]).sort(), ["createdAt", "expiresAt", "id", "label", "lastUsedAt"]);
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
    try {
      const row = db.prepare("SELECT secret_hash FROM cli_keys WHERE id=?").get(key.id);
      assert.match(row.secret_hash, /^[a-f0-9]{64}$/);
      const expired = await issue(admin);
      db.prepare("UPDATE cli_keys SET expires_at='2001-01-01' WHERE id=?").run(expired.id);
      await json(me, { headers: expired.headers }, 401);
    } finally {
      db.close();
    }

    await request(
      "/api/accounts",
      {
        method: "POST",
        headers: admin.headers,
        body: JSON.stringify({ username: "CliGM", role: "gm", password: "test-password-cli" })
      },
      201
    );
    const gm = await login("CliGM", "test-password-cli");
    const gmKey = await issue(gm);
    const maintenance = (enabled) =>
      request("/api/management/maintenance", {
        method: "PUT",
        headers: admin.headers,
        body: JSON.stringify({ enabled })
      });
    await maintenance(true);
    await request("/api/admin/systems", { headers: key.headers });
    const blocked = await request(
      "/api/rooms",
      { method: "POST", headers: gmKey.headers, body: JSON.stringify({ name: "Blocked", system: "toybox" }) },
      503
    );
    assert.equal(blocked.code, "MAINTENANCE");
    await maintenance(false);
    assert.equal((await request(keys, { headers: browser(gm) })).keys[0].lastUsedAt, null);
    assert.deepEqual((await request("/api/rooms", { headers: gm.headers })).rooms, []);
    const stale = { ...browser(admin), "X-TDT-Account": String(gm.account.id) };
    const before = await request(keys, { headers: browser(admin) });
    assert.equal(before.account.id, admin.account.id);
    await json(keys, { headers: stale }, 409);
    await json(keys, { method: "POST", headers: stale, body: JSON.stringify({ label: "Stale", days: 7 }) }, 409);
    await json(keys + "/" + key.id, { method: "DELETE", headers: stale }, 409);
    assert.deepEqual(await request(keys, { headers: browser(admin) }), before);
    await json(keys + "/" + key.id, { method: "DELETE", headers: browser(gm) }, 404);
    const { room } = await request(
      "/api/rooms",
      { method: "POST", headers: gmKey.headers, body: JSON.stringify({ name: "Friday", system: "toybox" }) },
      201
    );
    const config = "/api/room-config/" + room.id;
    const scope = "/api/rooms/" + room.id;
    await request(scope + "/npcs", { headers: gmKey.headers });
    await json(scope + "/npcs", { headers: { ...key.headers, "X-TDT-View-Private": "1" } }, 403);
    const privateRoom = await request(
      "/api/rooms",
      {
        method: "POST",
        headers: key.headers,
        body: JSON.stringify({ name: "Private", system: "toybox" })
      },
      201
    );
    for (const operation of ["/npcs/1/copy-to", "/items/copy-to"]) {
      await json(
        scope + operation,
        {
          method: "POST",
          headers: gmKey.headers,
          body: JSON.stringify({ roomId: privateRoom.room.id })
        },
        403
      );
      await json(
        "/api/rooms/" + privateRoom.room.id + operation,
        {
          method: "POST",
          headers: { ...key.headers, "X-TDT-View-Private": "1" },
          body: JSON.stringify({ roomId: room.id })
        },
        403
      );
    }
    await json(scope + "/characters/1/claim", { method: "POST", headers: gmKey.headers }, 403);
    await json("/api/management", { headers: gmKey.headers }, 403);
    await request(config, { headers: gmKey.headers });
    await json(config, { headers: key.headers }, 403);
    await request(config, { headers: { ...key.headers, "X-TDT-View-Private": "1" } });
    assert.deepEqual(
      (await request("/api/rooms", { headers: key.headers })).rooms.map((r) => r.id),
      [privateRoom.room.id]
    );
    await request("/api/admin/systems", { headers: key.headers });
    await json("/api/admin/systems", { headers: gmKey.headers }, 403);
    await json("/api/admin/systems/catalog", { headers: gmKey.headers }, 403);
    for (const suffix of ["", "/import", "/toybox/update"]) {
      await json("/api/admin/systems" + suffix, { method: "POST", headers: gmKey.headers }, 403);
    }
    await json("/api/admin/systems/toybox", { method: "DELETE", headers: key.headers }, 403);
    await json("/api/admin/systems/toybox/export", { headers: key.headers }, 403);

    // Temporary elevated access belongs exclusively to the browser session.
    await json(
      "/api/rooms/" + room.id + "/members",
      { method: "POST", headers: gm.headers, body: JSON.stringify({ accountId: admin.account.id }) },
      201
    );
    const elevate = { method: "PUT", body: JSON.stringify({ enabled: true, confirmed: true }) };
    await json("/api/rooms/" + room.id + "/admin-access", { ...elevate, headers: key.headers }, 403);
    await json("/api/rooms/" + room.id + "/admin-access", { ...elevate, headers: admin.headers }, 204);
    await request(config, { headers: admin.headers });
    await json(scope + "/characters", { headers: key.headers }, 403);
    await json(config, { headers: { ...key.headers, "X-TDT-View-Private": "1" } }, 404);
    assert.deepEqual(
      (await request("/api/room-config/rooms", { headers: key.headers })).rooms.map((r) => r.id),
      [privateRoom.room.id]
    );

    const temporary = await issue(gm);
    await json(keys + "/" + temporary.id, { method: "DELETE", headers: browser(gm) }, 204);
    await json(me, { headers: temporary.headers }, 401);
    await json(
      "/api/management/players/" + gm.account.id + "/role",
      { method: "PATCH", headers: admin.headers, body: JSON.stringify({ role: "player", confirmRoomTransfer: true }) },
      204
    );
    assert.equal((await request(me, { headers: gmKey.headers })).account.role, "player");
    await json(scope + "/npcs", { headers: gmKey.headers }, 403);
    await json(config, { headers: { ...gmKey.headers, "X-TDT-View-Private": "1" } }, 403);
    await json(
      "/api/accounts/" + gm.account.id + "/password",
      { method: "PATCH", headers: admin.headers, body: JSON.stringify({ password: "new-test-password-for-cli" }) },
      204
    );
    await json(me, { headers: gmKey.headers }, 401);
    await json("/api/cli-keys/current", { method: "DELETE", headers: key.headers }, 204);
    await json(me, { headers: key.headers }, 401);
    await request(me, { headers: admin.headers });
    assert.ok(!serverOutput().includes(key.key));
  },
  { withTablesServer: true }
);
