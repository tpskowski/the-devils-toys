// Pass locally available system directories. No names, response bodies or
// imported data are printed, including on failure.
import { runSmoke } from "../harness.mjs";
import { archive, sample, stage, submit } from "./campaign-cases.mjs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { unzipSync } from "fflate";
import assert from "node:assert/strict";
const [bin, ...roots] = process.argv.slice(2);
assert(bin && roots.length);
function hash(value) {
  const bytes = JSON.stringify(value, (key, v) => {
    if (
      [
        "exportedAt",
        "updatedAt",
        "createdAt",
        "expiresAt",
        "installedAt",
        "token",
        "importedAt",
        "dccGearRevision"
      ].includes(key)
    )
      return;
    if (typeof v === "string" && ["imageUrl", "portraitUrl", "url"].includes(key) && v.startsWith("/api/"))
      return v.replace(/\?v=(?:[a-f0-9]{12}|[a-f0-9-]{36}(?:\.\w+)?)$/, "?v=generated");
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
    return v;
  });
  return createHash("sha256").update(bytes).digest("hex");
}
async function run(root, native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = path.resolve(bin);
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const result = {};
  const check = (key, v) => {
    result[key] = hash(v);
  };
  let step = "startup";
  try {
    const def = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
    await runSmoke((native ? "Rust" : "Node") + " portable campaign", async (h) => {
      const gm = await h.setup("Keeper", "strong-example-password");
      const id = await h.installSystem(gm.cookie, root);
      const post = (url, data, status = 201) =>
        h.request(url, { method: "POST", headers: gm.headers, body: JSON.stringify(data) }, status);
      const get = (url, user = gm) => h.request(url, { headers: user.headers });
      const room = (await post("/api/rooms", { name: "Initial", system: id })).room.id;
      const exportFiles = async (room) =>
        unzipSync((await h.bytes("/api/rooms/" + room + "/campaign/export", { headers: gm.headers })).bytes);
      step = "prepare archive";
      const first = await exportFiles(room);
      const settings = JSON.parse(Buffer.from(first["room.json"]));
      const files = sample();
      files["manifest.json"] = { ...files["manifest.json"], system: id, bundleVersion: 4 };
      files["room.json"] = {
        ...settings,
        name: "Second room",
        musicEnabled: true,
        wikiEnabled: true,
        groupState: { "$director.private": "private-marker", other: "ordinary" }
      };
      files["characters/fresh.json"] = { name: "Starter", sheet: {} };
      const hp = def.npcStatblock.hitPointsKey;
      const side = def.initiative.sides?.[0]?.id;
      const npc = files["npcs/bird.json"];
      npc.statblock = { [hp]: 6 };
      const stats = def.npcStatblock.fields.filter((v) => v.kind === "text" && v.key !== "portrait");
      const editable = stats.find((v) => v.editableInEncounter);
      const encounter = files["encounters/bluff.json"];
      encounter.sides = side ? [{ side, initiative: 2 }] : [];
      encounter.combatants = [
        {
          npc: "npcs/bird.json",
          zone: "Top",
          ...(side ? { side } : {}),
          ...(editable ? { statblockText: { [editable.key]: "new description" } } : {}),
          statblockOverrides: { [hp]: 3, missing: 5 }
        }
      ];
      files["items/index.json"].added[0].listKey = def.characterSheet.lists[0]?.key ?? "inventory";
      const firstAsset = def.groupPage?.groupAssets?.[0];
      if (firstAsset) files["assets/boat.json"].kind = firstAsset.kind;
      const ctx = { ...h, gm, prefix: "/api/rooms/" + room };
      step = "stage";
      const preview = await stage(ctx, files);
      check("preview", preview);
      step = "review";
      const required = await post(
        ctx.prefix + "/campaign/" + preview.token + "/review",
        { selection: ["encounters/bluff.json", "wiki"] },
        200
      );
      check("required", required);
      step = "apply";
      const applied = await post(ctx.prefix + "/campaign/" + preview.token + "/apply", { takeRoomSettings: true }, 200);
      assert.equal(applied.characters.added, 1);
      assert.equal(applied.npcs.added, 2);
      check("apply", applied);
      const player = await h.redeem(
        (await post(ctx.prefix + "/invitations", { username: "Explorer" })).invitation.token,
        "example-player-password"
      );
      for (const suffix of [
        "",
        "/characters",
        "/npcs",
        "/items",
        "/encounters",
        ...(def.groupPage ? ["/group"] : []),
        ...(def.composition ? ["/system-configuration"] : [])
      ]) {
        step = "view " + suffix;
        check("view " + suffix, await get(ctx.prefix + suffix));
      }
      if (def.groupPage) {
        const view = await get(ctx.prefix + "/group", player);
        assert(!JSON.stringify(view).includes("private-marker"));
        check("player group", view);
      }
      step = "repeat";
      const again = await stage(ctx, files);
      check("next preview", again);
      const repeat = await post(ctx.prefix + "/campaign/" + again.token + "/apply", { policy: "replace" }, 200);
      assert.equal(repeat.media.unchanged, 5);
      check("repeat", repeat);
      step = "rebuild";
      const next = await exportFiles(room);
      assert.equal(JSON.parse(Buffer.from(next["manifest.json"])).bundleVersion, 4);
      for (const file of Object.keys(next).sort()) {
        const bytes = Buffer.from(next[file]);
        check("output " + file, file.endsWith(".json") ? JSON.parse(bytes) : bytes);
      }
      step = "create";
      const newRoom = await submit(ctx, "/api/rooms/from-campaign", archive(next));
      check("new room", newRoom);
      assert.equal(newRoom.imported.characters.added, 0);
      step = "restore";
      check("restored NPCs", await get("/api/rooms/" + newRoom.room.id + "/npcs"));
      check("restored encounters", await get("/api/rooms/" + newRoom.room.id + "/encounters"));
    });
  } catch {
    throw new Error((native ? "Rust" : "Node") + " failed during " + step);
  }
  return result;
}
for (const [i, root] of roots.entries()) {
  const a = await run(root, false),
    b = await run(root, true);
  const keys = Object.keys(a);
  const errors = keys.flatMap((k, i) => (a[k] !== b[k] ? [i] : []));
  assert.equal(Object.keys(b).length, keys.length);
  assert.deepEqual(errors, [], "Comparison indices");
  console.log("System", i + 1, "passed", keys.length, "campaign comparisons");
}
