import assert from "node:assert/strict";
import { runSmoke } from "./harness.mjs";

await runSmoke("Room Config smoke test", async ({ request, json, bytes, setup, login, redeem, connect, waitFor }) => {
  const admin = await setup("ConfigAdmin", "config-admin-password");

  const makeAccount = (username, password, role) =>
    request(
      "/api/accounts",
      { method: "POST", headers: admin.headers, body: JSON.stringify({ username, password, role }) },
      201
    );
  await makeAccount("ConfigGM", "config-gm-password", "gm");
  await makeAccount("RivalGM", "rival-gm-password", "gm");

  const gm = await login("ConfigGM", "config-gm-password");
  const rival = await login("RivalGM", "rival-gm-password");

  const makeRoom = (headers, name, system) =>
    request("/api/rooms", { method: "POST", headers, body: JSON.stringify({ name, system }) }, 201);
  const gmRoom = (await makeRoom(gm.headers, "GM Table", "toybox")).room;
  const rivalRoom = (await makeRoom(rival.headers, "Rival Table", "plainbox")).room;
  const adminRoom = (await makeRoom(admin.headers, "Admin Table", "toybox")).room;

  // A player who is a member of the GM's room, to prove that belonging to a room
  // is not what grants the right to configure it.
  const invitation = await request(
    `/api/rooms/${gmRoom.id}/invitations`,
    { method: "POST", headers: gm.headers, body: JSON.stringify({ username: "ConfigPlayer" }) },
    201
  );
  const player = await redeem(invitation.invitation.token, "config-player-password");

  // Both assignment routes must seat privileged accounts as ordinary players.
  const privacyRoom = (await makeRoom(gm.headers, "Privacy Table", "toybox")).room;
  const path = `/api/rooms/${privacyRoom.id}`;
  for (const { headers } of [admin, rival]) {
    await json(path, { headers }, 404);
    await json(`${path}/messages`, { headers }, 404);
  }
  await request(
    `${path}/rolls`,
    {
      method: "POST",
      headers: gm.headers,
      body: JSON.stringify({ expression: "1d6", private: true })
    },
    201
  );
  assert.ok((await request(`${path}/messages`, { headers: gm.headers })).messages.some((message) => message.private));
  const options = await request(`${path}/member-options`, { headers: gm.headers });
  for (const { account } of [admin, rival, player])
    assert.ok(options.accounts.some((candidate) => candidate.id === account.id));
  await request(
    `${path}/members`,
    {
      method: "POST",
      headers: gm.headers,
      body: JSON.stringify({ accountId: admin.account.id })
    },
    201
  );
  for (const { account } of [rival, player])
    await request(
      `/api/management/players/${account.id}/rooms/${privacyRoom.id}`,
      { method: "PUT", headers: gm.headers },
      204
    );
  for (const { headers, account } of [admin, rival, player]) {
    assert.equal((await request(path, { headers })).room.role, "player");
    const history = await request(`${path}/messages`, { headers });
    assert.ok(!history.messages.some((message) => message.private));
    await json(`${path}/private-rolls`, { headers }, 403);
    await json(`${path}/npcs`, { headers }, 403);
    assert.ok(!("revealedReferenceIds" in (await request(`${path}/media`, { headers }))));
    await json(`/api/room-config/${privacyRoom.id}`, { headers }, account.role === "player" ? 403 : 404);
    await json(path, { method: "PATCH", headers, body: JSON.stringify({ name: "Changed" }) }, 403);
  }
  for (const { account } of [admin, rival]) {
    await json(`/api/management/players/${account.id}/password-reset`, { method: "POST", headers: gm.headers }, 404);
    await json(
      `/api/accounts/${account.id}/password`,
      {
        method: "PATCH",
        headers: gm.headers,
        body: JSON.stringify({ password: "cannot-reset-this" })
      },
      403
    );
  }
  await json(path, { method: "DELETE", headers: admin.headers }, 403);
  const changeAccess = (headers, body, status, room = privacyRoom) =>
    json(`/api/rooms/${room.id}/admin-access`, { method: "PUT", headers, body: JSON.stringify(body) }, status);
  const confirm = { enabled: true, confirmed: true };
  for (const { headers } of [player, rival]) await changeAccess(headers, confirm, 403);
  await changeAccess(admin.headers, confirm, 403, rivalRoom);
  await changeAccess(admin.headers, confirm, 403, adminRoom);
  await changeAccess(admin.headers, { enabled: true }, 400);
  const other = await login("ConfigAdmin", "config-admin-password");
  const elevated = await connect(admin.cookie, privacyRoom.id);
  const ordinary = await connect(other.cookie, privacyRoom.id);
  await waitFor(elevated.events, (e) => e.type === "presence" && e.role === "player");
  await waitFor(ordinary.events, "presence");
  await changeAccess(admin.headers, confirm, 204);
  await waitFor(elevated.events, (e) => e.type === "presence" && e.role === "gm");
  const summary = (await request("/api/rooms", { headers: admin.headers })).rooms.find((r) => r.id === privacyRoom.id);
  assert.equal(summary.assumedAdmin, true);
  assert.equal(summary.role, "gm");
  assert.equal((await request(path, { headers: admin.headers })).room.role, "gm");
  assert.equal((await request(path, { headers: other.headers })).room.role, "player");
  await json(`${path}/private-rolls`, { headers: other.headers }, 403);
  await request(`${path}/private-rolls`, { headers: admin.headers });
  await request(`/api/room-config/${privacyRoom.id}`, { headers: admin.headers });
  const management = await request("/api/management", { headers: admin.headers });
  assert.equal(management.rooms.find((r) => r.id === privacyRoom.id).gm.id, gm.account.id);
  assert.ok(management.characterRoomIds.includes(privacyRoom.id));
  await request(
    `${path}/rolls`,
    {
      method: "POST",
      headers: player.headers,
      body: JSON.stringify({ expression: "1d6", private: true })
    },
    201
  );
  await waitFor(elevated.events, (e) => e.type === "message" && e.message.private);
  elevated.events.length = 0;
  await changeAccess(admin.headers, { enabled: false }, 204);
  await waitFor(elevated.events, (e) => e.type === "presence" && e.role === "player");
  assert.ok(!ordinary.events.some((e) => e.message?.private || e.role === "gm"));
  await json(`${path}/private-rolls`, { headers: admin.headers }, 403);
  await json(`/api/room-config/${privacyRoom.id}`, { headers: admin.headers }, 404);
  await changeAccess(admin.headers, confirm, 204);
  await request(`${path}/members/${admin.account.id}`, { method: "DELETE", headers: gm.headers }, 204);
  await request(
    `${path}/members`,
    {
      method: "POST",
      headers: gm.headers,
      body: JSON.stringify({ accountId: admin.account.id })
    },
    201
  );
  assert.equal((await request(path, { headers: admin.headers })).room.role, "player");
  await request(`${path}/members/${admin.account.id}`, { method: "DELETE", headers: gm.headers }, 204);
  await request(path, { method: "DELETE", headers: admin.headers }, 204);

  // --- Who may open the panel at all ---

  await json("/api/room-config/rooms", { headers: player.headers }, 403);
  await json(`/api/room-config/${gmRoom.id}`, { headers: player.headers }, 403);
  await json("/api/room-config/rooms", {}, 401);

  const gmRooms = await request("/api/room-config/rooms", { headers: gm.headers });
  assert.deepEqual(
    gmRooms.rooms.map((room) => room.name),
    ["GM Table"],
    "A GM should see only the rooms they are GM of."
  );
  assert.equal(gmRooms.rooms[0].access, "gm");

  const adminRooms = await request("/api/room-config/rooms", { headers: admin.headers });
  assert.deepEqual(
    adminRooms.rooms.map((room) => room.name).sort(),
    ["Admin Table", "GM Table", "Rival Table"],
    "An admin should see every room on the server."
  );
  assert.ok(
    adminRooms.rooms.every((room) => room.access === "admin"),
    "An admin reaches rooms as an admin, not as a GM."
  );

  await json(`/api/room-config/${rivalRoom.id}`, { headers: gm.headers }, 404);
  await json(`/api/room-config/${gmRoom.id}`, { headers: gm.headers }, 200);
  await json(`/api/room-config/${gmRoom.id}`, { headers: admin.headers }, 200);
  await json(`/api/room-config/${gmRoom.id + 9000}`, { headers: admin.headers }, 404);

  // --- What a room's sections are ---

  const full = await request(`/api/room-config/${gmRoom.id}`, { headers: gm.headers });
  const sectionIds = full.sections.map((section) => section.id);
  assert.ok(sectionIds.includes("hirelings"), "Toybox declares hirelings, so the section is offered.");
  assert.ok(sectionIds.includes("assets"), "Toybox declares a group asset sheet, so group assets are offered.");
  assert.equal(
    full.sections.find((section) => section.id === "calendar").enabled,
    false,
    "A new room has no calendar, so the section is listed switched off."
  );

  const minimal = await request(`/api/room-config/${rivalRoom.id}`, { headers: admin.headers });
  assert.ok(
    !minimal.sections.some((section) => section.id === "assets"),
    "Plainbox has no group assets, so the section is left out rather than shown empty."
  );

  // Turning a section on is setup, and belongs to the panel.
  await json(
    `/api/rooms/${gmRoom.id}`,
    {
      method: "PATCH",
      headers: gm.headers,
      body: JSON.stringify({ calendarEnabled: true, mapNotationEnabled: true })
    },
    204
  );
  const withCalendar = await request(`/api/room-config/${gmRoom.id}`, { headers: gm.headers });
  assert.equal(withCalendar.sections.find((section) => section.id === "calendar").enabled, true);

  // --- Watching a room without being in it ---

  const table = await connect(gm.cookie, gmRoom.id);
  const panel = await connect(admin.cookie, gmRoom.id, { mode: "watch" });
  await waitFor(table.events, "presence", "the GM's presence");

  await request(
    `/api/rooms/${gmRoom.id}/messages`,
    { method: "POST", headers: gm.headers, body: JSON.stringify({ body: "Only the table hears this." }) },
    201
  );
  // Sent after the message, so its arrival proves the message had its chance.
  await json(
    `/api/rooms/${gmRoom.id}`,
    { method: "PATCH", headers: gm.headers, body: JSON.stringify({ musicEnabled: true }) },
    204
  );
  await waitFor(panel.events, "room-updated", "the panel's change notice");
  assert.ok(
    !panel.events.some((event) => event.type === "message"),
    "A watching panel must not receive the room's chat."
  );
  assert.ok(
    !panel.events.some((event) => event.type === "presence"),
    "A watching panel must not receive the room's presence."
  );

  const presence = await waitFor(table.events, "presence", "the room's members", { latest: true });
  assert.ok(
    !presence.members.some((member) => member.username === "ConfigAdmin"),
    "An admin watching from the panel must never appear in the room."
  );

  // The admin's own room exists so "every room" is more than "every room someone
  // else made"; nothing else needs it.
  assert.ok(adminRooms.rooms.some((room) => room.id === adminRoom.id));

  // --- The Library, including from an admin who is not a member ---

  const addAsset = async (headers, kind, name) => {
    const form = new FormData();
    form.append("file", new Blob([pngBytes()], { type: "image/png" }), name);
    form.append("kind", kind);
    const created = await request(
      `/api/rooms/${gmRoom.id}/media`,
      { method: "POST", headers: onlyCookie(headers), body: form },
      201
    );
    return created.media;
  };
  const oneMap = await addAsset(gm.headers, "map", "keep.png");
  const oneScene = await addAsset(gm.headers, "scene", "hall.png");
  // Uploaded by the admin, in a room they do not belong to.
  const oneReference = await addAsset(admin.headers, "reference", "letter.png");

  const thumbnail = await bytes(oneMap.thumbnailUrl, { headers: admin.headers });
  assert.equal(thumbnail.response.headers.get("content-type"), "image/webp");
  assert.ok(thumbnail.bytes.length > 0, "The cached Library thumbnail should contain image bytes.");
  await bytes(oneMap.thumbnailUrl, { headers: player.headers }, 404);

  const asAdmin = await request(`/api/rooms/${gmRoom.id}/media`, { headers: admin.headers });
  assert.equal(asAdmin.library.length, 3, "An admin who is not a member still sees the whole library.");
  assert.ok("revealedReferenceIds" in asAdmin, "An admin sees the GM's view of the library, not a player's.");
  await json(`/api/rooms/${gmRoom.id}/media`, { headers: player.headers });
  const asPlayer = await request(`/api/rooms/${gmRoom.id}/media`, { headers: player.headers });
  assert.equal(asPlayer.library.length, 0, "A player still sees only what has been revealed.");
  assert.ok(!("revealedReferenceIds" in asPlayer), "A player never gets the GM's view.");

  // Bulk refiling, and the guard that makes it all-or-nothing.
  await json(
    `/api/rooms/${gmRoom.id}/media/bulk`,
    {
      method: "PATCH",
      headers: admin.headers,
      body: JSON.stringify({ ids: [oneScene.id, oneReference.id], category: "reference" })
    },
    204
  );
  const refiled = await request(`/api/rooms/${gmRoom.id}/media`, { headers: gm.headers });
  assert.equal(
    refiled.library.filter((asset) => asset.kind === "reference").length,
    2,
    "Bulk refiling moves every asset it names."
  );

  const rivalAsset = (await request(`/api/rooms/${rivalRoom.id}/media`, { headers: rival.headers })).library[0];
  assert.equal(rivalAsset, undefined);
  await json(
    `/api/rooms/${gmRoom.id}/media/bulk`,
    { method: "PATCH", headers: gm.headers, body: JSON.stringify({ ids: [oneMap.id, 9999], visible: true }) },
    404
  );
  const untouched = await request(`/api/rooms/${gmRoom.id}/media`, { headers: gm.headers });
  assert.equal(
    untouched.library.find((asset) => asset.id === oneMap.id).visible,
    false,
    "A bulk request naming one asset it may not have must change none of them."
  );

  // Making a map active, then refiling it, must not leave the room pointing at it.
  await json(
    `/api/rooms/${gmRoom.id}/map`,
    { method: "PATCH", headers: gm.headers, body: JSON.stringify({ mediaId: oneMap.id }) },
    204
  );
  assert.equal((await request(`/api/rooms/${gmRoom.id}/media`, { headers: gm.headers })).map.id, oneMap.id);
  await request(
    `/api/rooms/${gmRoom.id}/maps/${oneMap.id}/notations`,
    {
      method: "POST",
      headers: gm.headers,
      body: JSON.stringify({ kind: "label", color: "#ffb300", x: 0.2, y: 0.3, text: "Gate", fontSize: 16 })
    },
    201
  );
  const blockedRefile = await json(
    `/api/rooms/${gmRoom.id}/media/bulk`,
    { method: "PATCH", headers: gm.headers, body: JSON.stringify({ ids: [oneMap.id], category: "reference" }) },
    409
  );
  assert.equal(blockedRefile.body.code, "MAP_NOTATIONS_EXIST");
  assert.equal(blockedRefile.body.notationCount, 1);
  assert.equal(
    (await request(`/api/rooms/${gmRoom.id}/media`, { headers: gm.headers })).map.id,
    oneMap.id,
    "Refusing a destructive refile must leave the active map untouched."
  );
  await json(
    `/api/rooms/${gmRoom.id}/media/bulk`,
    {
      method: "PATCH",
      headers: gm.headers,
      body: JSON.stringify({ ids: [oneMap.id], category: "reference", discardMapNotations: true })
    },
    204
  );
  assert.equal(
    (await request(`/api/rooms/${gmRoom.id}/media`, { headers: gm.headers })).map,
    null,
    "An asset that stops being a map cannot stay the room's active one."
  );
  await json(
    `/api/rooms/${gmRoom.id}/media/bulk`,
    { method: "PATCH", headers: gm.headers, body: JSON.stringify({ ids: [oneMap.id], category: "map" }) },
    204
  );
  const restoredMap = await request(`/api/rooms/${gmRoom.id}/maps/${oneMap.id}/notations`, { headers: gm.headers });
  assert.deepEqual(restoredMap.notations, [], "Confirmed refiling permanently removes the map's notation.");

  const removed = await request(
    `/api/rooms/${gmRoom.id}/media/bulk-delete`,
    { method: "POST", headers: admin.headers, body: JSON.stringify({ ids: [oneMap.id, oneScene.id] }) },
    200
  );
  assert.equal(removed.deleted, 2);
  assert.equal((await request(`/api/rooms/${gmRoom.id}/media`, { headers: gm.headers })).library.length, 1);

  await json(`/api/rooms/${gmRoom.id}/media/bulk`, { method: "PATCH", headers: player.headers }, 403);
  await json(`/api/rooms/${rivalRoom.id}/media/bulk`, { method: "PATCH", headers: gm.headers }, 403);

  // --- NPCs, and copying one between rooms ---

  const npc = (
    await request(
      `/api/rooms/${gmRoom.id}/npcs`,
      {
        method: "POST",
        headers: admin.headers,
        body: JSON.stringify({ name: "Harrow", notes: "Waits by the door.", statblock: {} })
      },
      201
    )
  ).npc;

  const monolithTwin = (
    await request(
      "/api/rooms",
      { method: "POST", headers: gm.headers, body: JSON.stringify({ name: "GM Second Table", system: "toybox" }) },
      201
    )
  ).room;

  await request(
    `/api/rooms/${gmRoom.id}/npcs/${npc.id}/copy-to`,
    { method: "POST", headers: gm.headers, body: JSON.stringify({ roomId: monolithTwin.id }) },
    201
  );
  assert.deepEqual(
    (await request(`/api/rooms/${monolithTwin.id}/npcs`, { headers: gm.headers })).custom.map((entry) => entry.name),
    ["Harrow"],
    "Copying an NPC puts it in the other room."
  );

  // The double gate: the source is reachable, the target is not.
  await json(
    `/api/rooms/${gmRoom.id}/npcs/${npc.id}/copy-to`,
    { method: "POST", headers: gm.headers, body: JSON.stringify({ roomId: rivalRoom.id }) },
    404
  );
  // Reachable on both sides, but the systems disagree.
  await json(
    `/api/rooms/${gmRoom.id}/npcs/${npc.id}/copy-to`,
    { method: "POST", headers: admin.headers, body: JSON.stringify({ roomId: rivalRoom.id }) },
    409
  );
  await json(
    `/api/rooms/${gmRoom.id}/npcs/${npc.id}/copy-to`,
    { method: "POST", headers: player.headers, body: JSON.stringify({ roomId: monolithTwin.id }) },
    403
  );

  // --- The calendar: setup, from either footing, with its clash intact ---

  const configured = await request(`/api/room-config/${gmRoom.id}`, { headers: admin.headers });
  assert.ok(configured.calendar, "The panel is sent the calendar so an admin non-member can edit it.");

  const edited = {
    ...configured.calendar,
    daysPerWeek: 5,
    dayNames: ["Firstday", "Waterday", "Ashday", "Longday", "Restday"],
    monthNames: ["Thaw", "Bloom", "Char", "Fall"],
    month: 0,
    events: [{ id: "harvest", name: "Harvest", cadence: "holiday", day: 3, month: 2 }]
  };
  // An admin who is not a member can save it, which is the whole point of the
  // section being reachable to them at all.
  const saved = await request(
    `/api/rooms/${gmRoom.id}/calendar`,
    { method: "PUT", headers: admin.headers, body: JSON.stringify(edited) },
    200
  );
  assert.equal(saved.calendar.daysPerWeek, 5);
  assert.equal(saved.calendar.revision, configured.calendar.revision + 1);
  assert.deepEqual(
    saved.calendar.monthNames,
    ["Thaw", "Bloom", "Char", "Fall"],
    "Reordering and renaming months is saved as given."
  );

  // The same edit sent twice is the stale save the panel has to survive.
  await json(
    `/api/rooms/${gmRoom.id}/calendar`,
    { method: "PUT", headers: admin.headers, body: JSON.stringify(edited) },
    409
  );
  // What the panel does next: refetch, carry the newer revision, save again.
  const reapplied = await request(
    `/api/rooms/${gmRoom.id}/calendar`,
    {
      method: "PUT",
      headers: gm.headers,
      body: JSON.stringify({ ...edited, daysPerWeek: 6, revision: saved.calendar.revision })
    },
    200
  );
  assert.equal(reapplied.calendar.daysPerWeek, 6, "Reapplying over the newer revision succeeds.");

  await json(
    `/api/rooms/${gmRoom.id}/calendar`,
    { method: "PUT", headers: player.headers, body: JSON.stringify(edited) },
    403
  );
  // Advancing time writes into the room's chat, so it stays with the room's own
  // people rather than following configuration access.
  await json(`/api/rooms/${gmRoom.id}/calendar/advance`, { method: "POST", headers: admin.headers }, 403);
  await json(`/api/rooms/${gmRoom.id}/calendar/advance`, { method: "POST", headers: gm.headers }, 200);
});

/** The smallest valid PNG, so uploads are exercised without a fixture file. */
function pngBytes() {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );
}

/** Multipart bodies must set their own content type, so the JSON one is dropped. */
function onlyCookie(headers) {
  return { cookie: headers.cookie };
}
