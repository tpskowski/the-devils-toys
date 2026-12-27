import { compare } from "./core-cases.mjs";
import assert from "node:assert/strict";
await compare("feats", async ({ step, save, get, post, player, ally, gm, group, pc, patch, sheet, prefix, def }) => {
  const route = group + "/core-feats";
  const hero = await pc(player, "First"),
    friend = await pc(ally, "Second");
  const feats = ["cash-flow", "always-prepared", "ill-make-a-phone-call"].map((k) => ({
    catalogueId: def.entryCatalogues
      .find((c) => c.fieldKey === "feats")
      .options.find((f) => f.id.endsWith("/core/feat/" + k)).id
  }));
  patch(hero, { cash: 2, adrenaline: 6, feats, inventory: [] });
  patch(friend, { cash: 4, adrenaline: 4, feats: ["Cash Flow"] });
  const view = async (user = gm) => get(route, user);
  const normalize = (v) => (v.contacts ? { ...v, contacts: v.contacts.map(({ id, ...entry }) => entry) } : v);
  const send = async (k, data, user = player, status = 200) => {
    const revision = (await view(user)).revision;
    const result = await post(route, { revision, ...data }, status, user);
    save(k, normalize(result));
    return result;
  };
  step("session");
  save("director", await view());
  save("player", await view(player));
  const start = { type: "start-session", name: "Session  1", excluded: [friend] };
  await send("denied", start, player, 403);
  await send("empty", {}, gm, 400);
  await send("missing", { ...start, excluded: [900] }, gm, 409);
  await send("start", start, gm);
  assert.equal(sheet(hero).cash, 3);
  assert.equal(sheet(friend).cash, 4);
  await send("duplicate", { ...start, name: "SESSION 1" }, gm, 409);
  await send("stale", { ...start, name: "Next", revision: 0 }, gm, 409);
  step("prepared");
  const prepare = { type: "prepare", expectedAdrenaline: 6, kind: "gear", detail: "Example gear" };
  await send("no feat", prepare, ally, 403);
  await send("stale points", { ...prepare, expectedAdrenaline: 5 }, player, 409);
  await send("prepared", prepare);
  assert.equal(sheet(hero).inventory[0], prepare.detail);
  const items = (await get(group)).itemCatalogue.inventory;
  const weapon = items.find((v) => v.weapon && v.name.length < 160);
  if (weapon) {
    await send("weapon", { ...prepare, detail: weapon.name, expectedAdrenaline: 5 });
    save("inventory", sheet(hero));
  }
  const size = def.characterSheet.lists.find((l) => l.key === "inventory").slots.length;
  patch(hero, { inventory: Array(size).fill("Full"), adrenaline: 4 });
  await send("blocked", { ...prepare, expectedAdrenaline: 4 }, player, 409);
  assert.equal(sheet(hero).adrenaline, 4);
  await send("information", { ...prepare, kind: "information", expectedAdrenaline: 4 });
  step("requests");
  await send("contact", {
    type: "phone",
    expectedAdrenaline: 3,
    request: { kind: "cash", amount: 3, contact: "Caller" }
  });
  await send("pending", {
    type: "phone",
    expectedAdrenaline: 2,
    request: { kind: "favor", detail: "A ride", contact: "Caller" }
  });
  const director = await view(),
    other = await view(ally);
  assert.equal(director.contacts.length, 2);
  assert.equal(other.contacts.length, 0);
  save("gm pending", normalize(director));
  save("other", other);
  save("notes", await get(prefix + "/messages"));
});
