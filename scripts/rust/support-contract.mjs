import { compare } from "./core-cases.mjs";
import assert from "node:assert/strict";
await compare(
  "support",
  async ({ step, save, post, get, action, gm, player, ally, db, room, pc, sheet, group, prefix, mission }) => {
    const hero = await pc(player, "One", { gritLost: 5, adrenaline: 2, spotlight: 3 });
    const other = await pc(ally, "Two", { gritLost: 2, adrenaline: 6, spotlight: 1 });
    const support = group + "/core-supporting",
      recovery = group + "/core-recovery",
      plan = group + "/core-plan-b";
    const revision = async () => (await get(support)).revision;
    const profile = {
      name: "Visitor",
      help: "Points out a clue",
      flaw: "Loses papers",
      introduced: false,
      flawRevealed: true,
      withParty: false,
      attributes: { brawn: 4, nerves: 3, smooth: 3, focus: 3, crime: 4 }
    };
    let id;
    const check = async (k, input, user = gm, status = 200) => {
      const v = await post(support, { revision: await revision(), ...(id ? { id } : {}), ...input }, status, user);
      if (v.characters?.length) id = v.characters[0].id;
      save(k, v.characters ? { ...v, characters: v.characters.map(({ id, ...c }) => c) } : v);
      return v;
    };
    step("support introduction");
    save("cold", await get(support));
    await check("bad profile", { type: "add", profile: { ...profile, help: "  " } }, gm, 400);
    await check("player add", { type: "add", profile }, player, 403);
    await check("hidden", { type: "add", profile });
    save("player view", await get(support, player));
    assert.equal((await get(support, player)).characters.length, 0);
    await check("hidden loss", { type: "lose-grit" });
    await check("edit", { type: "edit", profile: { ...profile, withParty: true, flawRevealed: false } });
    const publicView = (await get(support, player)).characters[0];
    assert(!("flaw" in publicView || "attributes" in publicView));
    assert(publicView.introduced);
    step("rest");
    save("break version", await post(recovery, { reason: "break" }, 400));
    save("break stale", await post(recovery, { reason: "break", revision: 0 }, 409));
    save("player rest", await post(recovery, {}, 403, player));
    save("shot", await post(recovery, {}));
    assert.equal(sheet(hero).gritLost, 0);
    assert.equal(sheet(other).gritLost, 0);
    const rest = await post(recovery, { reason: "break", revision: await revision() });
    assert.equal(rest.supporting.length, 1);
    save("break", rest);
    step("companion rescue");
    for (let i = 1; i <= 4; i++) await check("loss " + i, { type: "lose-grit" });
    await check("already pending", { type: "lose-grit" }, gm, 409);
    await check("rescue without hero", { type: "rescue", expectedSpotlight: 1 }, gm, 403);
    await check("stale rescue", { type: "rescue", expectedSpotlight: 2 }, player, 409);
    await check("rescue", { type: "rescue", expectedSpotlight: 3 }, player);
    assert.equal(sheet(hero).spotlight, 2);
    await check("sacrifice", { type: "sacrifice", benefit: "extreme", deed: "Held the door" }, ally);
    await check("not active", { type: "sacrifice", benefit: "extreme", deed: "Held the door" }, ally, 409);
    step("plan");
    const move = async (shot, mission = "First", extra = {}) =>
      action("PATCH", group, { revision: await revision(), state: { mission, shot, ...extra } });
    const propose = { type: "propose", option: "backup", description: "A hand" };
    const vote = { type: "vote", agree: true };
    const call = async (k, body, user = player, status = 200) =>
      save(k, await post(plan, { revision: await revision(), ...body }, status, user));
    await call("no mission", propose, player, 409);
    await move("Bridge");
    await call("invalid", {}, player, 400);
    await call("gm propose", propose, gm, 403);
    await call("propose", propose);
    await call("duplicate", propose, ally, 409);
    await call("reject", { ...vote, agree: false }, ally);
    await call("other cancel", { type: "cancel" }, ally, 403);
    save("active proposal", await get(plan, ally));
    const setActive = (id) =>
      db
        .prepare("UPDATE memberships SET active_character_id=? WHERE room_id=? AND account_id=?")
        .run(id, room, ally.account.id);
    setActive(null);
    await call("ineligible", vote, player, 409);
    assert.equal((await get(plan, player)).view.proposal, undefined);
    setActive(other);
    await call("withdraw", { type: "cancel" }, gm);
    await call("second", propose);
    await call("stale", { ...vote, revision: 0 }, ally, 409);
    await call("agree", vote, ally);
    assert.equal(mission().backup, true);
    save("common", await get(group, player));
    await call("spent shot", propose, player, 409);
    await move("Roof");
    await call("spent", propose, player, 409);
    await call("solo", { ...propose, type: "solo", option: "bullet" });
    await move("Car");
    await call("ineligible again", { ...propose, option: "bluff" }, player, 403);
    await call("unanimous", { ...propose, option: "bluff" }, ally);
    await move("Front", "Second", { "planB.backup": "other" });
    await call("alternative", propose, ally, 409);
    await move("Front", "Second");
    await call("other mission", propose);
    await move("Finale", " FIRST ");
    save("preserved", await get(plan, player));
    assert.equal((await get(plan)).view.history.length, 3);
    for (const key of ["backup", "bluff", "bullet"]) assert.equal(mission()[key], true);
    save("notes", await get(prefix + "/messages", ally));
  }
);
