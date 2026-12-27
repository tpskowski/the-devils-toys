// Install an in-memory two-book variation of Toybox. Only the optional
// book supplies starships and the Director field. Preserve all unrelated data.
import { runSmoke, bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { DatabaseSync } from "node:sqlite";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
const s = JSON.parse(strFromU8(files["system.json"]));
const { starshipSheet } = s.groupPage;
delete s.groupPage.starshipSheet;
s.composition = {
  defaultBase: "home",
  offerSupplements: true,
  bases: [{ id: "home", label: "Home", modules: ["toybox/home"] }],
  modules: [
    { id: "toybox/home", label: "Home", kind: "base", requires: [], contentModules: ["toybox/core"] },
    {
      id: "toybox/extra",
      label: "Extra",
      kind: "book",
      requires: [],
      contentModules: ["toybox/gm"],
      groupPage: {
        starshipSheet,
        sections: [
          {
            id: "notes",
            label: "Notes",
            visibility: "gm",
            fields: [{ key: "$director.secret", label: "Secret", kind: "text" }]
          }
        ]
      }
    }
  ]
};
files["system.json"] = strToU8(JSON.stringify(s));
async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = [];
  await runSmoke(
    (native ? "Rust" : "Node") + " room configuration revisions, scope and module removal",
    async ({ setup, redeem, base, dataDir }) => {
      const gm = await setup("Keeper", "long-enough-password");
      const form = new FormData();
      form.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
      const res = await fetch(base + "/api/admin/systems", {
        method: "POST",
        body: form,
        headers: { cookie: gm.cookie }
      });
      assert.equal(res.status, 200, await res.text());
      const call = async (method, url, body, status = 200, u = gm) => {
        const response = await fetch(base + url, { method, body: JSON.stringify(body), headers: u.headers });
        const text = await response.text();
        assert.equal(response.status, status, url + ": " + text.slice(0, 290));
        return response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
      };
      const configuration = (...modules) => ({ base: "home", modules, resolutions: {} });
      const room = (await call("POST", "/api/rooms", { system: "toybox", name: "Bench" }, 201)).room.id;
      const prefix = "/api/rooms/" + room;
      const player = await redeem(
        (await call("POST", prefix + "/invitations", { username: "Traveller" }, 201)).invitation.token,
        "other-long-password"
      );
      const books = prefix + "/system-configuration";
      const get = (url, user = gm) => call("GET", url, undefined, 200, user);
      const change = (data, status = 200, user = gm) => call("PATCH", books, data, status, user);
      const start = await get(books),
        seen = await get(books, player);
      assert.equal(start.revision, 0);
      assert(!("declaration" in seen));
      assert((await get(prefix)).hasSupplements);
      assert(!(await get(prefix, player)).hasSupplements);
      results.push(start, seen, await get(prefix + "/rules"), await get(prefix + "/rules", player));
      const add = { configuration: configuration("toybox/extra"), revision: 0 };
      results.push(
        await change(add, 403, player),
        await change({ ...add, more: true }, 400),
        await change({ ...add, configuration: configuration("missing") }, 400)
      );
      results.push(await change(add), await change(add, 409), await get(books));
      const gmText = await get(prefix + "/rules"),
        playerText = await get(prefix + "/rules", player);
      assert.notEqual(gmText, playerText);
      results.push(gmText, playerText);
      const ruleContext = { profile: "home", modules: ["toybox/extra"], resolutions: {} };
      const pc = (await call("POST", prefix + "/characters", { name: "Visitor", ruleContext }, 201, player)).character;
      const pool = (await call("POST", prefix + "/characters", { name: "Pilot", ruleContext, unassigned: true }, 201))
        .character;
      const request = { configuration: configuration(), revision: 1 };
      const confirmed = { ...request, confirmRemoval: true };
      results.push(await change(request, 400), await change(confirmed, 409));
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      const picture = path.join(dataDir, "uploads", "module-test.webp");
      try {
        await writeFile(picture, "synthetic opaque data");
        db.prepare(
          "INSERT INTO group_assets(room_id,kind,name,portrait_stored_name) VALUES(?,'starship','Test','module-test.webp')"
        ).run(room);
        db.prepare("UPDATE room_state SET group_json=? WHERE room_id=?").run(
          JSON.stringify({ "$director.secret": "hidden", keep: "unrelated" }),
          room
        );
        const item = db.prepare("INSERT INTO room_items(room_id,item_id,list_key,item_json) VALUES(?,?,?,?)");
        item.run(room, "keep", "inventory", "{}");
        item.run(room, "remove", "inventory", JSON.stringify({ requires: ["toybox/extra"] }));
        await call("PATCH", prefix, { archived: true }, 204);
        const snapshot = () => [
          db.prepare("SELECT configuration_json,revision FROM room_system_configuration WHERE room_id=?").get(room),
          db.prepare("SELECT group_json,group_revision FROM room_state WHERE room_id=?").get(room),
          db.prepare("SELECT name FROM group_assets WHERE room_id=?").all(room),
          db.prepare("SELECT item_id FROM room_items WHERE room_id=? ORDER BY item_id").all(room),
          db
            .prepare("SELECT active_character_id FROM memberships WHERE room_id=? AND account_id=?")
            .get(room, player.account.id),
          db.prepare("SELECT id FROM characters WHERE id IN (?,?) ORDER BY id").all(pc.id, pool.id)
        ];
        const initial = snapshot();
        assert.equal(initial[4].active_character_id, pc.id);
        if (native) {
          db.exec(
            "CREATE TRIGGER block_removal BEFORE DELETE ON room_items BEGIN SELECT RAISE(ABORT,'Synthetic failure'); END"
          );
          await change(confirmed, 500);
          assert.deepEqual(snapshot(), initial);
          assert.equal(await readFile(picture, "utf8"), "synthetic opaque data");
          db.exec("DROP TRIGGER block_removal");
        }
        results.push(await change(confirmed), await get(books));
        const final = snapshot();
        assert.equal(final[0].revision, 2);
        assert.deepEqual(JSON.parse(final[1].group_json), { keep: "unrelated" });
        assert.equal(final[2].length, 0);
        assert.deepEqual(
          final[3].map((row) => row.item_id),
          ["keep"]
        );
        assert.equal(final[4].active_character_id, null);
        assert.deepEqual(
          final[5].map((row) => row.id),
          [pc.id]
        );
        await assert.rejects(readFile(picture), { code: "ENOENT" });
        const visible = await get(prefix + "/characters", player);
        assert(visible.unavailableCharacters.some((c) => c.id === pc.id));
        results.push(final, visible.unavailableCharacters);
      } finally {
        db.close();
      }
    }
  );
  return results;
}
const before = await run(false);
assert.deepEqual(await run(true), before);
console.log("Matched " + before.length + " room configuration cases, including archived removal and native rollback.");
