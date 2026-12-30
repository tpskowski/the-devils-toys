import assert from "node:assert/strict";
import { runSmoke } from "./harness.mjs";

await runSmoke("Management planning smoke test", async ({ request, setup, login }) => {
  const admin = await setup("ManagementAdmin", "management-admin-password");
  const adminHeaders = admin.headers;

  const adminRoom = await request(
    "/api/rooms",
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Admin Monolith", system: "toybox" })
    },
    201
  );
  const gmAccount = await request(
    "/api/accounts",
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ username: "PlanningGM", password: "planning-gm-password", role: "gm" })
    },
    201
  );
  assert.equal(gmAccount.account.role, "gm");

  const gmSession = await login("PlanningGM", "planning-gm-password");
  const gmHeaders = gmSession.headers;
  const gmRoom = await request(
    "/api/rooms",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ name: "GM Cairn", system: "toybox" })
    },
    201
  );

  const gmLedger = await request("/api/management", { headers: gmHeaders });
  assert.equal(gmLedger.build, undefined);
  assert.deepEqual(
    gmLedger.rooms.map((room) => room.id),
    [gmRoom.room.id],
    "A GM must only see rooms they manage."
  );
  await request(
    "/api/management/players",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ username: "ForbiddenGM", password: "forbidden-gm-password", role: "gm" })
    },
    403
  );

  const player = await request(
    "/api/management/players",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ username: "PreparedPlayer", password: "prepared-player-password" })
    },
    201
  );
  assert.deepEqual(player.player.rooms, []);
  const playerSession = await login("PreparedPlayer", "prepared-player-password");
  const playerCookie = playerSession.cookie;
  await request("/api/management", { headers: { cookie: playerCookie } }, 403);
  await request(
    "/api/rooms",
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: playerCookie },
      body: JSON.stringify({ name: "Forbidden Player Room", system: "toybox" })
    },
    403
  );

  await request(
    `/api/management/players/${player.player.id}/rooms/${adminRoom.room.id}`,
    { method: "PUT", headers: gmHeaders },
    403
  );
  await request(
    `/api/management/players/${player.player.id}/rooms/${gmRoom.room.id}`,
    { method: "PUT", headers: gmHeaders },
    204
  );
  const assignedLedger = await request("/api/management", { headers: gmHeaders });
  assert.equal(assignedLedger.players.find((item) => item.id === player.player.id).rooms[0].id, gmRoom.room.id);

  await request(
    "/api/management/characters",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ name: "Missing room", system: "toybox" })
    },
    400
  );
  const character = await request(
    "/api/management/characters",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ name: "Unplaced Warden", system: "toybox", ownerAccountId: null, roomId: gmRoom.room.id })
    },
    201
  );
  assert.equal(character.character.ownerAccountId, null);
  assert.equal(character.character.roomId, gmRoom.room.id);

  const placed = await request(`/api/management/characters/${character.character.id}`, {
    method: "PATCH",
    headers: gmHeaders,
    body: JSON.stringify({ ownerAccountId: player.player.id, roomId: gmRoom.room.id })
  });
  assert.equal(placed.character.ownerAccountId, player.player.id);
  assert.equal(placed.character.roomId, gmRoom.room.id);

  await request(
    `/api/management/characters/${character.character.id}`,
    {
      method: "PATCH",
      headers: gmHeaders,
      body: JSON.stringify({ roomId: adminRoom.room.id })
    },
    403
  );

  const playerCharacters = await request(`/api/rooms/${gmRoom.room.id}/characters`, {
    headers: { cookie: playerCookie }
  });
  assert.deepEqual(
    playerCharacters.characters.map((item) => item.name),
    ["Unplaced Warden"],
    "A placed character must be visible to its owner."
  );

  await request(
    `/api/management/players/${player.player.id}/password`,
    {
      method: "PATCH",
      headers: gmHeaders,
      body: JSON.stringify({ password: "prepared-player-reset" })
    },
    204
  );
  await request("/api/me", { headers: { cookie: playerCookie } }, 401);
  await login("PreparedPlayer", "prepared-player-reset");

  const privateLedger = await request("/api/management", { headers: adminHeaders });
  assert.equal(privateLedger.characters.length, 0);
  const adminLedger = await request("/api/management?includePrivate=true", { headers: adminHeaders });
  assert.ok(adminLedger.rooms.some((room) => room.id === gmRoom.room.id));
  assert.ok(adminLedger.characters.some((item) => item.id === character.character.id));
  const gmRoomRecord = adminLedger.rooms.find((room) => room.id === gmRoom.room.id);
  assert.equal(gmRoomRecord.gm.username, "PlanningGM", "A room's record must name whoever runs it.");
  assert.deepEqual(
    gmRoomRecord.players.map((item) => item.username),
    ["PreparedPlayer"],
    "A room's record must name whoever plays in it."
  );
  assert.ok(
    !adminLedger.gmCandidates.some((candidate) => candidate.username === "PreparedPlayer"),
    "A player account must never be offered the GM chair."
  );

  // Sharing a player never grants management access to their sheets at another table.
  await request(
    `/api/management/players/${player.player.id}/rooms/${adminRoom.room.id}`,
    { method: "PUT", headers: adminHeaders },
    204
  );
  const other = await request(
    "/api/management/characters",
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        name: "Private",
        system: "toybox",
        ownerAccountId: player.player.id,
        roomId: adminRoom.room.id
      })
    },
    201
  );
  const scoped = await request("/api/management?includePrivate=true", { headers: gmHeaders });
  assert.ok(!scoped.characters.some((item) => item.id === other.character.id));
  await request(`/api/management/characters/${other.character.id}`, { method: "DELETE", headers: gmHeaders }, 404);

  // The Rooms section: made, handed over, and deleted.
  const gmMadeRoom = await request(
    "/api/management/rooms",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ name: "The Kept Room", system: "toybox" })
    },
    201
  );
  assert.equal(gmMadeRoom.room.gm.username, "PlanningGM", "A GM making a room is its GM.");
  await request(
    "/api/management/rooms",
    {
      method: "POST",
      headers: gmHeaders,
      body: JSON.stringify({ name: "Somebody Else's Room", system: "toybox", gmAccountId: admin.account.id })
    },
    403
  );
  await request(
    "/api/management/rooms",
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "A Player's Room", system: "toybox", gmAccountId: player.player.id })
    },
    409
  );
  const adminMadeRoom = await request(
    "/api/management/rooms",
    {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "The Handed Room", system: "toybox", gmAccountId: gmAccount.account.id })
    },
    201
  );
  assert.equal(adminMadeRoom.room.gm.username, "PlanningGM", "An admin may make a room for another GM to run.");
  const runsIt = await request("/api/rooms", { headers: gmHeaders });
  assert.equal(runsIt.rooms.find((room) => room.id === adminMadeRoom.room.id).role, "gm");

  // A GM reaches neither half of handing a room over, including their own.
  await request(
    `/api/management/rooms/${gmMadeRoom.room.id}`,
    { method: "PATCH", headers: gmHeaders, body: JSON.stringify({ gmAccountId: admin.account.id }) },
    403
  );
  await request(`/api/management/rooms/${gmMadeRoom.room.id}`, { method: "DELETE", headers: gmHeaders }, 403);

  const handed = await request(`/api/management/rooms/${adminMadeRoom.room.id}`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ gmAccountId: admin.account.id })
  });
  assert.equal(handed.room.gm.username, "ManagementAdmin");
  assert.deepEqual(
    handed.room.players.map((item) => item.username),
    ["PlanningGM"],
    "The outgoing GM stays at the table as a player."
  );
  const nowAPlayer = await request("/api/rooms", { headers: gmHeaders });
  assert.equal(nowAPlayer.rooms.find((room) => room.id === adminMadeRoom.room.id).role, "player");

  await request(`/api/management/rooms/${adminMadeRoom.room.id}`, { method: "DELETE", headers: adminHeaders }, 204);
  const afterDeletion = await request("/api/management", { headers: adminHeaders });
  assert.ok(!afterDeletion.rooms.some((room) => room.id === adminMadeRoom.room.id), "A deleted room is gone.");

  await request(`/api/management/characters/${character.character.id}`, { method: "DELETE", headers: gmHeaders }, 204);
  const finalLedger = await request("/api/management", { headers: gmHeaders });
  assert.equal(finalLedger.characters.length, 0);

  await request(
    `/api/management/players/${gmAccount.account.id}/role`,
    { method: "PATCH", headers: adminHeaders, body: JSON.stringify({ role: "player" }) },
    409
  );
  await request(
    `/api/management/players/${gmAccount.account.id}/role`,
    {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ role: "player", confirmRoomTransfer: true })
    },
    204
  );
  const downgradedAccount = await request("/api/me", { headers: gmHeaders });
  assert.equal(downgradedAccount.account.role, "player");
  const downgradedRooms = await request("/api/rooms", { headers: gmHeaders });
  assert.equal(downgradedRooms.rooms.find((room) => room.id === gmRoom.room.id).role, "player");
  const transferredRoom = await request(`/api/rooms/${gmRoom.room.id}`, { headers: adminHeaders });
  assert.equal(transferredRoom.room.role, "gm");
  await request("/api/management", { headers: gmHeaders }, 403);
});
