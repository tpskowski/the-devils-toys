// Exercise the real HTTP hosts on disposable SQLite trees. None of the three
// one-time actions should be won twice, even if both requests start together.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runSmoke, FIXTURE_SYSTEM } from "../harness.mjs";

const binary = process.argv[2];
if (binary) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
await runSmoke(
  "One-time account actions and session expiry",
  async ({ base, dataDir, json, login, installSystem, cookieOf, jsonHeaders }) => {
    const password = "Example-passphrase-1234";
    const post = (value, headers = { "content-type": "application/json" }) => ({
      method: "POST",
      headers,
      body: JSON.stringify(value)
    });
    async function twice(url, first, second, expected) {
      const responses = await Promise.all([first, second].map((body) => fetch(base + url, post(body))));
      assert.deepEqual(responses.map((r) => r.status).sort(), expected);
      const result = responses.find((r) => r.ok);
      await Promise.all(responses.filter((r) => !r.ok).map((r) => r.text()));
      return result;
    }
    const welcome = await twice(
      "/api/setup",
      { username: "First", password },
      { username: "Second", password },
      [201, 409]
    );
    const admin = cookieOf(welcome, "Setup");
    await welcome.json();
    const headers = jsonHeaders(admin);
    const accounts = async () => (await json("/api/accounts", { headers })).body.accounts;
    assert.equal((await accounts()).length, 1);
    await installSystem(admin, FIXTURE_SYSTEM);
    const room = (await json("/api/rooms", post({ name: "New table", system: "toybox" }, headers), 201)).body.room;
    const invitation = (
      await json("/api/rooms/" + room.id + "/invitations", post({ username: "Invitee" }, headers), 201)
    ).body.invitation;
    const claim = await twice(
      "/api/invitations/" + invitation.token + "/redeem",
      { password },
      { password },
      [200, 410]
    );
    const player = (await claim.json()).account;
    const cookie = cookieOf(claim, "Redeem");
    const second = await login("Invitee", password);
    const owner = "/api/management/players/" + player.id;
    const makeReset = async () => (await json(owner + "/password-reset", post({}, headers))).body.token;
    const old = await makeReset();
    const token = await makeReset();
    const invalid = await json("/api/password-reset/open", post({ token: old }, second.headers), 400);
    assert.match(invalid.response.headers.get("cache-control") ?? "", /no-store/);
    await json("/api/me", { headers: second.headers }, 401);
    assert.equal((await json("/api/password-reset/open", post({ token }))).body.username, "Invitee");
    assert.equal((await json("/api/me", { headers: { cookie } })).body.account.username, "Invitee");
    const change = { token, password: "Another-secure-example" };
    const reset = await twice("/api/password-reset", change, change, [204, 400]);
    assert.match(reset.headers.get("cache-control") ?? "", /no-store/);
    await json("/api/me", { headers: { cookie } }, 401);
    await json("/api/password-reset/open", post({ token }), 400);
    await json("/api/login", post({ username: "Invitee", password }), 401);
    const current = await login("Invitee", change.password);
    await json("/api/accounts", { headers: current.headers }, 403);
    const pending = await makeReset();
    await json("/api/accounts/" + player.id + "/password", { ...post({ password }, headers), method: "PATCH" }, 204);
    await json("/api/password-reset/open", post({ token: pending }), 400);
    await json("/api/me", { headers: current.headers }, 401);
    if (binary) {
      await json("/api/accounts", post({ username: "Unseated", password, roomId: room.id + 1000 }, headers), 403);
      assert.equal((await accounts()).length, 2, "An invalid seat must leave no account behind");
    }
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE is_admin=1").get().n, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM memberships WHERE account_id=?").get(player.id).n, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE account_id=?").get(player.id).n, 0);
      assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    } finally {
      db.close();
    }
  }
);
