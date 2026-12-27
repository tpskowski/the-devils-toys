// Expand, review, apply and export on both hosts. Every database is disposable.
import { compare } from "./room-cases.mjs";
import { archive, download, png, sample, stage, submit } from "./campaign-cases.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";

const manifest = sample()["manifest.json"];
const table = {
  formatVersion: 1,
  preamble: "Example",
  tables: [
    {
      name: "Tides",
      dice: "d6",
      columns: ["Name"],
      rows: [
        { min: 1, max: 3, label: "1-3", cells: ["High"] },
        { min: 4, max: 6, label: "4-6", cells: ["Low"] }
      ]
    }
  ]
};
const full = () => ({
  ...sample(),
  "campaign.md": "# Islands\n\nA secret shore.\n",
  "characters/scout.json": { name: "Scout", sheet: { hpMax: 9, hpCurrent: 6 } },
  "tables/list.json": table,
  "items/extra.json": {},
  "hirelings/unused.png": png(6),
  "wiki/Auto.md": "---\n\n# Some *italic* and [bold](link)\n\n:npc[Unresolved]{path=npcs/other.json}"
});
const hash = (v) => createHash("sha256").update(v).digest("hex");
const clean = (v) => JSON.parse(JSON.stringify(v, (k, v) => (["token", "importedAt"].includes(k) ? undefined : v)));
async function campaign(ctx) {
  const { base, prefix, gm, player, room, other, save, post, get, dataDir, native } = ctx;
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  const files = full();
  const root = prefix + "/campaign/";
  const otherRoot = "/api/rooms/" + other + "/campaign/";
  const file = (token, ...rest) => path.join(dataDir, "imports", token, ...rest);
  const uploadDir = path.join(dataDir, "uploads");
  const list = () =>
    readdirSync(uploadDir)
      .filter((name) => !name.startsWith("."))
      .sort();
  const query = (sql) => db.prepare(sql).all();
  const review = async (token, selection, status = 200) =>
    clean(await post(root + token + "/review", { selection }, status));
  const discard = (token, expected = 204) => ctx.action("DELETE", root + token, {}, expected);
  const proceed = (token, body = {}, code = 200) => post(root + token + "/apply", body, code);
  const select = async (name, files) => {
    const preview = await stage(ctx, files);
    assert.match(preview.token, /^[0-9a-f-]{36}$/);
    assert(existsSync(file(preview.token, "stage.json")));
    save(name, clean(preview));
    return preview.token;
  };
  const state = (key) => {
    const projection = {};
    for (const table of [
      "rooms",
      "room_state",
      "characters",
      "media",
      "room_playlists",
      "room_playlist_tracks",
      "custom_npcs",
      "encounters",
      "encounter_zones",
      "encounter_sides",
      "encounter_combatants",
      "group_hirelings",
      "group_assets",
      "group_obligations",
      "room_items",
      "room_retired_items",
      "table_sets",
      "wiki_pages",
      "wiki_folders",
      "wiki_mentions",
      "room_imports",
      "room_import_entries"
    ]) {
      const rows = query("SELECT * FROM " + table + " ORDER BY rowid");
      for (const r of rows)
        for (const k in r) {
          if (k.endsWith("_at")) delete r[k];
          if (k.endsWith("_json") && r[k]) r[k] = JSON.parse(r[k]);
          if (k.endsWith("stored_name") && r[k]) r[k] = hash(readFileSync(path.join(uploadDir, r[k])));
          // The state of a file includes its host-assigned UUID. Exercise those
          // digests with the same files in the cross-runtime restart contract.
          if (k === "state_digest" && ["media", "assets", "hirelings"].includes(r.kind)) delete r[k];
        }
      projection[table] = rows;
      save(key + " " + table, rows);
    }
    assert.deepEqual(query("PRAGMA foreign_key_check"), []);
    assert.equal(query("PRAGMA integrity_check")[0].integrity_check, "ok");
    return projection;
  };
  try {
    save("deny stage", await stage(ctx, files, 403, player));
    save("deny new room", await submit(ctx, "/api/rooms/from-campaign", archive(files), 403, player));
    save("missing", await post(root + "stage", {}, 400));
    save("wrong system", await stage({ ...ctx, prefix: "/api/rooms/" + other }, files, 409));
    save(
      "missing system",
      await submit(
        ctx,
        "/api/rooms/from-campaign",
        archive({ "manifest.json": { ...manifest, system: "unlisted" } }),
        409
      )
    );
    save("ask system", await submit(ctx, "/api/rooms/from-campaign", archive({ "maps/only.png": png(6) }), 400));
    const noSystem = await select("fallback", { "maps/only.png": png(6), "references/demo.md": "test" });
    await discard(noSystem);
    save("gone", await discard(noSystem, 404));
    let token = await select("initial", files);
    save("refresh", clean(await get(root + token)));
    save("cross-room", await get(otherRoot + token, gm, 404));
    save("cross-delete", await ctx.action("DELETE", otherRoot + token, {}, 404));
    save("review player", await post(root + token + "/review", { selection: ["room"] }, 403, player));
    save("apply player", await post(root + token + "/apply", {}, 403, player));
    for (const [name, selection] of Object.entries({
      fight: ["encounters/bluff.json"],
      playlist: ["playlists/storm.json"],
      wiki: ["wiki"],
      pc: ["characters/scout.json"],
      combined: ["wiki", "playlists/storm.json", "room", "calendar", "group", "add:0"]
    })) {
      save("review " + name, await review(token, selection));
    }
    for (const [key, selection] of Object.entries({
      dup: ["wiki", "wiki"],
      empty: [],
      weird: ["retire:4"],
      invalid: [3]
    }))
      save(key, await review(token, selection, 400));
    for (const [key, body] of Object.entries({
      policy: { policy: "move" },
      extra: { accept: true },
      settings: { takeRoomSettings: 1 }
    }))
      save("bad request " + key, await proceed(token, body, 400));
    const imports = path.join(dataDir, "imports");
    assert.equal(readdirSync(imports).filter((name) => name !== "uploads").length, 1);
    const { events } = await ctx.connect(gm.cookie, room);
    save("apply first", await proceed(token, { takeRoomSettings: true }));
    await ctx.waitFor(events, (v) => v.type === "group-updated");
    save(
      "events",
      events.filter((v) => v.type.endsWith("-updated")).map((v) => v.type)
    );
    assert(!existsSync(file(token)));
    save("consumed", await proceed(token, {}, 404));
    const initial = state("first");
    assert.equal(initial.characters.length, 1);
    assert.equal(initial.wiki_mentions.length, 6);
    assert.equal(initial.table_sets.length, 1);
    assert(!initial.room_import_entries.some((v) => v.kind === "tables"));
    const exported = await download(ctx, "full");
    assert(!Object.keys(exported.files).some((k) => /^(?:characters|tables)\//.test(k)));
    token = await select("same", files);
    save("same apply", await proceed(token));
    assert.equal(list().length, 7);
    const next = full();
    next["manifest.json"] = { ...manifest, version: "2.1" };
    next["npcs/bird.json"].notes = "Upstream change";
    next["hirelings/guide.png"] = png(7);
    next["maps/shore.png"] = png(8);
    next["wiki/Top.md"] = "# New :npc[Known]{path=npcs/bird.json}";
    next["playlists/storm.json"].name = "Stormy";
    next["characters/scout.json"].sheet.hpCurrent = 9;
    next["obligations/debt.json"].amount = "200";
    next["assets/boat.json"].sheet = { size: "Medium" };
    next["items/index.json"].retired = ["not-installed"];
    token = await select("upstream preview", next);
    save("partial", await proceed(token, { selection: ["encounters/bluff.json", "wiki"] }));
    save("upstream", await proceed(await select("after partial", next)));
    state("updated");
    db.exec(
      "UPDATE media SET display_name='Changed' WHERE filename='shore.png'; UPDATE custom_npcs SET notes='Edited'; UPDATE group_hirelings SET name='Local guide'; UPDATE group_assets SET name='Local ship'; UPDATE wiki_pages SET markdown='Preserve me' WHERE title='Top'; UPDATE group_obligations SET amount='3';UPDATE characters SET name='Local character'"
    );
    for (const policy of ["skip", "replace", "add"]) {
      const change = full();
      change["manifest.json"] = { ...manifest, version: "3.0" };
      change["npcs/bird.json"].statblock.unlisted = 42;
      change["maps/shore.png"] = png(9);
      const token = await select("local edits " + policy, change);
      save("local " + policy, await proceed(token, { policy }));
      state(policy);
      assert.equal(db.prepare("SELECT name FROM characters LIMIT 1").get().name, "Local character");
      assert.equal(db.prepare("SELECT markdown FROM wiki_pages WHERE title='Top'").get().markdown, "Preserve me");
    }
    const brand = await submit(ctx, "/api/rooms/from-campaign", archive(files));
    save("brand new", brand);
    save(
      "wildcard",
      await submit(
        ctx,
        "/api/rooms/from-campaign",
        archive({ "references/letter.md": "Simple" }),
        201,
        gm,
        "Stone.devilcampaign.zip",
        { system: "toybox" }
      )
    );
    const failed = { "maps/broken.png": "broken" };
    token = await select("bad image", failed);
    save("bad image result", await proceed(token, {}, 400));
    assert(existsSync(file(token)));
    await discard(token);
    const old = await stage(ctx, { "campaign.md": "# Gone" });
    const rec = file(old.token, "stage.json");
    writeFileSync(rec, JSON.stringify({ ...JSON.parse(readFileSync(rec)), createdAt: "2020-01-01T00:00:00.000Z" }));
    const broken = await stage(ctx, files);
    assert(!existsSync(rec));
    writeFileSync(file(broken.token, "files", "manifest.json"), "{");
    save("unreadable", await get(root + broken.token, gm, 400));
    await discard(broken.token);
    const locked = await select("rollback", { "maps/spare.png": png(2), "npcs/extra.json": { name: "More" } });
    const before = list();
    db.exec(
      "CREATE TRIGGER refuse_campaign BEFORE INSERT ON custom_npcs BEGIN SELECT RAISE(ABORT,'forced failure'); END"
    );
    await proceed(locked, {}, 400);
    assert.deepEqual(before, list());
    assert(existsSync(file(locked, "files", "maps", "spare.png")));
    assert.equal(query("SELECT id FROM media WHERE filename='spare.png'").length, 0);
    const held = query("SELECT id FROM rooms");
    await submit(ctx, "/api/rooms/from-campaign", archive(files), 400);
    assert.deepEqual(query("SELECT id FROM rooms"), held);
    db.exec("DROP TRIGGER refuse_campaign");
    save("retry", await proceed(locked));
    const calendar = files["calendar.json"];
    const live = { ...calendar, revision: 7, year: 250 };
    db.prepare("UPDATE rooms SET calendar_json=? WHERE id=?").run(JSON.stringify(live), room);
    for (const [original, expected] of [
      [1, 8],
      [200, 9]
    ]) {
      const staged = await stage(ctx, { "calendar.json": { ...calendar, revision: original } });
      await proceed(staged.token, { takeRoomSettings: true });
      const saved = JSON.parse(db.prepare("SELECT calendar_json FROM rooms WHERE id=?").get(room).calendar_json);
      assert.equal(saved.revision, expected);
      assert.equal(saved.year, calendar.year);
      save("revision " + expected, saved);
      save("stale edit " + expected, await ctx.action("PUT", prefix + "/calendar", live, 409));
    }
    if (native) {
      const retry = await stage(ctx, { "campaign.md": "simultaneous", "npcs/new.json": { name: "Single" } });
      const calls = await Promise.all(
        [1, 2].map(
          async () =>
            (await fetch(base + root + retry.token + "/apply", { method: "POST", headers: gm.headers, body: "{}" }))
              .status
        )
      );
      assert.deepEqual(calls.sort(), [200, 404]);
      assert.equal(query("SELECT id FROM custom_npcs WHERE name='Single'").length, 1);
    }
    assert.deepEqual(
      readdirSync(imports).filter((name) => name !== "uploads"),
      []
    );
  } finally {
    db.close();
  }
}

await compare("campaign operations", campaign, {
  "first room_import_entries": (rows) => {
    assert(rows.length && rows[0].source_digest);
    rows[0].source_digest += "changed";
  }
});
