import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { bundleSystemRepo, runSmoke, FIXTURE_SYSTEM } from "./harness.mjs";

function expectedPass(roll, target) {
  return roll === 1 || (roll !== 20 && roll <= target);
}

await runSmoke("System-defined dice smoke test", async (harness) => {
  const { json, setup, redeem, connect, sleep, dataDir, login, waitFor } = harness;
  const gm = await setup("DiceGM", "dice-test-password");
  const { headers } = gm;

  const firstRoom = await json(
    "/api/rooms",
    { method: "POST", headers, body: JSON.stringify({ name: "First Dice Table", system: "toybox" }) },
    201
  );
  const secondRoom = await json(
    "/api/rooms",
    { method: "POST", headers, body: JSON.stringify({ name: "Second Dice Table", system: "toybox" }) },
    201
  );

  const invitation = await json(
    `/api/rooms/${firstRoom.body.room.id}/invitations`,
    { method: "POST", headers, body: JSON.stringify({ username: "DicePlayer" }) },
    201
  );
  const player = await redeem(invitation.body.invitation.token, "dice-player-password");
  const playerHeaders = player.headers;

  const privateRoll = await json(
    `/api/rooms/${firstRoom.body.room.id}/rolls`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ expression: "d66", private: true })
    },
    201
  );
  assert.equal(privateRoll.body.message.private, true);
  assert.equal(privateRoll.body.message.rollVisibility, "private");
  assert.equal(privateRoll.body.message.kind, "roll");
  assert.ok(privateRoll.body.message.body.startsWith("1d66 "));

  const gmHistory = await json(`/api/rooms/${firstRoom.body.room.id}/messages`, { headers });
  assert.ok(gmHistory.body.messages.some((message) => message.private && message.id === privateRoll.body.message.id));
  const playerHistory = await json(`/api/rooms/${firstRoom.body.room.id}/messages`, { headers: playerHeaders });
  assert.equal(
    playerHistory.body.messages.some((message) => message.private),
    false
  );
  assert.equal(
    playerHistory.body.messages.some((message) => message.body === privateRoll.body.message.body),
    false
  );

  // A private roll tells the table a roll happened, without the result.
  const { events: playerEvents } = await connect(player.cookie, firstRoom.body.room.id);
  async function hiddenRoll(flags) {
    playerEvents.length = 0;
    const result = await json(
      `/api/rooms/${firstRoom.body.room.id}/rolls`,
      { method: "POST", headers, body: JSON.stringify({ expression: "1d20", ...flags }) },
      201
    );
    await sleep(250);
    return { ...result.body, broadcasts: playerEvents.filter((event) => event.type === "message") };
  }

  const announced = await hiddenRoll({ private: true });
  assert.equal(announced.private, true);
  assert.equal(announced.message.rollVisibility, "private");
  assert.equal(announced.broadcasts.length, 1);
  assert.equal(announced.broadcasts[0].message.body, "Rolled privately");
  assert.ok(!announced.broadcasts[0].message.detail, "The notice carries no detail.");
  assert.equal(
    ["expression", "result", "roll", "rolls", "keptRolls", "droppedRolls", "total", "outcome"].some((field) =>
      Object.hasOwn(announced.broadcasts[0].message, field)
    ),
    false,
    "The notice must not carry result fields."
  );

  // An invisible roll leaves the table nothing at all.
  const unseen = await hiddenRoll({ invisible: true });
  assert.equal(unseen.private, true);
  assert.equal(unseen.message.rollVisibility, "invisible");
  assert.ok(unseen.message.body.startsWith("1d20 "));
  assert.equal(unseen.broadcasts.length, 0, "An invisible roll tells players nothing.");

  // Two private rolls have been made and both announced themselves; the
  // invisible one added nothing.
  const afterHidden = await json(`/api/rooms/${firstRoom.body.room.id}/messages`, { headers: playerHeaders });
  assert.equal(
    afterHidden.body.messages.filter((message) => message.body === "Rolled privately").length,
    2,
    "Only private rolls leave a notice behind."
  );

  // A player may roll privately, and it reaches the GM and nobody else.
  const { events: gmEvents } = await connect(gm.cookie, firstRoom.body.room.id);
  playerEvents.length = 0;
  gmEvents.length = 0;
  const playerPrivate = await json(
    `/api/rooms/${firstRoom.body.room.id}/rolls`,
    { method: "POST", headers: playerHeaders, body: JSON.stringify({ expression: "1d20", private: true }) },
    201
  );
  assert.equal(playerPrivate.body.private, true);
  assert.equal(playerPrivate.body.message.private, true);
  await sleep(300);
  const gmPrivateEvents = gmEvents.filter((event) => event.type === "message" && event.message.private);
  assert.equal(gmPrivateEvents.length, 1, "The GM is sent a player's private roll.");
  assert.equal(gmPrivateEvents[0].message.id, playerPrivate.body.message.id);
  assert.equal(
    playerEvents.filter((event) => event.type === "message" && event.message.private).length,
    0,
    "The roller's own copy comes from their response, not the socket."
  );

  const gmAfterPlayer = await json(`/api/rooms/${firstRoom.body.room.id}/messages`, { headers });
  assert.ok(
    gmAfterPlayer.body.messages.some(
      (message) => message.private && message.id === playerPrivate.body.message.id && message.body.startsWith("1d20 ")
    ),
    "A player's private roll is in the GM's history."
  );
  assert.ok(
    gmAfterPlayer.body.messages.some(
      (message) => message.private && message.rollVisibility === "invisible" && message.id === unseen.message.id
    ),
    "An invisible GM roll keeps its visibility tag in chat history."
  );
  const gmRollLog = await json(`/api/rooms/${firstRoom.body.room.id}/private-rolls`, { headers });
  assert.ok(
    gmRollLog.body.rolls.some((roll) => roll.id === playerPrivate.body.message.id),
    "A player's private roll is in the GM's roll log."
  );

  // A second player at the table sees the notice but never the result.
  const otherInvitation = await json(
    `/api/rooms/${firstRoom.body.room.id}/invitations`,
    { method: "POST", headers, body: JSON.stringify({ username: "DiceOnlooker" }) },
    201
  );
  const onlooker = await redeem(otherInvitation.body.invitation.token, "onlooker-password");
  const onlookerHistory = await json(`/api/rooms/${firstRoom.body.room.id}/messages`, { headers: onlooker.headers });
  assert.equal(
    onlookerHistory.body.messages.some((message) => message.private),
    false,
    "One player never reads another's private roll."
  );
  assert.ok(onlookerHistory.body.messages.some((message) => message.body === "Rolled privately"));

  // Leaving no trace at all is still the GM's own privilege.
  await json(
    `/api/rooms/${firstRoom.body.room.id}/rolls`,
    { method: "POST", headers: playerHeaders, body: JSON.stringify({ expression: "1d20", invisible: true }) },
    403
  );

  const kept = await json(
    `/api/rooms/${firstRoom.body.room.id}/messages`,
    { method: "POST", headers, body: JSON.stringify({ body: "/roll 3d6kh1+2" }) },
    201
  );
  assert.ok(kept.body.message.body.startsWith("3d6kh1+2 →"));
  assert.ok(kept.body.message.detail.includes("kept ["));
  assert.ok(kept.body.message.detail.includes("dropped ["));

  // Plainbox states only the ordinary pair of outcomes, so it has no way to
  // report an advantaged save and refuses to pretend otherwise.
  const plainRoom = await json(
    "/api/rooms",
    { method: "POST", headers, body: JSON.stringify({ name: "Plain Dice Table", system: "plainbox" }) },
    201
  );
  await json(
    `/api/rooms/${plainRoom.body.room.id}/rolls`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        expression: "1d20",
        private: false,
        save: { label: "PLUCK", target: 10, position: "advantage" }
      })
    },
    400
  );

  for (const [position, successLabel, failureLabel] of [
    ["advantage", "Enhanced success", "Reduced failure"],
    ["disadvantage", "Mixed success", "Disastrous failure"]
  ]) {
    const response = await json(
      `/api/rooms/${secondRoom.body.room.id}/rolls`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          expression: "9d100+99",
          private: false,
          save: { label: "NERVE", target: 10, position }
        })
      },
      201
    );
    assert.equal(response.body.roll.expression, "1d20");
    assert.equal(response.body.roll.rolls.length, 1);
    const passed = expectedPass(response.body.roll.total, 10);
    assert.equal(response.body.roll.outcome.passed, passed);
    assert.equal(response.body.roll.outcome.label, passed ? successLabel : failureLabel);
    assert.ok(response.body.message.body.includes(position === "advantage" ? "NERVE save (ADV)" : "NERVE save (DIS)"));
  }

  // Older kept GM rolls carried a roller-only marker even in permanent history.
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  const roomId = firstRoom.body.room.id;
  const keptId = Number(
    db
      .prepare("INSERT INTO private_rolls (room_id, account_id, expression, result) VALUES (?, ?, 'Kept roll', ?)")
      .run(roomId, gm.account.id, JSON.stringify({ total: 4, visibility: "invisible", privateToRoller: true }))
      .lastInsertRowid
  );
  db.close();
  const credentials = { username: "NextDiceGM", password: "next-dice-password" };
  const successor = await json(
    "/api/accounts",
    {
      method: "POST",
      headers,
      body: JSON.stringify({ ...credentials, role: "gm" })
    },
    201
  );
  const session = await login(credentials.username, credentials.password);
  await json(`/api/management/rooms/${roomId}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ gmAccountId: successor.body.account.id })
  });
  const history = await json(`/api/rooms/${roomId}/messages`, { headers: session.headers });
  const log = await json(`/api/rooms/${roomId}/private-rolls`, { headers: session.headers });
  const ordinary = await json(`/api/rooms/${roomId}/messages`, { headers: onlooker.headers });
  for (const id of [unseen.message.id, keptId]) {
    assert.ok(history.body.messages.some((message) => message.private && message.id === id));
    assert.ok(log.body.rolls.some((roll) => roll.id === id));
    assert.ok(!ordinary.body.messages.some((message) => message.private && message.id === id));
  }

  // Only the current GM can preview or confirm cleanup, even across a handoff.
  const rolls = `/api/rooms/${roomId}/private-rolls`;
  const preview = `${rolls}/clear-preview`;
  const otherRoom = secondRoom.body.room.id;
  const otherRolls = `/api/rooms/${otherRoom}/private-rolls`;
  await json(
    `/api/rooms/${otherRoom}/rolls`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ expression: "1d6", invisible: true })
    },
    201
  );
  const otherHistory = (await json(otherRolls, { headers })).body;
  const review = (await json(preview, { headers: session.headers })).body;
  assert.deepEqual(review, {
    roomId,
    roomName: "First Dice Table",
    privateCount: 3,
    invisibleCount: 2,
    lastId: keptId
  });
  const clear = (auth, data = review) => ({
    method: "DELETE",
    headers: auth,
    body: JSON.stringify({ ...data, confirm: true })
  });
  await json(preview, {}, 401);
  await json(rolls, { method: "DELETE" }, 401);
  for (const unauthorized of [playerHeaders, headers]) {
    await json(preview, { headers: unauthorized }, 403);
    await json(rolls, clear(unauthorized), 403);
  }
  await json(rolls, { method: "DELETE", headers: session.headers, body: JSON.stringify(review) }, 400);
  await json(otherRolls, clear(headers), 400);
  await json(rolls, clear(session.headers, { ...review, roomName: "Wrong room" }), 409);
  assert.deepEqual((await json(rolls, { headers: session.headers })).body, log.body);

  const director = await connect(session.cookie, roomId);
  const bystander = await connect(onlooker.cookie, roomId);
  const elsewhere = await connect(gm.cookie, otherRoom);
  for (const client of [director, bystander, elsewhere]) await waitFor(client.events, "presence");

  // Include legacy rows outside the GM log window and cached spend responses.
  const store = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  try {
    store
      .prepare(
        `INSERT INTO private_rolls (room_id, account_id, expression, result)
      SELECT ?, ?, 'd6', '{"total":3}' FROM json_each(?)`
      )
      .run(roomId, session.account.id, JSON.stringify(Array(101).fill(0)));
    const spend =
      store.prepare(`INSERT INTO core_roll_spends (room_id, account_id, request_id, request_json, response_json)
      VALUES (?, ?, ?, '{}', ?)`);
    const hiddenReceipt = JSON.stringify({ private: true, message: playerPrivate.body.message });
    const publicReceipt = JSON.stringify({ private: false, message: kept.body.message });
    spend.run(roomId, player.account.id, "hidden", hiddenReceipt);
    spend.run(roomId, player.account.id, "public", publicReceipt);
    spend.run(otherRoom, gm.account.id, "other", hiddenReceipt);
    await json(rolls, clear(session.headers), 409);
    const updated = (await json(preview, { headers: session.headers })).body;
    assert.equal(updated.privateCount, 104);
    assert.equal(updated.invisibleCount, 2);
    await json(rolls, clear(session.headers, updated), 204);
    const receipt = store.prepare("SELECT response_json FROM core_roll_spends WHERE request_id = ?");
    assert.deepEqual(JSON.parse(receipt.get("hidden").response_json), { cleared: true });
    assert.equal(receipt.get("public").response_json, publicReceipt);
    assert.equal(receipt.get("other").response_json, hiddenReceipt);

    const type = "private-rolls-cleared";
    assert.deepEqual(await waitFor(director.events, type), { type, throughId: updated.lastId });
    assert.deepEqual(await waitFor(playerEvents, type), { type, throughId: playerPrivate.body.message.id });
    for (const client of [bystander, elsewhere]) assert.ok(!client.events.some((event) => event.type === type));
    const boundary = async (user, room = roomId) =>
      (await json(`/api/rooms/${room}/messages`, { headers: user.headers })).body.clearedPrivateThrough;
    assert.equal(await boundary(session), updated.lastId);
    assert.equal(await boundary(player), playerPrivate.body.message.id);
    assert.equal(await boundary(onlooker), 0);
    assert.equal(await boundary(gm, otherRoom), 0);
  } finally {
    store.close();
  }
  assert.deepEqual((await json(rolls, { headers: session.headers })).body.rolls, []);
  assert.deepEqual((await json(otherRolls, { headers })).body, otherHistory);
  const after = await json(`/api/rooms/${roomId}/messages`, { headers: session.headers });
  assert.deepEqual(
    after.body.messages,
    history.body.messages.filter((message) => !message.private)
  );

  // A pending matching roll can produce a second history entry when kept.
  // Enable that dice mode only in this throwaway copy of the fixture.
  const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
  const system = JSON.parse(strFromU8(files["system.json"]));
  system.dice.matchingPool = "directors-cut";
  files["system.json"] = strToU8(JSON.stringify(system));
  await harness.upload(
    "/api/admin/systems",
    gm.cookie,
    {
      bundle: new File([zipSync(files)], "toybox.devilsystem.zip", { type: "application/zip" })
    },
    200
  );
  const rollPool = async (flags) =>
    (
      await json(
        `/api/rooms/${roomId}/rolls`,
        {
          method: "POST",
          headers: session.headers,
          body: JSON.stringify({ matchingPool: { turn: "action" }, count: 6, ...flags })
        },
        201
      )
    ).body.matchingProgress.nextToken;
  const keep = (token) =>
    json(`/api/rooms/${roomId}/rolls/keep`, {
      method: "POST",
      headers: session.headers,
      body: JSON.stringify({ token })
    });
  const currentPreview = async () => (await json(preview, { headers: session.headers })).body;
  const token = await rollPool({ invisible: true });
  const pending = await currentPreview();
  assert.equal(pending.invisibleCount, 1);
  const refused = await json(rolls, clear(session.headers, pending), 409);
  assert.match(refused.body.error, /pending/);
  assert.deepEqual(await currentPreview(), pending);
  await json(otherRolls, clear(headers, (await json(otherRolls + "/clear-preview", { headers })).body), 204);
  await keep(token);
  await json(rolls, clear(session.headers, pending), 409);
  const publicToken = await rollPool({});
  await json(rolls, clear(session.headers, await currentPreview()), 204);
  await keep(publicToken);
  assert.deepEqual((await json(rolls, { headers: session.headers })).body.rolls, []);
});
