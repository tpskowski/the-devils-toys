// Compare the public surface of the two services, then try every scoped
// room action as a player at another table. All IDs, accounts and records
// are local to the throwaway installations created by the smoke harness.
import { runSmoke } from "../harness.mjs";
import path from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const binary = path.resolve(process.argv[2]);
function routes(tables) {
  const args = tables ? ["routes", "--tables"] : ["routes"];
  const rows = JSON.parse(execFileSync(binary, args, { encoding: "utf8" }));
  return [...new Set(rows.map((r) => r.method + " " + r.path))];
}
const testRoutes = { game: routes(false), editor: routes(true) };
const publicPaths = new Set([
  "GET /api/themes",
  "GET /api/maintenance",
  "GET /api/status",
  "POST /api/logout",
  "GET /api/systems/schema"
]);
const hidden = "SecludedTable17742";
async function compare(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = process.env.DEVILS_TEST_TABLES_BIN = binary;
  else {
    delete process.env.DEVILS_TEST_GAME_BIN;
    delete process.env.DEVILS_TEST_TABLES_BIN;
  }
  const result = new Map();
  await runSmoke(
    (native ? "Rust" : "Node") + " access checks",
    async (h) => {
      let invalidCount = 0;
      async function invalid(url, cases, user) {
        for (const body of cases) {
          const label = "Malformed " + url + " #" + ++invalidCount;
          const reply = await fetch(h.base + url, {
            method: "POST",
            headers: user?.headers ?? { "content-type": "application/json" },
            body: JSON.stringify(body)
          });
          assert.equal(reply.status, 400, label);
          const payload = await reply.json();
          assert.equal(typeof payload.error, "string", label);
          result.set(label, [reply.status, payload]);
        }
      }
      const account = { username: "Fixture", password: "example-test-password" };
      const nameErrors = [
        [],
        {},
        { username: null },
        { username: 0 },
        { username: false },
        { username: " " },
        { username: "\uFEFF" },
        { username: [] },
        { username: {} }
      ];
      const passwordErrors = [undefined, null, true, {}, [], 120, ""].map((password) => ({ ...account, password }));
      const short = [...passwordErrors, ...["short", "🔔".repeat(65)].map((password) => ({ ...account, password }))];
      const newNames = [...nameErrors, { username: "x" }, { username: "a".repeat(33) }];
      await invalid("/api/setup", [...newNames, ...short]);
      const owner = await h.setup("AccessOwner", "access-test-password");
      const create = (route, data) =>
        h.request(route, { method: "POST", headers: owner.headers, body: JSON.stringify(data) }, 201);
      const room = async (name) => (await create("/api/rooms", { system: "toybox", name })).room.id;
      const closed = await room(hidden);
      const open = await room("PublicGame");
      const { invitation } = await create("/api/rooms/" + open + "/invitations", { username: "AccessPlayer" });
      const guest = await h.redeem(invitation.token, "access-player-password");
      await invalid("/api/login", [...nameErrors, ...passwordErrors]);
      const roles = [null, true, "GM", "unknown", 2, []].map((role) => ({ ...account, role }));
      const strictNames = ["space here", "éxample"].map((username) => ({ ...account, username }));
      const ids = [0, 1.5, -1, null, "1"].map((roomId) => ({ ...account, roomId }));
      await invalid("/api/accounts", [...newNames, ...short, ...roles, ...ids], owner);
      await invalid("/api/management/players", [...newNames, ...strictNames, ...short, ...roles], owner);
      await invalid("/api/rooms/" + closed + "/invitations", [...newNames, ...strictNames], owner);
      await invalid("/api/invitations/absent/redeem", short);
      const reset = [[], {}, ...[null, 1, false, [], "short", "a".repeat(44)].map((token) => ({ token }))];
      await invalid("/api/password-reset/open", reset);
      await invalid("/api/password-reset", [
        ...reset,
        ...short.map(({ password }) => ({ password, token: "a".repeat(43) }))
      ]);
      const known = "/api/rooms/" + closed;
      await create(known + "/messages", { body: hidden });
      async function record(service, role, method, pattern) {
        const base = service === "game" ? h.base : h.tablesBase;
        const url = pattern.replace(":roomId", String(closed)).replace(/:\w+/g, "128004");
        const label = [service, role, method, pattern].join(" ");
        const reply = await fetch(base + url, {
          method,
          redirect: "manual",
          headers: role === "anonymous" ? { "content-type": "application/json" } : guest.headers,
          body: method === "GET" ? undefined : "{}"
        });
        const type = reply.headers.get("content-type");
        const text = await reply.text();
        assert(!text.includes(hidden), label);
        assert(!reply.headers.has("location"), label);
        const value = [reply.status, type, reply.ok ? null : type?.includes("json") ? JSON.parse(text) : text];
        result.set(label, value);
        if (role === "anonymous" && publicPaths.has(method + " " + pattern)) assert(reply.ok, label);
        else assert(reply.status >= 400 && reply.status < 500, label);
      }
      for (const [service, routes] of Object.entries(testRoutes)) {
        for (const route of routes) {
          const [method, pattern] = route.split(" ");
          await record(service, "anonymous", method, pattern);
          if (
            pattern.includes(":roomId") ||
            pattern.startsWith("/api/management/") ||
            pattern.startsWith("/api/admin/")
          )
            await record(service, "other-player", method, pattern);
        }
      }
      await h.request(known, { headers: owner.headers });
      await h.request("/api/rooms/" + open, { headers: guest.headers });
    },
    { withTablesServer: true }
  );
  return result;
}
const expected = await compare(false);
const actual = await compare(true);
assert.equal(actual.size, expected.size);
for (const [label, value] of expected) assert.deepEqual(actual.get(label), value, label);
console.log("Matched", expected.size, "access scenarios across both ports.");
