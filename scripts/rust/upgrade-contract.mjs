// Exercise the actual replacement transaction and saved state on both hosts.
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { compare } from "./room-cases.mjs";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import assert from "node:assert/strict";
const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
const original = JSON.parse(strFromU8(files["system.json"]));
const before = structuredClone(original);
const rest = (variant) => ({ id: "recovery", scope: "room", variant });
before.composition = {
  defaultBase: "home",
  offerSupplements: true,
  bases: [{ id: "home", label: "Home", modules: ["toybox/home"], mechanics: { recovery: "standard" } }],
  modules: [
    {
      id: "toybox/home",
      label: "Home",
      kind: "base",
      requires: [],
      contentModules: ["toybox/core"],
      mechanics: [rest("standard")]
    },
    { id: "toybox/extra", label: "Extra", kind: "book", requires: ["toybox/foes"], contentModules: ["toybox/gm"] },
    { id: "toybox/foes", label: "Foes", kind: "book", requires: [], contentModules: [] }
  ]
};
before.npcCatalog.entries = ["stay", "lost"].map((name) => ({
  id: "toybox/" + name,
  name,
  markdown: "A guard.",
  statblock: {},
  requires: ["toybox/foes"]
}));
const conflict = structuredClone(before);
conflict.composition.modules[1].mechanics = [rest("fast")];
const moved = structuredClone(conflict);
moved.composition.modules.pop();
moved.composition.modules[1].requires = [];
moved.npcCatalog.entries = [{ ...moved.npcCatalog.entries[0], requires: ["toybox/home"] }];
const last = structuredClone(moved);
last.composition.modules.pop();
const incompatible = structuredClone(conflict);
incompatible.composition.modules[0].mechanics = [];

await compare("system upgrade", async ({ base, gm, dataDir, save, prefix, action, get, post, native }) => {
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  try {
    const install = async (d, status = 200) => {
      const form = new FormData();
      form.append(
        "bundle",
        new Blob([zipSync({ ...files, "system.json": strToU8(JSON.stringify(d)) })]),
        "toybox.devilsystem.zip"
      );
      const response = await fetch(base + "/api/admin/systems", {
        method: "POST",
        headers: { cookie: gm.cookie },
        body: form
      });
      const body = await response.json();
      assert.equal(response.status, status, body.error);
      return body;
    };
    const configuration = { base: "home", modules: ["toybox/extra"], resolutions: {} };
    const room = async (name) => (await post("/api/rooms", { name, system: "toybox", configuration })).room.id;
    const route = (id) => "/api/rooms/" + id;
    const settings = (id) => route(id) + "/system-configuration";
    const file = () => readFile(path.join(dataDir, "systems", "toybox", "system.json"));
    save("install", await install(before));
    const a = await room("Northern"),
      b = await room("Southern");
    const start = await get(settings(a)),
      oldFile = await file();
    assert.equal(start.revision, 0);
    save("start", start);
    save("remove composition", await install(original, 400));
    save("change rule", await install(incompatible, 400));
    if (native) {
      db.exec(
        "CREATE TRIGGER block_change BEFORE UPDATE ON room_system_configuration WHEN OLD.room_id=" +
          b +
          " BEGIN SELECT RAISE(ABORT,'late failure'); END"
      );
      await install(conflict, 400);
      db.exec("DROP TRIGGER block_change");
    }
    assert.deepEqual(await file(), oldFile);
    assert.deepEqual(await get(settings(a)), start);
    save("add choice", await install(conflict));
    save("repeat", await install(conflict));
    assert.equal((await get(prefix + "/system-configuration")).revision, 0);
    const pinned = await get(settings(a));
    assert.equal(pinned.revision, 1);
    assert.deepEqual(pinned.configuration.resolutions, { recovery: "standard" });
    save("pinned", pinned);
    db.prepare("INSERT INTO custom_npcs(room_id,created_by,name,catalog_key) VALUES(?,?,?,?)").run(
      a,
      gm.account.id,
      "Lost",
      "id:toybox/lost"
    );
    const add = db.prepare("INSERT INTO custom_npcs(room_id,created_by,name,source_catalog_key) VALUES(?,?,?,?)");
    for (const key of ["id:toybox/stay", null, "id:toybox/lost"]) add.run(a, gm.account.id, "Copy", key);
    const copies = () =>
      db.prepare("SELECT name,source_catalog_key FROM custom_npcs WHERE room_id=? ORDER BY id").all(a);
    save("both active", await install(moved, 400));
    await action("PATCH", route(a), { archived: true }, 204);
    save("one active", await install(moved, 400));
    assert.equal(copies().length, 4);
    await action("PATCH", route(b), { archived: true }, 204);
    save("transfer", await install(moved));
    assert.deepEqual(
      copies().map((row) => row.source_catalog_key),
      ["id:toybox/stay", null]
    );
    save("copies", copies());
    save("explicit book", await install(last, 400));
    for (const id of [a, b]) {
      save("cleanup " + id, (await get("/api/room-config/" + id)).sections);
      save(
        "removed " + id,
        await action("PATCH", settings(id), {
          revision: 1,
          confirmRemoval: true,
          configuration: { ...pinned.configuration, modules: [] }
        })
      );
    }
    save("finished", await install(last));
    save("final config", await get(settings(a)));
  } finally {
    db.close();
  }
});
