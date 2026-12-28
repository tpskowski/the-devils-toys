import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { runSmoke } from "./harness.mjs";

// Exercise reservations and dependent writes with a synthetic system.
await runSmoke("Trade reservations and stale drafts", async ({ setup, bytes, request }) => {
  const gm = await setup("CastGM", "temporary-cast-password");
  const id = "test-cast";
  const exported = await bytes("/api/admin/systems/toybox/export?as=" + id + "&name=Cast", { headers: gm.headers });
  const files = unzipSync(exported.bytes);
  const system = JSON.parse(strFromU8(files["system.json"]));
  system.characterSheet.sections.push({
    id: "cast",
    label: "Cast",
    fields: ["trade", "specialty", "career"].map((key) => ({ key, label: key, kind: "text" }))
  });
  system.characterCreation.packetGuide = {
    packetStep: "trade",
    exclusive: true,
    resetSteps: ["kit", "specialty", "history"]
  };
  system.characterCreation.steps = [
    {
      id: "trade",
      kind: "packet",
      label: "Trade",
      under: "Trades",
      grantFrom: "Kit",
      rollTablesUnder: false,
      into: { field: "trade" }
    },
    { id: "kit", kind: "grant", label: "Kit", reviewFrom: ["trade"], entryInto: { field: "knacks" } },
    { id: "specialty", kind: "text", label: "Feature", field: "specialty" },
    { id: "history", kind: "text", label: "Recap", field: "career" }
  ];
  const invalid = structuredClone(system);
  invalid.characterCreation.packetGuide.resetSteps.push("trade");
  const bad = new FormData();
  files["system.json"] = strToU8(JSON.stringify(invalid));
  bad.append("bundle", new Blob([zipSync(files)]), id + ".devilsystem.zip");
  await request("/api/admin/systems", { method: "POST", headers: { cookie: gm.cookie }, body: bad }, 400);
  files["system.json"] = strToU8(JSON.stringify(system));
  const form = new FormData();
  form.append("bundle", new Blob([zipSync(files)]), id + ".devilsystem.zip");
  await request("/api/admin/systems", { method: "POST", headers: { cookie: gm.cookie }, body: form }, 201);
  const send = (path, body, method = "POST", status = 200) =>
    request(path, { method, headers: gm.headers, body: JSON.stringify(body) }, status);
  const { room } = await send("/api/rooms", { system: id, name: "Cast" }, "POST", 201);
  const root = "/api/rooms/" + room.id + "/characters";
  const create = async (name) => (await send(root, { name, startCreation: true }, "POST", 201)).character;
  const first = await create("First");
  const path = root + "/" + first.id;
  const draft = path + "/creation";
  const pick = { stepId: "trade", choice: "Cooper", revision: first.creationRevision };
  const { character: chosen } = await send(draft + "/roll", pick);
  await send(draft + "/roll", pick, "POST", 409);
  await send(draft, { discard: true, revision: first.creationRevision }, "DELETE", 409);
  await send(draft, { discard: true }, "DELETE", 409);
  // A portrait response must not hand a stale tab the winning revision.
  const portrait = path + "/portrait";
  const changePortrait = (method, revision, expected) => {
    const headers = { cookie: gm.cookie };
    if (revision) headers["X-Creation-Revision"] = revision;
    const body = new FormData();
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    );
    body.append("file", new File([png], "trade.png", { type: "image/png" }));
    return request(portrait, { method, headers, body: method === "POST" ? body : undefined }, expected);
  };
  for (const revision of [undefined, first.creationRevision]) await changePortrait("POST", revision, 409);
  const { character: photo } = await changePortrait("POST", chosen.creationRevision, 201);
  assert.ok(photo.portraitUrl);
  assert.notEqual(photo.creationRevision, chosen.creationRevision);
  await changePortrait("POST", chosen.creationRevision, 409);
  for (const revision of [undefined, first.creationRevision, chosen.creationRevision])
    await changePortrait("DELETE", revision, 409);
  const roster = await request(root, { headers: gm.headers });
  assert.equal(roster.characters.find((c) => c.id === first.id).portraitUrl, photo.portraitUrl);
  const { character: removed } = await changePortrait("DELETE", photo.creationRevision, 200);
  assert.equal(removed.portraitUrl, null);
  await send(draft + "/finish", { revision: removed.creationRevision });
  await changePortrait("POST", removed.creationRevision, 409);
  await send(draft, { stepId: "specialty", text: "Late", revision: chosen.creationRevision }, "PATCH", 409);
  await send(draft + "/roll", { stepId: "trade", choice: "Drayman" }, "POST", 409);
  await send(root, { name: "Duplicate", sheet: { trade: "Cooper" } }, "POST", 409);
  const { room: otherRoom } = await send("/api/rooms", { system: id, name: "Guest" }, "POST", 201);
  const away = "/api/rooms/" + otherRoom.id;
  await send(away, { showOtherRoomCharacters: true }, "PATCH", 204);
  await send(away + "/characters", { name: "Local", sheet: { trade: "Cooper" } }, "POST", 201);
  await send(away + "/active-character", { characterId: first.id }, "PATCH", 409);
  const second = await create("Second");
  const other = root + "/" + second.id;
  const availability = await request(root + "?reservedFor=" + second.id, { headers: gm.headers });
  assert.deepEqual(availability.occupied, [["Cooper", "Taken"]]);
  await send(other, { sheet: { trade: "Cooper" } }, "PATCH", 409);
  await send(other + "/creation/roll", { ...pick, revision: second.creationRevision }, "POST", 409);
  let current = second;
  async function step(body, suffix = "") {
    current = (
      await send(
        other + "/creation" + suffix,
        { ...body, revision: current.creationRevision },
        suffix ? "POST" : "PATCH"
      )
    ).character;
  }
  await step({ stepId: "trade", choice: "Drayman" }, "/roll");
  await step({ stepId: "kit" }, "/roll");
  await step({ stepId: "kit", entry: ["Lantern"] });
  assert.equal(current.sheet.knacks.length, 1);
  await step({ stepId: "specialty", text: "Old specialty" });
  await step({ stepId: "history", text: "Old recap" });
  const manual = { title: "Journal", text: "Keep me" };
  const { character: changed } = await send(
    other,
    { sheet: { ...current.sheet, trade: "Glazier", notes: "Retained", knacks: [...current.sheet.knacks, manual] } },
    "PATCH"
  );
  assert.equal(changed.sheet.specialty, "");
  assert.equal(changed.sheet.career, "");
  assert.equal(changed.sheet.notes, "Retained");
  assert.deepEqual(changed.sheet.knacks, [manual]);
  assert.equal(changed.creation.steps.trade, undefined);
  assert.equal(changed.creation.steps["kit"], undefined);
  current = changed;
  await step({ stepId: "trade", choice: "Glazier" }, "/roll");
  await step({ stepId: "kit" }, "/roll");
  assert.deepEqual(
    current.creation.steps["kit"].candidates.map((card) => card.text),
    ["Lantern", "Crowbar"]
  );
  await send(other + "/creation", { discard: true, revision: current.creationRevision }, "DELETE", 204);
});

// These features can be used by a plain sheet without any creation chapter.
await runSmoke("Independent system capabilities", async ({ setup, bytes, request }) => {
  const gm = await setup("PlainGM", "temporary-plain-password");
  const id = "plain-sheet";
  const exported = await bytes("/api/admin/systems/toybox/export?as=" + id + "&name=Plain", { headers: gm.headers });
  const files = unzipSync(exported.bytes);
  const system = JSON.parse(strFromU8(files["system.json"]));
  delete system.characterCreation;
  system.characterSheet.sections.push({
    id: "jobs",
    label: "Jobs",
    fields: [
      {
        kind: "text",
        key: "job",
        label: "Job",
        defaultValue: "Pilot",
        options: ["Pilot", "Echo"].map((value) => ({ value, label: value }))
      }
    ]
  });
  system.classReservation = { field: "job", label: "Job" };
  system.portraits = {
    field: "job",
    title: "Faces",
    gallery: [1],
    portraitPrefix: "plain-",
    profiles: [
      { name: "Pilot", portrait: 2 },
      { name: "Echo", mirror: true }
    ]
  };
  system.nameGenerator = { templates: ["{alias}"], pools: [{ id: "alias", values: ["Iris"] }] };
  system.dice.skillCheck = {
    dice: "1d100",
    label: "Percentile",
    defaultDifficulty: 50,
    success: "equal-or-over",
    modifierLimits: { min: -2, max: 2 },
    results: [
      { id: "low", source: "total", max: 49, label: "Miss" },
      { id: "high", source: "total", min: 50, label: "Hit" }
    ]
  };
  system.dice.sheetRolls = [
    { id: "percent", label: "Percent", expression: "1d100+100" },
    { id: "test", label: "Trial", expression: "1d20+5" }
  ];
  system.dice.results = [
    { id: "test", label: "Test result", source: "natural", sides: 20, min: 1, modes: ["free", "sheet"], style: "crit" }
  ];
  files["system.json"] = strToU8(JSON.stringify(system));
  const form = new FormData();
  form.append("bundle", new Blob([zipSync(files)]), id + ".devilsystem.zip");
  await request("/api/admin/systems", { method: "POST", headers: { cookie: gm.cookie }, body: form }, 201);
  const send = (path, body, status = 201, method = "POST") =>
    request(path, { method, headers: gm.headers, body: JSON.stringify(body) }, status);
  const { room } = await send("/api/rooms", { system: id, name: "Hangar" });
  const root = "/api/rooms/" + room.id;
  const path = root + "/characters";
  const { character } = await send(path, { name: "Iris", sheet: { job: "Pilot" } });
  assert.equal(character.portraitPreset, 2);
  const { character: blank } = await send(path, { name: "Blank" });
  assert.equal(blank.sheet.job, "");
  const management = "/api/management/characters";
  const managed = await send(management, { roomId: room.id, system: id, name: "New pilot" });
  const rosterAfter = await request(path, { headers: gm.headers });
  assert.equal(rosterAfter.characters.find((c) => c.id === managed.character.id).sheet.job, "");
  const { room: secondRoom } = await send("/api/rooms", { system: id, name: "Second" });
  const { character: visitor } = await send("/api/rooms/" + secondRoom.id + "/characters", {
    name: "Visitor",
    unassigned: true,
    sheet: { job: "Pilot" }
  });
  await send(management + "/" + visitor.id, { roomId: room.id }, 409, "PATCH");
  const percentile = { expression: "1d100", check: { label: "Percentile", difficulty: 50 } };
  const { roll } = await send(root + "/rolls", percentile);
  assert.equal(roll.outcome.passed, roll.total >= 50);
  await send(root + "/rolls", { ...percentile, check: { ...percentile.check, difficulty: 49 } }, 400);
  const capped = await send(root + "/rolls", { sheetRoll: { id: "percent", characterId: character.id } });
  assert.match(capped.message.body, /1d100\+2 →/);
  assert.equal(capped.roll.modifier, 2);
  const duplicate = await send(path, { name: "Copy", sheet: { job: "Pilot" } }, 409);
  assert.match(duplicate.error, /Job/);
  const { character: echo } = await send(path, { name: "Double", sheet: { job: "Echo" } });
  assert.equal(echo.portraitPreset, "mirror");
  await send(path + "/" + echo.id, { sheet: { job: "Pilot" } }, 409, "PATCH");
  const roster = await request(path, { headers: gm.headers });
  assert.equal(roster.creationDefinition, null);
  assert.deepEqual(roster.nameGenerator, system.nameGenerator);
  assert.deepEqual(roster.portraits, system.portraits);
  const { message: chat } = await send(root + "/messages", { body: "/roll d20+5" });
  const { message: tray } = await send(root + "/rolls", { expression: "1d20+5" });
  const sheetRoll = { id: "test", characterId: character.id };
  const { message: sheet } = await send(root + "/rolls", { sheetRoll });
  await send(root + "/rolls", { sheetRoll, expression: "1d20+100" }, 400);
  assert.match(sheet.body, /Iris.*Trial/);
  for (const message of [chat, tray, sheet]) {
    assert.match(message.body, /Test result/);
    assert.equal(message.rollClass, "crit");
  }
  const history = await request(root + "/messages", { headers: gm.headers });
  for (const message of [chat, tray])
    assert.equal(history.messages.find((item) => item.id === message.id).rollClass, "crit");
});
