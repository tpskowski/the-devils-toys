// Run the same HTTP/WebSocket cases with the reference or the release binary.
// This intentionally uses a new temporary server, including a fresh quota.
import { runSmoke } from "../harness.mjs";
import { DatabaseSync } from "node:sqlite";
import { readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import sharp from "sharp";
import assert from "node:assert/strict";
const native = process.argv[2];
if (native) process.env.DEVILS_TEST_GAME_BIN = path.resolve(native);
else delete process.env.DEVILS_TEST_GAME_BIN;
await runSmoke(
  "Library, map and upload contracts",
  async ({ base, setup, request, connect, waitFor, login, redeem, upload, dataDir }) => {
    const admin = await setup("Owner", "admin-strong-pw");
    const change = async (user, route, body, code = 200, method = "POST") =>
      request(
        route,
        { method, headers: user.headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) },
        code
      );
    const get = async (user, path, status = 200) => request(path, { headers: user.headers }, status);
    const gmName = "Host",
      password = "gm-secure-password";
    await change(admin, "/api/accounts", { username: gmName, password, role: "gm" }, 201);
    const gm = await login(gmName, password);
    const create = async (name) => (await change(gm, "/api/rooms", { name, system: "toybox" }, 201)).room.id;
    const room = await create("Distant places"),
      root = "/api/rooms/" + room;
    const other = "/api/rooms/" + (await create("Elsewhere"));
    const invite = await change(gm, root + "/invitations", { username: "Member" }, 201);
    const player = await redeem(invite.invitation.token, "member-password");
    const host = await connect(gm.cookie, room),
      guest = await connect(player.cookie, room);
    const image = await sharp({ create: { width: 600, height: 998, channels: 3, background: "white" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const media = async (kind, file, status = 201, where = root) =>
      (await upload(where + "/media", gm.cookie, { kind, file }, status)).body.media;
    const map = await media("map", new File([image], "Bent hills • 🐈.jpg", { type: "image/jpeg" }));
    const foreign = await media("map", new File([image], "Ridge.jpg", { type: "image/jpeg" }), 201, other);
    const md = async (bytes, status = 201) =>
      media("reference", new File([bytes], "Note.MD", { type: "text/plain" }), status);
    await md(Uint8Array.of(97, 0, 0xff), 415);
    await md(Uint8Array.of(0xf0, 0x90, 0x80), 415);
    const note = await md("a".repeat(65535) + "🧭");
    const tags = root + "/tags/scene/" + map.id;
    await change(gm, root, { mapNotationEnabled: true, rules: { tags: true } }, 204, "PATCH");
    const tagsOut = await change(
      gm,
      tags,
      { tags: ["  Écho ", "Echo", "echo", "Zoo", "    apple", "  New\n\tYork  "] },
      200,
      "PUT"
    );
    assert.deepEqual(tagsOut.tags, ["Écho", "Echo", "Zoo", "apple", "New York"]);
    assert.deepEqual((await get(admin, root + "/tags")).vocabulary, ["apple", "Echo", "Écho", "New York", "Zoo"]);
    assert.deepEqual((await get(player, root + "/tags")).vocabulary, []);
    const marks = root + "/maps/" + map.id + "/notations";
    await get(player, marks, 404);
    await get(admin, marks, 404); // An unseated admin configures the Library but cannot draw.
    await get(admin, root + "/media");
    const label = { kind: "label", color: "#ffb300", text: "Hidden keep", fontSize: 20, x: 1, y: 0 };
    const line = {
      kind: "line",
      color: "#1e88e5",
      points: [
        { x: 1, y: 0.5 },
        { x: 0, y: 0.125 }
      ]
    };
    const circle = { kind: "circle", color: "#43a047", x: 0.3, y: 0.2, width: 1, height: 0.1 };
    for (const bad of [
      { ...label, width: 1 },
      { ...label, text: " " },
      { ...label, fontSize: 73 },
      { ...circle, height: 1.01 },
      { ...circle, color: "#777777" },
      { ...line, points: [line.points[0]] },
      { ...line, points: Array(1001).fill(line.points[0]) }
    ]) {
      await change(gm, marks, bad, 400);
    }
    const { notation: first } = await change(
      gm,
      marks,
      { notation: { ...label, id: -1 }, clientMutationId: "hidden" },
      201
    );
    assert.deepEqual(first, { id: first.id, ...label });
    await waitFor(host.events, (e) => e.type === "map-notation-added" && e.clientMutationId === "hidden");
    const activate = () => change(gm, root + "/map", { mediaId: map.id }, 204, "PATCH");
    await activate();
    const { notation: second } = await change(player, marks, { notation: line, clientMutationId: "shown" }, 201);
    await waitFor(guest.events, (e) => e.type === "map-notation-added" && e.clientMutationId === "shown");
    assert(!guest.events.some((e) => e.clientMutationId === "hidden" || JSON.stringify(e).includes("Hidden keep")));
    assert.deepEqual((await get(player, marks)).notations, [first, second]);
    await change(player, marks, undefined, 403, "DELETE");
    assert.deepEqual(await change(player, marks + "/undo", {}), { notationId: second.id });
    await waitFor(host.events, (e) => e.type === "map-notation-removed" && e.notationId === second.id);
    const { notation: third } = await change(gm, marks, circle, 201);
    await change(player, marks + "/" + third.id, undefined, 204, "DELETE");
    await change(player, marks + "/" + third.id, undefined, 204, "DELETE");
    await change(gm, marks, { ...circle, kind: "box" }, 201);
    const preview = "/api/player-preview/" + room + "/generic" + map.url.slice(4);
    const read = (url, user = player, init = {}) =>
      fetch(base + url, { headers: { cookie: user.cookie, ...init.headers }, method: init.method, redirect: "manual" });
    const redirected = await read(preview, gm);
    assert.equal(redirected.status, 307);
    assert.equal(redirected.headers.get("location"), map.url);
    assert.match(redirected.headers.get("cache-control"), /no-store/);
    const head = await read(map.url, player, { method: "HEAD" });
    assert.equal(Number(head.headers.get("content-length")), image.length);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const tag = head.headers.get("etag");
    assert(tag);
    const revalidate = { headers: { "if-none-match": tag, "cache-control": "max-age=0" } };
    assert.equal((await read(map.url, player, revalidate)).status, 304);
    const partial = await read(map.url, player, { headers: { range: "bytes=1-21" } });
    assert.equal(partial.status, 206);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), image.subarray(1, 22));
    const thumbs = await Promise.all(
      Array.from({ length: 8 }, async () => Buffer.from(await (await read(map.thumbnailUrl)).arrayBuffer()))
    );
    assert(thumbs.every((b) => b.equals(thumbs[0])));
    const meta = await sharp(thumbs[0]).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.orientation], ["webp", 240, 150, undefined]);
    assert.equal((await readdir(path.join(dataDir, "thumbnails"))).length, 1);
    const bulk = (body, status = 204) => change(gm, root + "/media/bulk", body, status, "PATCH");
    await bulk({ ids: [map.id, foreign.id], visible: false }, 404);
    await bulk({ ids: [map.id, note.id], category: "scene" }, 400);
    const warn = await bulk({ ids: [map.id, map.id], category: "scene" }, 409);
    assert.deepEqual([warn.code, warn.notationCount, warn.mediaIds], ["MAP_NOTATIONS_EXIST", 2, [map.id]]);
    assert.equal((await get(player, root + "/media")).map.id, map.id);
    await bulk({ ids: [map.id, map.id], category: "scene", discardMapNotations: true, visible: false });
    assert.equal((await get(player, root + "/media")).map, null);
    await get(player, map.url, 404);
    await get(player, map.thumbnailUrl, 404);
    const denied = await read(map.url, player, revalidate);
    assert.equal(denied.status, 404, "Rechecking a cached map must recheck access");
    await denied.arrayBuffer();
    await get(gm, preview, 404);
    await bulk({ ids: [map.id], category: "map", visible: true });
    assert.deepEqual((await get(player, marks)).notations, []);
    await change(gm, marks, undefined, 204, "DELETE");
    await waitFor(guest.events, "map-notations-cleared");
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
    try {
      const count = async () => (await readdir(path.join(dataDir, "uploads"))).filter((n) => !n.startsWith(".")).length;
      const before = await count();
      const audio = async () => {
        const form = new FormData();
        form.append("file", new File(["ID3", Buffer.alloc(600000)], "Test.mp3", { type: "audio/mpeg" }));
        return (await fetch(base + root + "/audio", { method: "POST", body: form, headers: { cookie: gm.cookie } }))
          .status;
      };
      await change(gm, root, { musicEnabled: true }, 204, "PATCH");
      assert.deepEqual((await Promise.all([audio(), audio()])).sort(), [201, 413]);
      assert.equal(await count(), before + 1);
      await change(gm, root + "/media/bulk-delete", { ids: [note.id, foreign.id] }, 404);
      assert.equal(await count(), before + 1);
      assert.deepEqual(await change(gm, root + "/media/bulk-delete", { ids: [note.id, note.id] }), { deleted: 1 });
      const removed = await change(gm, marks + "/undo", {});
      assert.equal(removed.notationId, null);
      if (native) {
        const old = await count();
        db.exec("CREATE TRIGGER reject_media BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT,'forced'); END;");
        await md("reject", 500);
        db.exec("DROP TRIGGER reject_media;");
        assert.equal(await count(), old);
        assert.deepEqual(await readdir(path.join(dataDir, "uploads/.pending")), []);
        // The job starts when the request is authorized. Hide before the
        // worker completes, then require a fresh authorization on delivery.
        const large = await sharp({ create: { width: 4096, height: 2400, channels: 3, background: "yellow" } })
          .png()
          .toBuffer();
        const scene = await media("scene", new File([large], "Test.png", { type: "image/png" }));
        await bulk({ ids: [scene.id], visible: true });
        const pending = read(scene.thumbnailUrl);
        const until = performance.now() + 10000;
        while (!(await readdir(path.join(dataDir, "thumbnails"))).some((n) => n.startsWith("thumb-"))) {
          if (performance.now() > until) throw Error("No in-flight thumbnail worker observed");
          await delay(1);
        }
        await bulk({ ids: [scene.id], visible: false });
        assert.equal((await pending).status, 404);
        const incoming = await readdir(path.join(dataDir, "incoming"));
        assert.deepEqual(
          incoming.filter((n) => n.startsWith("request-")),
          []
        );
      }
      assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    } finally {
      db.close();
    }
  },
  { env: { DEVILS_TOYS_UPLOAD_LIMIT_MB: "1" } }
);
