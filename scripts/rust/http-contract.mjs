// Compare actual HTTP responses, including the implicit methods that
// aren't listed by either route manifest. Use throwaway installations.
import { runSmoke } from "../harness.mjs";
import path from "node:path";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const binary = path.resolve(process.argv[2]);
const list = (argv) =>
  new Set(JSON.parse(execFileSync(binary, ["routes", ...argv], { encoding: "utf8" })).map((r) => r.path));
const paths = { game: list([]), editor: list(["--tables"]) };
async function check(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = process.env.DEVILS_TEST_TABLES_BIN = binary;
  else {
    delete process.env.DEVILS_TEST_GAME_BIN;
    delete process.env.DEVILS_TEST_TABLES_BIN;
  }
  const replies = {};
  await runSmoke(
    (native ? "Rust" : "Node") + " HTTP edge cases",
    async (h) => {
      const gm = await h.setup("WebOwner", "sample-account-password");
      const create = async (route, body) =>
        h.request(route, { method: "POST", headers: gm.headers, body: JSON.stringify(body) }, 201);
      const room = (await create("/api/rooms", { system: "toybox", name: "Landing" })).room.id;
      const { invitation } = await create("/api/rooms/" + room + "/invitations", { username: "WebGuest" });
      const player = await h.redeem(invitation.token, "example-user-password");
      for (const [name, base, mb] of [
        ["game", h.base, 1],
        ["editor", h.tablesBase, 8]
      ]) {
        const get = (url, headers = {}, method = "GET") =>
          fetch(base + url, { method, headers: { cookie: gm.cookie, ...headers }, redirect: "manual" });
        const record = (view, item, value) => {
          replies[name + " " + view + " " + item] = value;
        };
        const index = await get("/");
        const html = await index.text();
        const js = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
        for (const url of [
          "/",
          "/index.html",
          "/rooms/7",
          "/assets/missing.png",
          "/favicon.svg",
          js,
          "/api/status",
          "/API/STATUS",
          "/api/status/",
          "/api/me",
          "/api/unknown"
        ]) {
          const response = await get(url);
          const label = url === js ? "script" : url;
          const bytes = Buffer.from(await response.arrayBuffer());
          const etag = response.headers.get("etag");
          assert.equal(response.status, 200, label);
          assert(etag, label);
          const type = response.headers.get("content-type");
          if (type.startsWith("text/html")) assert.equal(bytes.toString(), html);
          const head = await get(url, {}, "HEAD");
          assert.equal(head.status, response.status);
          assert.equal(head.headers.get("content-type"), type);
          assert.equal((await head.arrayBuffer()).byteLength, 0);
          assert.equal(Number(head.headers.get("content-length")), bytes.length, label);
          const cached = await get(url, { "if-none-match": etag, "cache-control": "max-age=0" });
          assert.equal(cached.status, 304, label);
          assert.equal((await cached.arrayBuffer()).byteLength, 0);
          record("GET/HEAD/conditional", label, [
            type,
            response.headers.get("accept-ranges"),
            response.headers.get("cache-control")
          ]);
          if (!type.startsWith("application/json")) {
            const part = await get(url, { range: "bytes=2-49" });
            assert.equal(part.status, 206, label);
            assert.equal(part.headers.get("content-range"), "bytes 2-49/" + bytes.length);
            assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(2, 50));
            const whole = await get(url, { range: "bytes=2-49", "if-range": '"another-tag"' });
            assert.equal(whole.status, 200, label);
            assert.equal((await whole.arrayBuffer()).byteLength, bytes.length);
          }
        }
        for (const url of [...paths[name], "/api/unknown", "/deep/link"]) {
          const concrete = url.replace(/:\w+/g, "812343");
          for (const [user, headers] of [
            ["anonymous", {}],
            ["admin", { cookie: gm.cookie, "x-tdt-keys": "1", "x-tdt-account": String(gm.account.id) }],
            ["player", { cookie: player.cookie }]
          ]) {
            const res = await fetch(base + concrete, { method: "OPTIONS", headers });
            const body = await res.text();
            const allow = res.headers.get("allow");
            assert(!res.headers.has("access-control-allow-origin"));
            if (res.status === 200) assert.equal(body, allow);
            record("OPTIONS " + user, url, [res.status, allow, res.headers.get("content-type"), body]);
          }
        }
        const badMethod = await get("/api/me", {}, "DELETE");
        assert.equal(badMethod.status, 404);
        await badMethod.arrayBuffer();
        // Express currently forwards parse errors to the generic 500 handler.
        // Keep explicit 4xx responses in the new host and no SPA fallback.
        for (const malformed of ["%FF", "%ZZ"]) {
          const res = await get("/api/table-sets/" + malformed);
          assert.equal(res.status, native ? 400 : 500);
          assert.equal(typeof (await res.json()).error, "string");
        }
        for (const [body, status] of [
          ["{", 400],
          ["true", 400],
          [JSON.stringify({ text: "x".repeat(mb * 1024 ** 2) }), 413]
        ]) {
          const res = await fetch(base + "/api/logout", { method: "POST", headers: gm.headers, body });
          assert.equal(res.status, native ? status : 500);
          assert.equal(typeof (await res.json()).error, "string");
        }
        const me = await get("/api/me");
        assert.equal((await me.json()).account.id, gm.account.id);
      }
    },
    { withTablesServer: true }
  );
  return replies;
}
const reference = await check(false);
const candidate = await check(true);
for (const [label, reply] of Object.entries(reference)) assert.deepEqual(candidate[label], reply, label);
console.log("Matched " + Object.keys(reference).length + " HTTP response groups across both ports.");
