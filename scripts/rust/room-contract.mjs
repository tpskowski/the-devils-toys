// Compare complete JSON (except dates and generated event IDs) and exact
// project document bytes on a fresh Node server and a fresh native server.
import { runSmoke } from "../harness.mjs";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = {};
  const save = (key, value) => {
    if (Buffer.isBuffer(value)) value = createHash("sha256").update(value).digest("hex");
    results[key] = JSON.parse(
      JSON.stringify(value, (k, v) => {
        if (k === "createdAt" || k === "updatedAt" || k === "installedAt" || k === "expiresAt") return;
        if (k === "id" && typeof v === "string" && /^[0-9a-f-]{36}$/.test(v)) return "generated";
        return v;
      })
    );
  };
  await runSmoke(
    (native ? "Rust" : "Node") + " rooms, effective roles and preview",
    async ({ json, bytes, setup, redeem, upload }) => {
      const gm = await setup("Keeper", "example-strong-password");
      const action = async (method, url, value, status = 200, user = gm) =>
        (await json(url, { method, headers: user.headers, body: JSON.stringify(value) }, status)).body;
      const post = (path, body, status = 201, user = gm) => action("POST", path, body, status, user);
      const get = async (url, user = gm, expected = 200) => (await json(url, { headers: user.headers }, expected)).body;
      const first = await post("/api/rooms", { system: "toybox", name: "L'Île éclair ⚔" });
      const second = await post("/api/rooms", { system: "plainbox", name: "L'Île éclair ⚔" });
      save("first", first);
      save("next", second);
      const room = first.room.id;
      const prefix = "/api/rooms/" + room;
      const invitation = (await post(prefix + "/invitations", { username: "Observer" })).invitation;
      const player = await redeem(invitation.token, "example-player-password");
      for (const document of ["credits", "changelog", "notice", "devils-tables"]) {
        save(document, (await bytes("/api/project/" + document, { headers: player.headers })).bytes);
      }
      const help = await get("/api/help", player);
      save("help", Buffer.from(JSON.stringify(help)));
      await action("PATCH", prefix, { calendarEnabled: true, mapNotationEnabled: true }, 204);
      const calendar = (await get(prefix)).room.calendar;
      save(
        "calendar",
        await action("PUT", prefix + "/calendar", {
          ...calendar,
          year: -1,
          segmentNames: ["First", "Last"],
          segmentsPerDay: 2,
          segment: 1
        })
      );
      await action("PUT", prefix + "/calendar", calendar, 409);
      const event = { name: "GM-only event", year: 1, month: 1, day: 2, hidden: true };
      await post(prefix + "/calendar/events", event, 403, player);
      save("entry", await post(prefix + "/calendar/events", event));
      save(
        "player-entry",
        await post(prefix + "/calendar/events", { ...event, name: "Public event", hidden: false }, 201, player)
      );
      save("advance", await post(prefix + "/calendar/advance", {}, 200));
      save("time", await post(prefix + "/calendar/set-time", { year: 0, month: 11, day: 30, segment: 1 }, 200));
      save("year", await post(prefix + "/calendar/advance", {}, 200));
      for (const [role, user] of [
        ["gm", gm],
        ["player", player]
      ]) {
        for (const url of [prefix, "/api/rooms", prefix + "/messages"]) {
          const value = await get(url, user);
          save(role + url, value);
          if (role === "player") assert(!JSON.stringify(value).includes(event.name));
        }
      }
      for (const url of [
        "/api/room-config/rooms",
        "/api/room-config/" + room,
        prefix + "/invitations",
        prefix + "/member-options"
      ]) {
        save(url, await get(url));
        await get(url, player, 403);
      }
      const note = "A shared reference.\n";
      const media = (
        await upload(prefix + "/media", gm.cookie, {
          kind: "reference",
          file: new File([note], "example.md", { type: "text/markdown" })
        })
      ).body.media;
      const visibility = async (value) =>
        action("PATCH", prefix + "/media/" + media.id + "/visibility", { visible: value }, 204);
      for (const who of ["generic", player.account.id]) {
        const base = "/api/player-preview/" + room + "/" + who;
        const target = base + "/rooms/" + room;
        await get(target, player, 403);
        await get(base + "/rooms/" + second.room.id, gm, 403);
        await get(base + "/accounts", gm, 403);
        await action("PATCH", target, { archived: true }, 403);
        for (const url of [base + "/me", base + "/status", target]) {
          const { response, body } = await json(url, { headers: gm.headers });
          assert.equal(response.headers.get("cache-control"), "private, no-store");
          assert(!JSON.stringify(body).includes(event.name));
          save(url, body);
        }
        const download = base + media.url.slice(4);
        await bytes(download, { headers: gm.headers }, 404);
        await visibility(true);
        const listing = await get(target + "/media");
        assert.equal(listing.library.find((entry) => entry.id === media.id)?.url, download);
        const { bytes: body, response } = await bytes(download, { headers: gm.headers });
        assert.equal(body.toString(), note);
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        await visibility(false);
        await bytes(download, { headers: gm.headers }, 404);
      }
      await action("DELETE", prefix + "/members/" + player.account.id, {}, 204);
      await get("/api/player-preview/" + room + "/" + player.account.id + "/me", gm, 404);
      await get(prefix, player, 404);
      await action("DELETE", prefix, { expectedCharacterCount: 1 }, 409);
      await action("DELETE", prefix, { expectedCharacterCount: 0 }, 204);
    }
  );
  return results;
}
const original = await run(false),
  native = await run(true);
for (const [key, value] of Object.entries(original)) assert.deepEqual(native[key], value, "Difference at " + key);
console.log("Matched", Object.keys(original).length, "room responses.");
