// Exercise the new entry preference, revision checks and crew rolls with
// renamed Toybox data. No additional game system is needed for this suite.
import assert from "node:assert/strict";
import { unzipSync, strToU8, strFromU8, zipSync } from "fflate";
import { compare } from "./room-cases.mjs";
import { archive, download, sample, submit } from "./campaign-cases.mjs";
import { crewRollHelp, crewRollLabel } from "../../server/src/crew-roll.ts";

await compare("wizard and crew", async (ctx) => {
  const { action, post, get, save, gm, prefix, player, room } = ctx;
  const setting = "characterWizardOnEntry";
  const preference = async (id) => (await get("/api/rooms/" + id)).room[setting];
  const patch = (id, value, status = 204, actor = gm) =>
    action("PATCH", "/api/rooms/" + id, { [setting]: value }, status, actor);
  assert.equal(await preference(room), false);
  assert.equal(await preference(ctx.other), undefined);
  save(
    "unsupported create",
    await post("/api/rooms", { name: "Unavailable", system: "plainbox", [setting]: true }, 400)
  );
  save("unsupported patch", await patch(ctx.other, true, 400));
  await patch(ctx.other, null);
  save("player preference", await patch(room, true, 403, player));
  await patch(room, true);
  assert.equal(await preference(room), true);
  for (const [url, key] of [
    ["/api/rooms", "rooms"],
    ["/api/room-config/rooms", "rooms"],
    ["/api/room-config/" + room, "room"]
  ]) {
    const value = (await get(url))[key];
    const summary = key === "rooms" ? value.find((v) => v.id === room) : value;
    assert.equal(summary[setting], true);
    save(url, summary);
  }
  const copy = await download(ctx, "explicit");
  assert.equal(JSON.parse(strFromU8(copy.files["room.json"]))[setting], true);
  const restored = await submit(ctx, "/api/rooms/from-campaign", copy.bytes);
  assert.equal(restored.room[setting], true);
  assert.equal(await preference(restored.room.id), true);
  save("new room", restored.room);
  await patch(room, null);
  assert.equal(await preference(room), false);
  const inherited = await download(ctx, "inherited");
  assert(!Object.hasOwn(JSON.parse(strFromU8(inherited.files["room.json"])), setting));
  const fromFile = await submit(
    ctx,
    prefix + "/campaign/stage",
    archive({
      "manifest.json": sample()["manifest.json"],
      "room.json": { [setting]: false, theme: "paper", dice3dTheme: "paper" },
      "campaign.md": "# Setup"
    })
  );
  save(
    "theme and preference",
    await post(prefix + "/campaign/" + fromFile.token + "/apply", { takeRoomSettings: true }, 200)
  );
  const final = (await get(prefix)).room;
  assert.equal(final.theme, "paper");
  assert.equal(final.dice3dTheme, "paper");
  save("paper", final);

  // Reopening an existing sheet is different from starting a new one.
  const route = (base, id) => base + "/characters/" + id + "/creation";
  const existing = (await post(prefix + "/characters", { name: "Existing" }, 201, player)).character;
  const existingPath = route(prefix, existing.id);
  const opened = await action("PATCH", existingPath, { stepId: "name", text: "Existing again" }, 200, player);
  assert.equal(opened.character.creation.existingCharacter, true);
  save("resumed existing", opened);
  save("do not discard an existing sheet", await action("DELETE", existingPath, { discard: true }, 409, player));
  save(
    "nonempty draft",
    await post(prefix + "/characters", { name: "No", sheet: { x: 1 }, startCreation: true }, 400, player)
  );
  save(
    "unassigned draft",
    await post(prefix + "/characters", { name: "No", unassigned: true, startCreation: true }, 400)
  );
  save("no builder", await post("/api/rooms/" + ctx.other + "/characters", { name: "No", startCreation: true }, 400));

  // The system ID selects the server's public crew rules. This is Toybox
  // with an entry preference and a three-slot pack.
  const system = "boy-problems";
  const exported = await ctx.bytes("/api/admin/systems/toybox/export?as=" + system + "&name=Workshop", {
    headers: gm.headers
  });
  const files = unzipSync(exported.bytes);
  const def = JSON.parse(strFromU8(files["system.json"]));
  def.defaultCharacterWizardOnEntry = true;
  def.characterSheet.lists.push({ key: "gear", label: "Gear", slots: ["1", "2", "3"] });
  const kitIndex = def.characterCreation.steps.findIndex((step) => step.id === "kit");
  def.characterCreation.steps[kitIndex] = {
    id: "kit",
    label: "Crew pack",
    kind: "grant",
    listKey: "gear",
    items: ["Compass", "Quill"]
  };
  const publish = async (status) => {
    files["system.json"] = strToU8(JSON.stringify(def));
    const form = new FormData();
    form.append("bundle", new Blob([zipSync(files)]), "workshop.devilsystem.zip");
    await ctx.json("/api/admin/systems", { method: "POST", body: form, headers: { cookie: gm.cookie } }, status);
  };
  await publish(201);
  const systems = (await get("/api/status")).systems;
  assert.equal(systems.find((v) => v.id === system).defaultCharacterWizardOnEntry, true);
  assert.equal((await get("/api/management")).systems.find((v) => v.id === system).defaultCharacterWizardOnEntry, true);
  const workshop = (await post("/api/rooms", { name: "Workshop", system, theme: "paper" })).room;
  save("default on", workshop);
  assert.equal(workshop[setting], true);
  const off = (await post("/api/rooms", { name: "Other room", system, [setting]: false })).room;
  assert.equal(off[setting], false);
  def.defaultCharacterWizardOnEntry = false;
  await publish(200);
  assert.equal(await preference(workshop.id), false);
  await patch(workshop.id, true);
  def.defaultCharacterWizardOnEntry = true;
  await publish(200);
  assert.equal(await preference(off.id), false);
  await patch(off.id, null);
  assert.equal(await preference(off.id), true);

  const base = "/api/rooms/" + workshop.id;
  await action("PATCH", base, { dice3dEnabled: false }, 204);
  const invite = (await post(base + "/invitations", { username: "Maker" })).invitation;
  const owner = await ctx.redeem(invite.token, "long-strong-password");
  const draft = async () =>
    (await post(base + "/characters", { name: "Draft", startCreation: true }, 201, owner)).character;
  const first = await draft();
  assert(first.creation);
  assert.equal(first.creationRevision.length, 64);
  const path = route(base, first.id);
  const edit = { stepId: "name", text: "Latest" };
  save("no revision", await action("PATCH", path, edit, 409, owner));
  const update = (await action("PATCH", path, { ...edit, revision: first.creationRevision }, 200, owner)).character;
  assert.notEqual(update.creationRevision, first.creationRevision);
  const check = { discard: true, revision: update.creationRevision };
  save("not owner", await action("DELETE", path, check, 403, gm));
  save("missing confirmation", await action("DELETE", path, { revision: check.revision }, 400, owner));
  save("stale discard", await action("DELETE", path, { discard: true, revision: first.creationRevision }, 409, owner));
  save("stale finish", await post(path + "/finish", { revision: first.creationRevision }, 409, owner));
  await action("DELETE", path, check, 204, owner);
  const second = await draft();
  assert(second.id > first.id);
  await action("DELETE", path, check, 404, owner);
  const path2 = route(base, second.id);
  const done = await post(path2 + "/finish", { revision: second.creationRevision }, 200, owner);
  assert.equal(done.character.creation, null);
  save("finished", done.character.name);
  await action("DELETE", path2, { discard: true, revision: done.character.creationRevision }, 409, owner);
  await action("PATCH", path2, { ...edit, revision: done.character.creationRevision }, 409, owner);
  assert((await get(base + "/characters", owner)).characters.some((c) => c.id === second.id));

  // Keep unrelated items and slot metadata when a grant is deferred and
  // later retried. A full pack must not silently discard a manual item.
  let maker = await draft();
  const packPath = base + "/characters/" + maker.id;
  const setGear = async (gear) => {
    maker = (
      await action("PATCH", packPath, { sheet: { gear, crewGearUses1: 2, gearWeapons: [true, false] } }, 200, owner)
    ).character;
  };
  const equip = async (tag, fields = {}, status = 200) => {
    const result = await post(
      packPath + "/creation/roll",
      { stepId: "kit", revision: maker.creationRevision, ...fields },
      status,
      owner
    );
    if (result.character) maker = result.character;
    save(tag, result);
  };
  const full = ["Manual", "Pencil", "Book"];
  await setGear(full);
  await equip("full pack conflict", {}, 409);
  await equip("defer grant", { deferIfFull: true });
  assert.deepEqual(maker.sheet.gear, full);
  assert.equal(maker.creation.steps.kit.applied, undefined);
  await setGear(["", "Pencil", ""]);
  await equip("retry grant");
  assert.deepEqual(maker.sheet.gear, ["Compass", "Pencil", "Quill"]);
  assert.deepEqual(maker.creation.steps.kit.gearSlots, [0, 2]);
  assert.equal(maker.sheet.crewGearUses1, 2);
  await equip("no duplicate kit");
  await setGear(["Personal", "Pencil", "Quill"]);
  await equip("hand edit conflicts", {}, 409);
  await equip("keep hand edit", { deferIfFull: true });
  assert.deepEqual(maker.sheet.gear, ["Personal", "Pencil", "Quill"]);
  assert.deepEqual(maker.creation.steps.kit.gearSlots, [0, 2]);
  await setGear(["Personal", "", "Quill"]);
  await equip("move kit around hand edit");
  assert.deepEqual(maker.sheet.gear, ["Personal", "Compass", "Quill"]);
  assert.deepEqual(maker.creation.steps.kit.gearSlots, [1, 2]);
  assert.equal(maker.sheet.crewGearUses1, undefined);

  const active = (await post(base + "/characters", { name: "Tester", sheet: { number: 4 } }, 201, owner)).character;
  const dice = base + "/rolls";
  const request = { expression: "1d6", crewCharacterId: active.id };
  for (const change of [
    { expression: "2d6" },
    { private: true },
    { invisible: true },
    { count: 1 },
    { resultMode: "separate" }
  ])
    save("reject " + JSON.stringify(change), await post(dice, { ...request, ...change }, 400, owner));
  save("missing target", await post(dice, { ...request, crewCharacterId: second.id }, 400, owner));
  save("other account", await post(dice, request, 403));
  save("wrong room", await post(prefix + "/rolls", request, 403, player));
  const sent = [];
  for (let i = 0; i < 24; i++) {
    const approach = [undefined, "emotions", "swords"][i % 3];
    const { message, roll } = await post(dice, { ...request, crewApproach: approach }, 201, owner);
    assert.equal(
      message.body,
      crewRollLabel("Tester", approach) + " → " + roll.total + " · " + crewRollHelp(roll.total, 4, approach)
    );
    assert.equal(message.rollClass, roll.total === 4 ? "crit" : undefined);
    sent.push(message);
  }
  const history = (await get(base + "/messages")).messages;
  for (const message of sent) {
    const stored = history.find((v) => v.id === message.id);
    assert.equal(stored.body, message.body);
    assert.equal(stored.rollClass, message.rollClass);
  }
  save("verified crew history", sent.length);
});
