import { compare } from "./core-cases.mjs";
import { choices } from "./core-choices.mjs";
import assert from "node:assert/strict";
await compare(
  "growth",
  async ({ step, save, get, post, player, ally, db, native, def, characters, pc, sheet, patch }) => {
    const d = def.coreHeroCreation;
    const builds = [...choices(d)];
    assert(builds.length > 0);
    step("guided");
    for (const [i, role] of d.roles.entries()) {
      const coreHero = builds.find((c) => c.role === role.id && c.age === ["Young", "Adult", "Old"][i % 3]);
      if (!coreHero) continue;
      const v = await post(characters, { name: "Example " + i, coreHero }, 201, ally);
      save("built " + i, v);
    }
    const c = builds.find((c) => c.age === "Adult");
    const create = (extra) => post(characters, { name: "Invalid", coreHero: c, ...extra }, 400, player);
    save("bad gear", await create({ coreHero: { ...c, gear: [{ choice: 99 }] } }));
    save("mixed", await create({ sheet: { role: "abc" } }));
    save("mixed build", await create({ dccFunnel: true }));
    save("bad feat", await create({ coreHero: { ...c, tropeFeat: "invalid" } }));
    const id = await pc(player, "Main", { spotlight: 1, adrenaline: 1, feats: [], advancements: 0 });
    const path = characters + "/" + id + "/advancement",
      grant = path + "/grant";
    const feats = d.feats.filter((f) => f.catalogueId !== d.youngFeat);
    const skills = d.skills.map((s) => s.key);
    patch(id, Object.fromEntries(skills.map((k) => [k, 1])));
    step("grant");
    const award = { milestone: "turning-point", label: "One" };
    save("player grant", await post(grant, award, 403, player));
    save("invalid grant", await post(grant, {}, 400));
    save("invalid response", await post(path, {}, 400, player));
    const first = await post(grant, award, 201);
    save("granted", first);
    assert.deepEqual(await post(grant, award), first);
    save("pending", await post(grant, { ...award, label: "Two" }, 409));
    const advance = (idx, keys) => ({ type: "advance", skills: keys, feat: feats[idx].catalogueId });
    const start = { ...first, choice: advance(0, skills.slice(0, 2)) };
    save("director", await post(path, start, 403));
    save("other", await post(path, start, 403, ally));
    save("unavailable", await post(path, { ...start, grantId: 9999 }, 409, player));
    save("missing", await post(path, { ...first, choice: advance(0, ["missing", "missing"]) }, 400, player));
    step("apply");
    if (native) {
      const before = sheet(id);
      db.exec(
        "CREATE TRIGGER fail_grant BEFORE UPDATE ON core_advancement_grants BEGIN SELECT RAISE(ABORT,'failed grant'); END"
      );
      await post(path, start, 500, player);
      db.exec("DROP TRIGGER fail_grant");
      assert.deepEqual(sheet(id), before);
    }
    const applied = await post(path, start, 201, player);
    save("advanced", applied);
    assert.deepEqual(await post(path, start, 200, player), applied);
    assert.equal(sheet(id).advancements, 1);
    save("changed", await post(path, { ...first, choice: advance(1, skills.slice(2, 4)) }, 409, player));
    save("already used", await post(grant, award, 409));
    step("milestones");
    for (let i = 1; i < 3; i++) {
      const v = await post(grant, { ...award, label: "More " + i }, 201);
      save("advance " + i, await post(path, { ...v, choice: advance(i, skills.slice(i * 2, i * 2 + 2)) }, 201, player));
    }
    assert.equal(sheet(id).advancements, 3);
    const refine = await post(grant, { milestone: "showdown", label: "Refine" }, 201);
    save("over cap", await post(path, { ...refine, choice: advance(3, skills.slice(0, 2)) }, 400, player));
    const swap = { index: 0, expected: feats[0].catalogueId, feat: feats[3].catalogueId };
    save(
      "stale",
      await post(
        path,
        { ...refine, choice: { type: "refine", remove: [], add: [], swap: { ...swap, expected: "gone" } } },
        400,
        player
      )
    );
    save(
      "swap",
      await post(
        path,
        { ...refine, choice: { type: "refine", remove: skills.slice(0, 2), add: skills.slice(6, 8), swap } },
        201,
        player
      )
    );
    const change = await post(grant, { milestone: "between-campaigns", label: "A change" }, 201);
    const value = d.roles.find((v) => ![v.id, v.label].includes(sheet(id).role)).id;
    save(
      "campaign",
      await post(
        path,
        { ...change, choice: { type: "campaign-change", identity: { field: "role", value } } },
        201,
        player
      )
    );
    save("result", sheet(id));
    save("pending after", (await get(characters, player)).coreAdvancements);
  }
);
