// One failure per bundle so a difference in validation order cannot mask a
// missing check. Exercise errors at preview, selection and commit separately.
import { compare } from "./room-cases.mjs";
import { sample, png, stage } from "./campaign-cases.mjs";
import { readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const m = sample()["manifest.json"];
const manifest = (v) => ({ "manifest.json": { ...m, ...v } });
const room = (v, system = "toybox", version = 3) => ({
  ...manifest({ system, bundleVersion: version }),
  "room.json": v
});
const pc = (v) => ({ "characters/pc.json": v });
const fight = (v) => ({ "encounters/scene.json": { name: "Demo", ...v } });
const index = (v) => ({ "wiki/index.json": v });
const wiki = (v) => ({ ...index({ files: v }), "wiki/a.md": "# A" });
const items = (...added) => ({ "items/index.json": { added } });
const gear = { listKey: "inventory", key: "bag", name: "Bag" };
const actor = (v) => fight({ combatants: [v] });
const bad = {
  root: { "m.json": {} },
  unknown: { "map/picture.png": png(2) },
  extension: { "audio/message.json": {} },
  nested: { "maps/sub/a.png": png(1) },
  wikiExtension: { "wiki/x.js": "text" },
  deep: { "wiki/a/b/c/d/e/f.md": "passage" },
  wikiLimit: { "wiki/a.md": "🎵".repeat(65537) },
  malformed: { "manifest.json": "{" },
  unknownApp: manifest({ app: "incorrect" }),
  version: manifest({ bundleVersion: 5 }),
  noSystem: manifest({ system: "A" }),
  id: manifest({ campaignId: "Bad ID" }),
  blank: manifest({ name: "  " }),
  nameTooLong: manifest({ name: "✋".repeat(121) }),
  roomUnknown: room({ name: "A", a: 123 }),
  roomType: room({ musicEnabled: "yes" }),
  private: room({ groupState: { "$director.hidden": true } }),
  legacy: room({ groupState: {} }, "toybox", 2),
  wildcard: room({ groupState: {} }, "*"),
  wildRules: room({ systemConfiguration: { base: "a", modules: [], resolutions: {} } }, "*"),
  noBooks: room({ systemConfiguration: { base: "a" } }),
  repeated: { "maps/index.json": { files: [{ file: "a" }, { file: "a" }] } },
  absent: { "maps/index.json": { files: [{ file: "b.png" }] } },
  song: { "playlists/x.json": { name: "No waves", tracks: ["audio/foo.mp3"] } },
  missingPortrait: { "assets/a.json": { portrait: "../x" } },
  guest: pc({ name: "" }),
  character: pc({ name: "One", sheet: "malformed" }),
  npc: { "npcs/a.json": { name: "A", spawned: true, catalogKey: "name:A" } },
  stats: { "npcs/a.json": { name: "A", statblock: { hp: false } } },
  duplicate: items(gear, gear),
  itemKey: items({ ...gear, key: "Invalid key" }),
  group: { "hirelings/test.json": { sortOrder: -1 } },
  map: fight({ map: "maps/input.png" }),
  wrong: actor({ name: "extra" }),
  both: actor({ npc: "a", hireling: "b" }),
  override: actor({ hireling: "foo", statblockText: { attack: "test" } }),
  unresolved: actor({ npc: "missing" }),
  zone: { ...actor({ npc: "npcs/test.json", zone: "No" }), "npcs/test.json": { name: "Test" } },
  wikiRepeated: wiki([{ file: "a.md" }, { file: "a.md" }]),
  wikiMissing: wiki([{ file: "a2.md" }]),
  wikiUnsafe: wiki([{ file: "../a.md" }]),
  legend: wiki([{ file: "a.md", map: "audio/o.mp3" }]),
  folders: index({ folders: [{ path: "A" }, { path: "A" }] }),
  folder: index({ folders: [{ path: "A/B/C/D/E" }] }),
  duplicateLegend: {
    ...wiki([
      { file: "a.md", map: "maps/a.png" },
      { file: "b.md", map: "maps/a.png" }
    ]),
    "wiki/b.md": "b",
    "maps/a.png": png(1)
  },
  wrongSet: { "tables/sample.json": { formatVersion: 2, tables: [1] } }
};
await compare("campaign rejection and warning", async (ctx) => {
  const { prefix, save, action, post, dataDir, native } = ctx;
  for (const [key, bundle] of Object.entries(bad)) {
    const error = await stage(ctx, bundle, 400);
    save(key, error);
  }
  const root = prefix + "/campaign/";
  for (const [i, bundle] of [
    room({ theme: "old-skin", dice3dTheme: "unknown" }),
    room({ theme: "digital", dice3dTheme: "sea-glass" }),
    room({ systemConfiguration: { base: "unknown", modules: [], resolutions: {} } }),
    { ...manifest({ bundleVersion: 1 }), "references/handout.md": "# Notes" },
    { ...manifest({ bundleVersion: 2 }), "maps/cove.png": png(8) },
    { ...manifest({ bundleVersion: 4 }), "room.json": { groupState: { "$director.notes": "secret" } } },
    { "assets/notes.json": { sheet: { $profile: "missing" }, name: "Not allowed" } },
    { "assets/notes.json": { kind: "sled", name: "Unavailable" } },
    { "wiki/file.md": "🎵".repeat(65536) },
    {
      "maps/rain.png": png(2),
      "tables/wrong.json": {
        formatVersion: 1,
        tables: [{ name: "Demo", columns: ["Text"], dice: "d6", tags: ["unknown"], rows: [] }]
      }
    },
    {
      "tables/range.json": {
        formatVersion: 1,
        tables: [
          { name: "Broken", dice: "d6", columns: ["Sample"], rows: [{ min: 1, max: 4, label: "5-6", cells: ["x"] }] }
        ]
      }
    }
  ].entries()) {
    const { token, ...body } = await stage(ctx, bundle);
    if (body.previous) delete body.previous.importedAt;
    save("warn " + i, body);
    const expected = [2, 6].includes(i) ? 400 : 200;
    save("commit " + i, await post(root + token + "/apply", { takeRoomSettings: true }, expected));
    if (expected === 400) await action("DELETE", root + token, {}, 204);
  }
  for (const [i, files] of [
    pc({ name: "Scout", sheet: { hpMax: "broken" } }),
    { "audio/x.mp3": "not mp3" },
    { "references/notes.md": new Uint8Array([255, 0]) },
    { "assets/notes.json": { portrait: "assets/a.png" }, "assets/a.png": "not-png" }
  ].entries()) {
    const { token } = await stage(ctx, files);
    save("invalid payload " + i, await post(root + token + "/apply", {}, 400));
    await action("DELETE", root + token, {}, 204);
  }
  if (native) {
    for (const files of [
      { "maps/../outside.png": png(1) },
      { "wiki/COM1.md": "reserved" },
      { "wiki/a. /b.md": "hidden" },
      { "/escape.txt": "test" }
    ])
      await stage(ctx, files, 400);
    assert.deepEqual(readdirSync(path.join(dataDir, "imports")), []);
  }
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  try {
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("SELECT count(*) AS n FROM table_sets").get().n, 0);
  } finally {
    db.close();
  }
});
