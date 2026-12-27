// Compare complete event sequences during room changes. A global theme
// update serves as a barrier on each WebSocket, including tabs that are
// no longer seated. This makes absence checks independent of sleep duration.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { compare } from "./room-cases.mjs";
await compare(
  "notification audiences",
  async ({ connect, login, room, other, gm, player, post, action, prefix, save, get, waitFor, upload, json }) => {
    const account = { username: "Inspector", password: "example-admin-password" };
    await post("/api/accounts", { ...account, role: "admin" });
    const admin = await login(account.username, account.password);
    await get(prefix, admin, 404);
    const seats = {
      gm: await connect(gm.cookie, room),
      player: await connect(player.cookie, room),
      watch: await connect(admin.cookie, room, { mode: "watch" }),
      other: await connect(gm.cookie, other)
    };
    const theme = {
      id: "installed-fixture-amber",
      name: "Amber",
      dice: { body: "#ab7cec", ink: "#345678", accent: "#cdef00", finish: "gloss" }
    };
    const all = Object.values(seats);
    const barrier = () => Promise.all(all.map(({ events }) => waitFor(events, "themes-updated")));
    await post("/api/management/themes", theme, 200);
    await barrier();
    for (const { events } of all) events.length = 0;
    await action("PATCH", prefix, { calendarEnabled: true, rules: { tags: true } }, 204);
    const calendar = prefix + "/calendar/events";
    const hidden = { name: "Private birthday", year: 1, month: 1, day: 2, hidden: true };
    const refusal = await json(
      calendar,
      { method: "POST", headers: player.headers, body: JSON.stringify(hidden) },
      403
    );
    save("denied event", { status: refusal.response.status, body: refusal.body });
    await post(calendar, hidden);
    await post(calendar, { ...hidden, name: "Market day", hidden: false }, 201, player);
    await post(prefix + "/playlists", { name: "Intermission" });
    const note = "Secret list of items";
    await post(prefix + "/wiki/pages", { title: "Clues", markdown: note });
    const media = (
      await upload(prefix + "/media", gm.cookie, {
        kind: "map",
        file: new File([await readFile("docs/guide/images/chat.png")], "sample.png", { type: "image/png" })
      })
    ).body.media;
    await action("PUT", prefix + "/tags/scene/" + media.id, { tags: ["Hidden"] });
    await post(prefix + "/items", {
      listKey: "inventory",
      name: "Tin whistle",
      category: "Tools",
      spec: "small",
      detail: "Bronze"
    });
    await post(prefix + "/messages", { body: "At the table" });
    await action("DELETE", prefix + "/members/" + player.account.id, {}, 204);
    await get(prefix, player, 404);
    await post(prefix + "/messages", { body: "After departure" });
    await action("DELETE", "/api/management/themes/" + theme.id, { expected: theme }, 204);
    await barrier();
    for (const [role, { events }] of Object.entries(seats)) {
      const frames = events.map((e) => e.type);
      assert.equal(frames.at(-1), "themes-updated", role);
      if (role === "other") assert.deepEqual(frames, ["themes-updated"]);
      else {
        assert.equal(frames.filter((t) => t === "calendar-updated").length, 2, role);
        for (const type of ["audio-updated", "media-updated", "tags-updated", "wiki-updated", "items-updated"])
          assert(frames.includes(type), role + " missing " + type + " in " + frames.join(","));
        if (role === "watch") assert(frames.every((t) => t.endsWith("-updated")));
        const text = JSON.stringify(events);
        assert(!text.includes(note), role);
        assert.equal(text.includes(hidden.name), role !== "player", role);
        assert(text.includes("Market day"), role);
        assert.equal(text.includes("At the table"), role !== "watch", role);
        assert.equal(text.includes("After departure"), role === "gm", role);
        if (role === "player")
          assert.deepEqual(frames.slice(frames.indexOf("room-access-removed")), [
            "room-access-removed",
            "themes-updated"
          ]);
      }
      save("events for " + role, events);
    }
  },
  {
    "denied event": (reply) => {
      reply.status = 201;
    },
    "events for player": (received, logs) => {
      const secret = logs["events for gm"].find((event) => JSON.stringify(event).includes("Private birthday"));
      assert(secret);
      received.push(secret);
    }
  }
);
