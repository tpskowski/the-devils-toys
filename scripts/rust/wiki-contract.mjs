// Compare status codes, complete JSON bodies and the stored, ordered mention
// ledger. Wall clock dates are the only fields substituted.
import { runSmoke } from "../harness.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const executable = path.resolve(process.argv[2]);
async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = executable;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const snapshots = [];
  await runSmoke(
    (native ? "Rust" : "Node") + " Wiki contracts",
    async ({ setup, redeem, request, json, upload, base, dataDir }) => {
      const host = await setup("Guide", "guide-secure-password");
      const add = async (url, body, user = host) =>
        request(url, { headers: user.headers, method: "POST", body: JSON.stringify(body) }, 201);
      const room = (await add("/api/rooms", { name: "Crossroads", system: "toybox" })).room.id;
      const root = "/api/rooms/" + room;
      const join = async (username) =>
        redeem((await add(root + "/invitations", { username })).invitation.token, "private-user-password");
      const a = await join("Author"),
        b = await join("Guest");
      const record = (value) =>
        snapshots.push(
          JSON.parse(
            JSON.stringify(value, (key, val) => {
              if (["createdAt", "updatedAt"].includes(key)) {
                assert.match(val, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
                return "<db timestamp>";
              }
              return val;
            })
          )
        );
      const call = async (user, path, method = "GET", body, status = 200) => {
        const res = await json(
          root + "/wiki" + path,
          { headers: user.headers, method, body: JSON.stringify(body) },
          status
        );
        record([path, res.response.status, res.body]);
        return res.body;
      };
      const page = async (user, value) => (await call(user, "/pages", "POST", value, 201)).page;
      const folder = async (user, value) => (await call(user, "/folders", "POST", value, 201)).folder;
      const reveal = async (slug, visible) => call(host, "/pages/" + slug + "/reveal", "POST", { visible });
      const rootFolder = await folder(a, { name: "Explorers" });
      const nested = await folder(a, { name: "Journals", parentId: rootFolder.id, sortOrder: -5 });
      await folder(a, { name: "Personal" });
      for (const name of ["AUX", "lpt3.txt", "..", "A/B", " \\bad", "tail."])
        await call(a, "/folders", "POST", { name }, 400);
      await call(b, "/folders", "POST", { name: "explorers" }, 409);
      await call(b, "/folders", "POST", { name: "Guest", parentId: rootFolder.id }, 404);
      await call(a, "/folders/" + rootFolder.id, "PATCH", { parentId: nested.id }, 400);
      await call(a, "/folders/" + rootFolder.id, "DELETE", undefined, 409);
      await call(b, "/folders/" + rootFolder.id, "PATCH", { name: "other" }, 404);
      await call(a, "/folders/" + nested.id, "PATCH", { sortOrder: 33, name: "Reports" });
      const before = await page(host, { title: "Île of Unknowns", markdown: "Do not disclose" });
      const repeat = await page(a, { title: "Ile of Unknowns" });
      const unicode = await page(a, { title: "音楽 🎶" });
      assert.equal(before.slug, "ile-of-unknowns");
      assert.equal(repeat.slug, "ile-of-unknowns-2");
      assert.equal(unicode.slug, "page");
      await reveal(before.slug, true);
      const link = ":page[запись 🏕]{slug=" + before.slug + "}";
      const intro = "🧭\r\n**Guide** for " + link + " and " + link + ".\n\n";
      const literal = "`" + link + "`\n\n~~~\n" + link + "\n~~~\n";
      const body = intro + literal;
      const journal = await page(a, { title: "Tobias", folderId: nested.id, markdown: body });
      await reveal(journal.slug, true);
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        const links = () =>
          db.prepare("SELECT * FROM wiki_mentions WHERE page_id=? ORDER BY sort_order").all(journal.id);
        assert.equal(links().length, 2);
        record(links());
        const list = await call(b, "");
        assert.deepEqual(
          list.folders.map((f) => f.id),
          [rootFolder.id, nested.id]
        );
        const resource = "/pages/" + journal.slug;
        await call(a, resource, "PUT", { revision: 0, mapMediaId: null }, 403);
        await call(b, resource, "PUT", { revision: 0, title: "No" }, 404);
        await reveal(before.slug, false);
        await call(a, "/pages", "POST", { title: "new secret", markdown: link }, 400);
        const redacted = intro.replaceAll(link, "запись 🏕") + literal;
        assert.equal((await call(a, resource)).page.markdown, redacted);
        assert.equal((await call(host, resource)).page.markdown, body);
        await call(a, resource, "PUT", { revision: 0, markdown: link.replace("запись", "another") }, 400);
        await call(a, resource, "PUT", { revision: 0, title: "Revised" });
        assert.equal(db.prepare("SELECT markdown FROM wiki_pages WHERE id=?").get(journal.id).markdown, redacted);
        assert.equal(links().length, 0);
        const conflict = await call(a, resource, "PUT", { revision: 0, title: "too late" }, 409);
        assert.equal(conflict.page.revision, 1);
        await call(b, "/search?q=" + encodeURIComponent("запись"));
        await call(a, "/search?q=Do%20not%20disclose");
        await call(a, "/search?q=", "GET", undefined, 400);
        for (const q of ["", "%25", "_", "ile", "test"]) await call(b, "/mentionables?q=" + q);
        const race = await Promise.all(
          ["draft A", "draft B"].map((markdown) =>
            fetch(base + root + "/wiki" + resource, {
              method: "PUT",
              headers: a.headers,
              body: JSON.stringify({ revision: 1, markdown })
            })
          )
        );
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
        const replies = await Promise.all(race.map((r) => r.json()));
        assert.deepEqual(replies[0].page, replies[1].page);
        assert.equal(replies[0].page.revision, 2);
        const md = async (text) =>
          (
            await upload(root + "/media", host.cookie, {
              kind: "reference",
              file: new File([text], "Crossing.md", { type: "text/markdown" })
            })
          ).body.media;
        const note = await md("## A crossing\r\n" + link);
        const copy = "/pages/from-reference/" + note.id;
        await call(b, copy, "POST", {}, 403);
        await call(host, copy, "POST", {}, 201);
        const bad = await md(":npc[Missing]{id=99999}");
        await call(host, "/pages/from-reference/" + bad.id, "POST", {}, 400);
        await call(a, resource, "DELETE", undefined, 204);
        await call(a, "/folders/" + nested.id, "DELETE", undefined, 204);
        await call(a, "/folders/" + rootFolder.id, "DELETE", undefined, 204);
        assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
      } finally {
        db.close();
      }
    }
  );
  return snapshots;
}
const expected = await run(false),
  actual = await run(true);
assert.deepEqual(actual, expected);
console.log("Matched", expected.length, "Wiki snapshots and verified simultaneous edit conflicts.");
