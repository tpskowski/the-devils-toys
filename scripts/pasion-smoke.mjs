import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { runSmoke } from "./harness.mjs";

// Exercise Pasión-specific draft and room rules with the host's own fixture.
await runSmoke("Playbook reservations and stale drafts", async ({ setup, bytes, request }) => {
  const gm = await setup("CastGM", "temporary-cast-password");
  const id = "pasion-de-las-pasiones";
  const exported = await bytes("/api/admin/systems/toybox/export?as=" + id + "&name=Cast", { headers: gm.headers });
  const files = unzipSync(exported.bytes);
  const system = JSON.parse(strFromU8(files["system.json"]));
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
  await send(other, { sheet: { playbook: "Cooper" } }, "PATCH", 409);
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
  await step({ stepId: "starting-cards" }, "/roll");
  await step({ stepId: "starting-cards", entry: ["Lantern"] });
  assert.equal(current.sheet.knacks.length, 1);
  await step({ stepId: "feature", text: "Old feature" });
  await step({ stepId: "last-time-on", text: "Old recap" });
  const manual = { title: "Journal", text: "Keep me" };
  const { character: changed } = await send(
    other,
    { sheet: { ...current.sheet, playbook: "Glazier", notes: "Retained", knacks: [...current.sheet.knacks, manual] } },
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
});
