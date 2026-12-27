import { compare } from "./room-cases.mjs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
await compare(
  "NPC catalogues and visibility",
  async ({ save, action, get, post, room, prefix, other, dataDir, gm, player, native }) => {
    const base = prefix + "/npcs";
    const npc = (id) => base + "/" + id;
    const initial = await get(base);
    save("catalog", initial);
    save("private", await get(base, player, 403));
    save("spawned hidden", await get(base + "/spawned", player, 403));
    save("bad choice", await post(base + "/from-catalog", {}, 400));
    save("unknown choice", await post(base + "/from-catalog", { name: "absent" }, 404));
    const name = "Tin Rat";
    const entry = initial.catalog.find((v) => v.name === name);
    const guard = { name: "Sentinel", notes: "hidden instructions", statblock: { hp: 8, armor: 2 } };
    for (const [i, value] of [
      {},
      { ...guard, name: " " },
      { ...guard, statblock: { arm: 4 } },
      { ...guard, statblock: { hp: "x" } },
      { ...guard, statblock: { hp: true } }
    ].entries()) {
      save("invalid " + i, await post(base, value, 400));
    }
    const made = await post(base, guard);
    save("custom", made);
    const id = made.npc.id;
    save("edit portrait", await action("PATCH", npc(id), { name, notes: "", portrait: null }, 400));
    save("edit", await action("PATCH", npc(id), { name: "Captain", notes: "secret" }, 204));
    save("edit visible", await get(base));
    save("bad reveal", await post(npc(id) + "/reveal", { revealed: 1 }, 400));
    save("reveal", await post(npc(id) + "/reveal", { revealed: true }, 204));
    const shown = await get(base + "/revealed", player);
    assert.deepEqual(shown, { npcs: [{ id, name: "Captain" }] });
    save("shown", shown);
    const clone = await post(npc(id) + "/clone", {});
    assert(!clone.npc.revealed);
    save("clone", clone);
    const copy = (roomId, status = 201) => post(npc(id) + "/copy-to", { roomId }, status);
    save("copy here", await copy(room, 400));
    save("copy absent", await copy(9999, 404));
    save("copy other system", await copy(other, 409));
    const twin = (await post("/api/rooms", { name: "Twin", system: "toybox" })).room;
    save("copy twin", await copy(twin.id));
    save("default visibility", await get("/api/rooms/" + twin.id + "/npcs"));
    const from = () => post(base + "/from-catalog", { name });
    save("stock", await from());
    const key = base + "/catalog/" + encodeURIComponent(entry.catalogKey);
    const customized = await action("PUT", key, guard);
    save("override", customized);
    save("repeated override", await action("PUT", key, guard));
    save("use override", await from());
    const group = await post(prefix + "/encounters", { name: "Test" });
    const list = prefix + "/encounters/" + group.encounter.id + "/combatants";
    const placed = await post(list, { kind: "npc", npcId: customized.npc.id });
    save("in play", await get(base + "/spawned"));
    const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
    try {
      const result = () =>
        db
          .prepare(
            "SELECT c.name,c.hp_current,n.spawned,n.revealed,n.source_catalog_key FROM encounter_combatants c JOIN custom_npcs n ON n.id=c.npc_id WHERE c.id=?"
          )
          .get(placed.combatantId);
      save("before delete", result());
      // An older encounter can still refer to the override itself.
      db.prepare("UPDATE encounter_combatants SET npc_id=? WHERE id=?").run(customized.npc.id, placed.combatantId);
      if (native) {
        db.exec("CREATE TRIGGER fail_npc BEFORE DELETE ON custom_npcs BEGIN SELECT RAISE(ABORT,'synthetic'); END");
        await action("DELETE", npc(customized.npc.id), {}, 500);
        assert.equal(result().spawned, 0);
        db.exec("DROP TRIGGER fail_npc");
      }
      await action("DELETE", npc(customized.npc.id), {}, 204);
      assert.equal(result().spawned, 1);
      save("preserved", result());
    } finally {
      db.close();
    }
    save("surviving combatant", await get(base + "/spawned"));
    save("restored", await get(base));
    save("missing delete", await action("DELETE", npc(customized.npc.id), {}, 404));
    await post(npc(id) + "/reveal", { revealed: false }, 204);
    save("hidden", await get(base + "/revealed", player));
  }
);
