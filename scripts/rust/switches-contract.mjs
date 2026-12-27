// Replace a live definition without resetting a room. Only changes made by a
// GM are pinned. Removed switches must disappear, then survive reinstall.
import assert from "node:assert/strict";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { compare } from "./room-cases.mjs";
await compare("optional rules and reinstalls", async ({ base, prefix, player, action, get, gm, save }) => {
  const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
  const definition = JSON.parse(strFromU8(files["system.json"]));
  const tags = definition.optionalRules[0];
  const labels = { id: "labels", label: "Labels", feature: "tags", default: false };
  const reinstall = async (...rules) => {
    const body = new FormData();
    files["system.json"] = strToU8(JSON.stringify({ ...definition, optionalRules: rules }));
    body.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
    const res = await fetch(base + "/api/admin/systems", { method: "POST", body, headers: { cookie: gm.cookie } });
    assert.equal(res.status, 200, await res.text());
  };
  const check = async (name, rules, enabled) => {
    const { room, optionalRules } = await get(prefix, player);
    assert.deepEqual(room.rules, rules);
    assert.equal((await get(prefix + "/tags", player)).enabled, enabled);
    save(name, { rules: room.rules, optionalRules });
  };
  const patch = (rules, status = 204, user = gm) => action("PATCH", prefix, { rules }, status, user);
  await reinstall(tags, labels);
  await check("initial", { tags: false, labels: false }, false);
  save("player", await patch({ labels: true }, 403, player));
  await patch({ labels: true });
  await check("alternate feature", { tags: false, labels: true }, true);
  await reinstall({ ...tags, default: true });
  await check("retired", { tags: true }, true);
  await reinstall(tags, { ...labels, required: true, default: true });
  save("required", await patch({ tags: true, labels: false }, 400));
  await check("rejected batch rolls back", { tags: false, labels: true }, true);
  await reinstall(tags, labels);
  await check("reinstated", { tags: false, labels: true }, true);
  await patch({ labels: false, tags: false });
  await reinstall({ ...tags, default: true }, { ...labels, default: true });
  await check("pinned", { tags: false, labels: false }, false);
  await reinstall({ ...tags, default: true, required: true }, labels);
  await check("required supersedes pinned", { tags: true, labels: false }, true);
});
