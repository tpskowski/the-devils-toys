// Install a disposable variant that rolls initiative and maps an NPC field
// to a live attack table. Exercise edits against the same room as a player.
import assert from "node:assert/strict";
import sharp from "sharp";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { compare } from "./room-cases.mjs";
await compare(
  "attack history, portraits and revocation",
  async ({ base, bytes, upload, prefix, room, get, post, action, gm, player, save }) => {
    const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
    const definition = JSON.parse(strFromU8(files["system.json"]));
    const doc = JSON.parse(strFromU8(files["tables/toybox.json"]));
    const id = doc.tables[0].id;
    const hidden = doc.tables[1];
    hidden.classification = "gm";
    definition.initiative.sideOrder = "roll";
    definition.npcStatblock.attackTables = { field: "attacks", preventRepeat: true, byValue: { strike: id } };
    files["system.json"] = strToU8(JSON.stringify(definition));
    files["tables/toybox.json"] = strToU8(JSON.stringify(doc));
    const body = new FormData();
    body.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
    const installed = await fetch(base + "/api/admin/systems", {
      method: "POST",
      body,
      headers: { cookie: gm.cookie }
    });
    assert.equal(installed.status, 200, await installed.text());
    const tables = prefix + "/rules-tables/system%3Atoybox/";
    save("rules", await get(tables + id, player));
    save("gm rules", await get(tables + hidden.id));
    save("private", await get(tables + hidden.id, player, 403));
    const encounters = prefix + "/encounters";
    const encounter = encounters + "/" + (await post(encounters, { name: "Storm" })).encounter.id;
    const side = encounter + "/sides/enemies";
    save("initiative", await action("PATCH", side, { initiative: 5 }));
    save("clear", await action("PATCH", side, { initiative: null }));
    await action("PATCH", side, { initiative: 4.5 }, 400);
    await action("PATCH", side, { initiative: 3 }, 403, player);
    const added = await post(encounter + "/combatants", {
      kind: "npc",
      newNpc: { name: "Bear", notes: "Hidden", statblock: { hp: 7, attacks: "strike" } }
    });
    const target = encounter + "/combatants/" + added.combatantId + "/attack-table";
    await get(target, player, 403);
    await post(target, { row: 1, revision: 0 }, 403, player);
    save("unset", await get(target));
    save("first attack", await post(target, { row: 0, revision: 0 }));
    save("stale", await post(target, { row: 1, revision: 0 }, 409));
    save("repeat", await post(target, { row: 0, revision: 1 }, 400));
    save("next attack", await post(target, { row: 1, revision: 1 }));
    save("seen", await get(target));
    const hirelings = prefix + "/group/hirelings";
    const hire = (await post(hirelings, { name: "Sentry", sheet: {} })).hireling;
    const image = hirelings + "/" + hire.id + "/image";
    const png = await sharp({ create: { width: 55, height: 44, channels: 3, background: "#A077A9" } })
      .png()
      .toBuffer();
    const file = new File([png], "sentry.png", { type: "image/png" });
    await upload(image, player.cookie, { file }, 403);
    await upload(image, gm.cookie, { file: new File(["png"], "bad.png", { type: "image/png" }) }, 415);
    const {
      body: { hireling: updated }
    } = await upload(image, gm.cookie, { file });
    assert.equal(updated.revision, hire.revision + 1);
    assert.deepEqual((await bytes(image, { headers: player.headers })).bytes, png);
    await action("DELETE", image, {}, 403, player);
    save("removed portrait", await action("DELETE", image, {}));
    await bytes(image, { headers: gm.headers }, 404);
    const item = (
      await post(prefix + "/items", {
        listKey: "inventory",
        name: "Scalpel",
        spec: "D6",
        cost: "5",
        detail: "",
        category: ""
      })
    ).item;
    const itemPath = prefix + "/items/" + encodeURIComponent(item.id);
    await action("DELETE", itemPath, {}, 204);
    save("repeat item deletion", await action("DELETE", itemPath, {}, 404));
    const revocation = "/api/management/players/" + player.account.id + "/rooms/" + room;
    await action("DELETE", revocation, {}, 204);
    save("revoked access", await get(tables + id, player, 403));
    await action("DELETE", revocation, {}, 404);
  }
);
