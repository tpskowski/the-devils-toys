import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { runSmoke } from "./harness.mjs";

// Exercise Pasión-specific draft and room rules with the host's own fixture.
await runSmoke("Pasión reservations and drafts", async ({ login, setup, bytes, request, base, restartServers }) => {
  const gm = await setup("CastGM", "temporary-cast-password");
  const id = "pasion-de-las-pasiones";
  const exported = await bytes("/api/admin/systems/toybox/export?as=" + id + "&name=Cast", { headers: gm.headers });
  const files = unzipSync(exported.bytes);
  const system = JSON.parse(strFromU8(files["system.json"]));
  system.defaultTheme = "jacaranda";
  system.dice.skillCheck = {
    dice: "2d6",
    success: "equal-or-over",
    defaultDifficulty: 7,
    label: "Scene",
    tiers: {
      miss: "Miss",
      weakHit: "Partial",
      strongHit: "Strong",
      strongHitAt: 10,
      modifierLimits: { min: -2, max: 3 }
    }
  };
  system.characterSheet.sections.push({
    id: "cast",
    label: "Cast",
    fields: ["playbook", "feature", "recapLog"].map((key) => ({ key, label: key, kind: "text" }))
  });
  system.characterCreation.steps = [
    {
      id: "playbook",
      kind: "packet",
      label: "Trade",
      under: "Trades",
      grantFrom: "Kit",
      rollTablesUnder: false,
      into: { field: "playbook" }
    },
    { id: "starting-cards", kind: "grant", label: "Kit", reviewFrom: ["playbook"], entryInto: { field: "knacks" } },
    { id: "feature", kind: "text", label: "Feature", field: "feature" },
    { id: "last-time-on", kind: "text", label: "Recap", field: "recapLog" }
  ];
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
  const pick = { stepId: "playbook", choice: "Cooper", revision: first.creationRevision };
  const { character: chosen } = await send(draft + "/roll", pick);
  await send(draft + "/roll", pick, "POST", 409);
  await send(draft, { discard: true, revision: first.creationRevision }, "DELETE", 409);
  await send(draft, { discard: true }, "DELETE", 409);
  await send(draft + "/finish", { revision: chosen.creationRevision });
  await send(draft, { stepId: "feature", text: "Late", revision: chosen.creationRevision }, "PATCH", 409);
  await send(draft + "/roll", { stepId: "playbook", choice: "Drayman" }, "POST", 409);
  await send(root, { name: "Duplicate", sheet: { playbook: "Cooper" } }, "POST", 409);
  const { room: otherRoom } = await send("/api/rooms", { system: id, name: "Guest" }, "POST", 201);
  const away = "/api/rooms/" + otherRoom.id;
  await send(away, { showOtherRoomCharacters: true }, "PATCH", 204);
  await send(away + "/characters", { name: "Local", sheet: { playbook: "Cooper" } }, "POST", 201);
  await send(away + "/active-character", { characterId: first.id }, "PATCH", 409);
  const second = await create("Second");
  const other = root + "/" + second.id;
  const occupied = (self) => request(root + "?playbooksFor=" + self, { headers: gm.headers });
  assert.deepEqual(await occupied(second.id), { occupied: [["Cooper", "Taken"]] });
  await request(root + "?playbooksFor=bad", { headers: gm.headers }, 404);
  await send(other, { revision: second.creationRevision, sheet: { playbook: "Cooper" } }, "PATCH", 409);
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
  await step({ stepId: "playbook", choice: "Drayman" }, "/roll");
  assert.deepEqual(await occupied(first.id), { occupied: [["Drayman", "In progress"]] });
  await step({ stepId: "starting-cards" }, "/roll");
  await step({ stepId: "starting-cards", entry: ["Lantern"] });
  assert.equal(current.sheet.knacks.length, 1);
  await step({ stepId: "feature", text: "Old feature" });
  await step({ stepId: "last-time-on", text: "Old recap" });
  for (const revision of [undefined, second.creationRevision]) {
    await send(other, { revision, sheet: { ...second.sheet, notes: "Stale tab" } }, "PATCH", 409);
  }
  const manual = { title: "Journal", text: "Keep me" };
  const { character: changed } = await send(
    other,
    {
      revision: current.creationRevision,
      sheet: { ...current.sheet, playbook: "Glazier", notes: "Retained", knacks: [...current.sheet.knacks, manual] }
    },
    "PATCH"
  );
  assert.equal(changed.sheet.feature, "");
  assert.equal(changed.sheet.recapLog, "");
  assert.equal(changed.sheet.notes, "Retained");
  assert.deepEqual(changed.sheet.knacks, [manual]);
  assert.equal(changed.creation.steps.playbook, undefined);
  assert.equal(changed.creation.steps["starting-cards"], undefined);
  current = changed;
  await step({ stepId: "playbook", choice: "Glazier" }, "/roll");
  await step({ stepId: "starting-cards" }, "/roll");
  assert.deepEqual(
    current.creation.steps["starting-cards"].candidates.map((card) => card.text),
    ["Lantern", "Crowbar"]
  );
  await send(other + "/creation", { discard: true, revision: current.creationRevision }, "DELETE", 204);
  assert.deepEqual(await occupied(first.id), { occupied: [] });
  const user = { username: "FirstPlayer", password: "temporary-player-password" };
  const { account } = await send("/api/accounts", user, "POST", 201);
  const members = "/api/rooms/" + room.id + "/members";
  const join = (status) => send(members, { accountId: account.id }, "POST", status);
  await join(201);
  const player = await login(user.username, user.password);
  await request(
    root,
    {
      headers: player.headers,
      method: "POST",
      body: JSON.stringify({ name: "Player sheet", sheet: { playbook: "Drayman" } })
    },
    201
  );
  await send(members + "/" + account.id, {}, "DELETE", 204);
  const { character: replacement } = await send(
    root,
    { name: "Replacement", sheet: { playbook: "Drayman" } },
    "POST",
    201
  );
  await join(409);
  await send("/api/management/players/" + account.id + "/rooms/" + room.id, {}, "PUT", 409);
  await send(root + "/" + replacement.id, { sheet: { playbook: "" } }, "PATCH");
  await join(201);
  assert.deepEqual(await occupied(first.id), { occupied: [["Drayman", "Taken"]] });
  const contenders = await Promise.all([create("Left"), create("Right")]);
  const picks = await Promise.all(
    contenders.map(async (c) => {
      const response = await fetch(base + root + "/" + c.id + "/creation/roll", {
        method: "POST",
        headers: gm.headers,
        body: JSON.stringify({ ...pick, choice: "Glazier", revision: c.creationRevision })
      });
      await response.text();
      return response.status;
    })
  );
  assert.deepEqual(picks.sort(), [200, 409]);

  const prefix = "/api/rooms/" + room.id;
  const check = { difficulty: 7, label: "Scene" };
  await send(prefix + "/rolls", { expression: "1d6", check }, "POST", 400);
  await send(prefix + "/rolls", { expression: "2d6", check: { ...check, difficulty: 8 } }, "POST", 400);
  const result = await send(prefix + "/rolls", { expression: "2D6 + 99", check }, "POST", 201);
  assert.equal(result.roll.expression, "2d6+3");
  const total = result.roll.total;
  const label = total < 7 ? "Miss" : total < 10 ? "Partial" : "Strong";
  assert.equal(result.roll.outcome.label, label);
  assert.equal(result.diceAnimations[0].outcomeLabel, label);
  assert.deepEqual(result.message.dicePair.values, result.roll.rolls);
  assert.equal(result.message.dicePair.check, true);
  assert.equal(result.message.dicePair.appearance.texture, "ciruela-v1");
  const chat = await send(prefix + "/messages", { body: "/roll 2d6-30" }, "POST", 201);
  assert.match(chat.message.body, /^2d6-2 → .* · (Miss|Partial|Strong)$/);
  assert.equal(chat.message.dicePair.check, false);
  const hidden = await send(prefix + "/rolls", { expression: "2d6", invisible: true }, "POST", 201);
  assert.equal(hidden.message.dicePair, undefined);
  assert.ok(hidden.message.body.endsWith(" · " + hidden.roll.outcome.label));
  const separate = await send(prefix + "/rolls", { expression: "2d6", resultMode: "separate" }, "POST", 201);
  assert.equal(separate.message.dicePair, undefined);
  assert.equal(separate.roll.outcome, undefined);
  await restartServers();
  const { messages } = await request(prefix + "/messages", { headers: gm.headers });
  for (const { message } of [result, chat, hidden]) {
    const saved = messages.find((m) => m.id === message.id && m.private === message.private);
    assert.deepEqual(saved.dicePair, message.dicePair);
    assert.equal(saved.body, message.body);
  }
});
