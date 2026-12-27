import { compare } from "./room-cases.mjs";
import { sample, stage, download } from "./campaign-cases.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
await compare("campaign export", async (ctx) => {
  const { gm, player, room, save, prefix, get, post, dataDir } = ctx;
  save("denied", await get(prefix + "/campaign/export", player, 403));
  await download(ctx, "empty");
  const files = sample();
  const { token } = await stage(ctx, files);
  save("import", await post(prefix + "/campaign/" + token + "/apply", { takeRoomSettings: true }, 200));
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  try {
    const rid = db.prepare("SELECT id FROM room_imports WHERE room_id=?").get(room).id;
    const table = db
      .prepare("INSERT INTO table_sets (name,markdown,tags_json,created_by) VALUES(?,?,?,?)")
      .run(
        "Cases",
        "## Waves\n\n| d6 | Waves |\n| --- | --- |\n| 1-3 | Low |\n| 4-6 | High |",
        '["local",2]',
        gm.account.id
      ).lastInsertRowid;
    db.prepare(
      "INSERT INTO room_import_entries(import_id,kind,path,row_id,source_digest,state_digest) VALUES(?,'tables','tables/waves.json',?,'a','b')"
    ).run(rid, table);
    db.prepare("INSERT INTO room_retired_items(room_id,item_id) VALUES(?, 'test:retired'),(?, 'room:1:hidden')").run(
      room,
      room
    );
    db.prepare("UPDATE wiki_pages SET markdown=markdown||? WHERE room_id=? AND title='Top'").run(
      " :pc[Absent]{id=23} :npc[Lost]{id=43} :item[Test]{id=fixed} :item[Deleted]{id=room:1:hidden} :page[There]{slug=absent}",
      room
    );
    db.prepare("UPDATE custom_npcs SET source_catalog_key='name:Story',spawned=1 WHERE room_id=? AND name='Bird'").run(
      room
    );
    const set = db.prepare(
      "INSERT INTO room_state (room_id,group_json) VALUES (?,?) ON CONFLICT(room_id) DO UPDATE SET group_json=excluded.group_json"
    );
    for (const version of [3, 4]) {
      const state = {
        "$director.core.active-chase": { expiry: 1 },
        emoji: "✨",
        tiny: 1e-7,
        threshold: 1e-6,
        values: { 16: "sixteen", 3: "three" }
      };
      if (version === 4) state["$director.notes"] = "protected";
      set.run(room, JSON.stringify(state));
      const { files, bytes } = await download(ctx, "v" + version);
      const json = (key) => JSON.parse(Buffer.from(files[key]));
      assert.equal(json("manifest.json").bundleVersion, version);
      assert(!Object.hasOwn(json("room.json").groupState, "$director.core.active-chase"));
      for (const key of [
        "tables/cases.json",
        "wiki/A & B/fall.md",
        "maps/shore-2.png",
        "hirelings/explorer.png",
        "assets/skiff.png",
        "audio/wave.mp3",
        "encounters/at-the-cliffs.json",
        "calendar.json",
        "items/index.json"
      ])
        assert(files[key], key);
      const wiki = Buffer.from(files["wiki/Top.md"] ?? files["wiki/top.md"]).toString();
      assert(wiki.includes('path="wiki/A &amp; B/fall.md"'), wiki);
      assert(wiki.includes("Absent Lost :item[Test]{id=fixed} Deleted There"), wiki);
      const { token: again } = await stage(ctx, bytes);
      await ctx.action("DELETE", prefix + "/campaign/" + again, {}, 204);
    }
  } finally {
    db.close();
  }
});
