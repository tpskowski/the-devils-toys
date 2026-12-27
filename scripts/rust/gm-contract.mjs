// These are real HTTP requests on each server. The public suite covers room
// automation without requiring a separate CLI repository, keyring or network.
import assert from "node:assert/strict";
import { runSmoke } from "../harness.mjs";

await runSmoke("Room-scoped GM actions", async (h) => {
  const gm = await h.setup("TableGM", "temporary-test-password");
  const { key } = await h.request(
    "/api/account/cli-keys",
    {
      method: "POST",
      headers: { ...gm.headers, "X-TDT-Keys": "1", "X-TDT-Account": String(gm.account.id) },
      body: JSON.stringify({ label: "Table tools", days: 1 })
    },
    201
  );
  const cli = { authorization: "Bearer " + key, "content-type": "application/json" };
  const send = (method, path, body, expected = 200, headers = cli) =>
    h.request(path, { method, headers, body: JSON.stringify(body) }, expected);
  const rooms = "/api/rooms";
  const create = async (name) => rooms + "/" + (await send("POST", rooms, { name, system: "toybox" }, 201)).room.id;
  const home = await create("Home");
  const away = await create("Visitor");
  const { invitation } = await send("POST", home + "/invitations", { username: "Regular" }, 201);
  const player = await h.redeem(invitation.token, "player-test-password");
  const accountId = player.account.id;
  await send("POST", away + "/members", { accountId }, 201);
  const details = { weapon: true, damage: "d4" };
  const { character } = await send(
    "POST",
    home + "/characters",
    {
      name: "Travelling scout",
      unassigned: true,
      sheet: {
        hpCurrent: 5,
        hpMax: 5,
        inventory: ["Cudgel", "Dagger", "Sling"],
        inventoryWeapons: [true, details, true]
      }
    },
    201
  );
  const hero = "/characters/" + character.id;
  const assignment = { ownerAccountId: accountId };
  await send("PATCH", home + hero + "/assignment", { ...assignment, roomId: Number(away.split("/").at(-1)) }, 400);
  await send("PATCH", home + hero + "/assignment", assignment, 403, player.headers);
  assert.equal((await send("PATCH", home + hero + "/assignment", assignment)).character.ownerAccountId, accountId);
  await send("PATCH", away + hero + "/assignment", assignment, 404);
  const patch = (fields, status, auth) => send("PATCH", home + hero + "/fields", fields, status, auth);
  await patch({ hpCurrent: 7 }, 404, player.headers);
  for (const invalid of [{}, { typo: 3 }, [], { hpCurrent: "x".repeat(250001) }]) await patch(invalid, 400);
  const { character: edited } = await patch({ inventory: ["Lantern", "Dagger"], hpCurrent: 4 });
  assert.deepEqual(edited.sheet.inventoryWeapons, [null, details]);
  assert.equal(edited.sheet.hpCurrent, 4);
  assert.equal(edited.sheet.hpMax, 5);
  assert.equal((await patch({ inventory: [] })).character.sheet.inventoryWeapons, undefined);
  await send("POST", home + hero + "/unassign", {}, 200);

  const item = async (name) =>
    (await send("POST", home + "/items", { listKey: "inventory", name, cost: "77" }, 201)).item.id;
  const lantern = await item("Lantern");
  await send("POST", home + "/items/" + encodeURIComponent("toybox/lantern") + "/customise", {}, 409);
  const spare = await item("Spare");
  const roomId = Number(away.split("/").at(-1));
  const copy = (itemIds, replace, status) =>
    send("POST", home + "/items/copy-to", { roomId, itemIds, replace }, status);
  await copy([lantern], false, 201);
  await copy([spare, lantern], false, 409);
  await copy([spare, spare], true, 409);
  await copy([spare], "false", 400);
  assert.equal((await send("GET", away + "/items")).counts.added, 1);
  assert.equal((await copy([lantern, spare], true, 201)).copied, 2);
  assert.equal((await send("GET", away + "/items")).counts.added, 2);

  const group = (state, revision, expected = 200, auth) =>
    send("PATCH", home + "/group", { state, revision }, expected, auth);
  const first = await group({ treasury: 77, creed: "Old" });
  const second = await group({ creed: "New" }, first.revision);
  assert.equal(second.state.treasury, 77);
  await group({ treasury: 0 }, first.revision, 409);
  const finalGroup = await group({ creed: "Form" }, second.revision, 200, gm.headers);
  assert.equal(finalGroup.state.treasury, undefined);

  await send("PATCH", home, { calendarEnabled: true }, 204);
  const calendar = async () => (await send("GET", home)).room.calendar;
  const before = await calendar();
  const advance = (step, status) => send("POST", home + "/calendar/advance", step, status);
  for (const invalid of [
    { count: 0 },
    { count: 1.5 },
    { count: 1_000_001 },
    { count: "3" },
    { unit: "month" },
    { more: true }
  ])
    await advance(invalid, 400);
  assert.deepEqual(await calendar(), before);
  const { calendar: advanced } = await advance({ count: 3, unit: "day" });
  assert.equal(advanced.day, 4);
  assert.equal(advanced.revision, before.revision + 1);
  const { calendar: skip } = await advance({ count: 1_000_000, unit: "day" });
  assert.equal(skip.revision, advanced.revision + 1);
  await send("POST", home + "/calendar/set-time", { year: 99999, month: 0, day: 1, segment: 0 });
  const high = await calendar();
  await advance({ count: 1_000_000, unit: "day" }, 400);
  assert.deepEqual(await calendar(), high);
});
