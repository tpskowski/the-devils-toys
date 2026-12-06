import { randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { db, one } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { registerSystem } from "./systems.js";
import { performMeterCheck, meterCheckForMessage } from "./meter-checks.js";
import * as realtime from "./realtime.js";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import WebSocket from "ws";
import { authMiddleware } from "./auth.js";
import { meterCheckRouter } from "./meter-checks.js";
import { characterRouter, updateCharacter } from "./characters.js";

vi.mock("node:crypto", async (original) => ({
  ...(await original<typeof import("node:crypto")>()),
  randomInt: () => 3
}));
const system = structuredClone(installToybox());
system.characterSheet.sections[0].fields = [
  ...system.characterSheet.sections[0].fields,
  {
    key: "bullets",
    kind: "number",
    label: "Bullets",
    meter: {
      max: 6,
      shape: "circle",
      presentation: "cylinder",
      spinSound: "spin",
      check: {
        label: "Counter check",
        sides: 6,
        successLabel: "Escaped",
        failureLabel: "Failed",
        successSound: "empty",
        failureSound: "shot"
      }
    }
  }
];
registerSystem(system);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash) VALUES (601, 'check-owner', 'unused'), (602, 'other-player', 'unused'), (603, 'check-gm', 'unused')"
).run();
db.prepare(
  "INSERT INTO rooms (id, name, system, theme, created_by) VALUES (601, 'Checks', 'toybox', 'used', 603), (602, 'Other room', 'toybox', 'used', 603)"
).run();
db.prepare(
  "INSERT INTO memberships (room_id, account_id, role) VALUES (601, 601, 'player'), (601, 602, 'player'), (601, 603, 'gm'), (602, 603, 'gm')"
).run();
db.prepare(
  "INSERT INTO characters (origin_room_id, id, system, owner_account_id, name, sheet_json) VALUES (601, 601, 'toybox', 601, 'Test Hero', '{}')"
).run();
const request = (count = 2) => ({ fieldKey: "bullets", expectedCount: count, requestId: randomUUID() });
const count = () =>
  JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = 601")!.sheet_json).bullets;
beforeEach(() => {
  db.prepare("UPDATE characters SET sheet_json = ? WHERE id = 601").run(
    JSON.stringify({ bullets: 2, unrelated: "preserve me" })
  );
});
it("rolls above the old count, selects success audio, adds one and broadcasts a durable result", () => {
  const broadcast = vi.spyOn(realtime, "broadcastRoom");
  const result = performMeterCheck(601, 601, 601, request());
  expect(result.message.meterCheck).toMatchObject({ roll: 3, before: 2, after: 3, passed: true, resultSound: "empty" });
  expect(count()).toBe(3);
  expect(meterCheckForMessage(result.message.id)).toEqual(result.message.meterCheck);
  expect(broadcast).toHaveBeenCalledWith(601, { type: "message", message: result.message });
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = 601")!.sheet_json).unrelated
  ).toBe("preserve me");
  broadcast.mockRestore();
});
it("fails on equality, chooses the gunshot and still adds the requested bullet", () => {
  db.prepare("UPDATE characters SET sheet_json = '{\"bullets\":3}' WHERE id = 601").run();
  expect(performMeterCheck(603, 601, 601, request(3)).message.meterCheck).toMatchObject({
    roll: 3,
    passed: false,
    before: 3,
    after: 4,
    resultSound: "shot"
  });
});
it("fails at a full cylinder without exceeding six", () => {
  db.prepare("UPDATE characters SET sheet_json = '{\"bullets\":6}' WHERE id = 601").run();
  expect(performMeterCheck(601, 601, 601, request(6)).message.meterCheck).toMatchObject({ passed: false, after: 6 });
  expect(count()).toBe(6);
});

it("keeps a failed Core roulette pending without loading another bullet", () => {
  const core = structuredClone(system);
  core.id = "outgunned";
  const bulletField = core.characterSheet.sections[0].fields.find(({ key }) => key === "bullets")!;
  bulletField.key = "lethalBullets";
  registerSystem(core);
  db.prepare(
    "INSERT INTO systems (id, name, origin, retired, manifest_json) VALUES ('outgunned', 'Outgunned', 'installed', 0, '{}')"
  ).run();
  db.prepare(
    "INSERT INTO rooms (id, name, system, theme, created_by) VALUES (610, 'Core checks', 'outgunned', 'used', 603)"
  ).run();
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (610, 601, 'player')").run();
  db.prepare(
    "INSERT INTO characters (origin_room_id, id, system, owner_account_id, name, sheet_json) VALUES (610, 610, 'outgunned', 601, 'Core Hero', ?)"
  ).run(JSON.stringify({ lethalBullets: 2 }));
  const escape = { ...request(2), fieldKey: "lethalBullets" };
  expect(performMeterCheck(601, 610, 610, escape).message.meterCheck).toMatchObject({ passed: true, after: 3 });
  const failure = { ...request(3), fieldKey: "lethalBullets" };
  const result = performMeterCheck(601, 610, 610, failure);
  expect(result.message.meterCheck).toMatchObject({ passed: false, before: 3, after: 3 });
  expect(one("SELECT bullets, resolution FROM core_roulette_outcomes WHERE check_id = ?", failure.requestId)).toEqual({
    bullets: 3,
    resolution: null
  });
  expect(performMeterCheck(601, 610, 610, failure).repeated).toBe(true);
  expect(() => performMeterCheck(601, 610, 610, { ...failure, requestId: randomUUID() })).toThrow(/Resolve this Hero/);
});
it("does not roll, increment or broadcast twice when the same request is retried", () => {
  const input = request();
  const first = performMeterCheck(601, 601, 601, input);
  const broadcast = vi.spyOn(realtime, "broadcastRoom");
  const second = performMeterCheck(601, 601, 601, input);
  expect(second.repeated).toBe(true);
  expect(second.message).toEqual(first.message);
  expect(count()).toBe(3);
  expect(broadcast).not.toHaveBeenCalled();
  broadcast.mockRestore();
});
it("preserves a concurrent check through a stale full-sheet save and rejects the old threshold", () => {
  const input = request();
  const first = performMeterCheck(601, 601, 601, input);
  const saved = updateCharacter(603, 601, 601, {
    sheet: { bullets: 2, unrelated: "edited by the GM" },
    expectedMeterCounts: { bullets: 2 }
  });
  expect(saved).not.toHaveProperty("error");
  expect(count()).toBe(3);
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = 601")!.sheet_json).unrelated
  ).toBe("edited by the GM");
  expect(() => performMeterCheck(603, 601, 601, request(2))).toThrow(/changed/);
  // An uncertain original request can still be recovered after that autosave.
  const retried = performMeterCheck(601, 601, 601, input);
  expect(retried.repeated).toBe(true);
  expect(retried.message.id).toBe(first.message.id);
  expect(count()).toBe(3);
});
it("rejects a stale manual counter correction but allows a correction based on the current count", () => {
  performMeterCheck(601, 601, 601, request());
  const stale = updateCharacter(603, 601, 601, {
    sheet: { bullets: 1 },
    expectedMeterCounts: { bullets: 2 }
  });
  expect(stale).toMatchObject({ status: 409 });
  expect(count()).toBe(3);
  const reviewed = updateCharacter(603, 601, 601, {
    sheet: { bullets: 1 },
    expectedMeterCounts: { bullets: 3 }
  });
  expect(reviewed).not.toHaveProperty("error");
  expect(count()).toBe(1);
  // A retry of an already applied correction is also a harmless no-op.
  expect(
    updateCharacter(603, 601, 601, {
      sheet: { bullets: 1 },
      expectedMeterCounts: { bullets: 3 }
    })
  ).not.toHaveProperty("error");
  expect(count()).toBe(1);
});
it("refuses other players, other rooms, stale counters and undeclared checks without writing", () => {
  const prior = one<{ count: number }>("SELECT COUNT(*) AS count FROM messages")!.count;
  expect(() => performMeterCheck(602, 601, 601, request())).toThrow(/cannot roll/);
  expect(() => performMeterCheck(603, 602, 601, request())).toThrow(/cannot roll/);
  expect(() => performMeterCheck(601, 601, 601, request(1))).toThrow(/changed/);
  expect(() => performMeterCheck(601, 601, 601, { ...request(), fieldKey: "other" })).toThrow(/no configured check/);
  expect(count()).toBe(2);
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM messages")!.count).toBe(prior);
});
it("rolls back the counter if the chat event cannot be recorded", () => {
  db.exec(
    "CREATE TEMP TRIGGER refuse_test_message BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'test refusal'); END;"
  );
  try {
    expect(() => performMeterCheck(601, 601, 601, request())).toThrow(/test refusal/);
  } finally {
    db.exec("DROP TRIGGER refuse_test_message");
  }
  expect(count()).toBe(2);
});

it("delivers the same animation and sound result to both connected players through the real socket", async () => {
  for (const id of [601, 602])
    db.prepare("INSERT OR REPLACE INTO sessions (id, account_id, expires_at) VALUES (?, ?, ?)").run(
      `check-${id}`,
      id,
      new Date(Date.now() + 60000).toISOString()
    );
  const app = express();
  app.use(express.json(), cookieParser(), authMiddleware, characterRouter, meterCheckRouter);
  const server = http.createServer(app);
  realtime.attachRealtime(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  const sockets: WebSocket[] = [];
  const messages: Array<Array<{ type: string; message?: { meterCheck?: unknown; id: number } }>> = [[], []];
  try {
    await Promise.all(
      [601, 602].map(
        (id, i) =>
          new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
              headers: { Cookie: `devils_session=check-${id}` }
            });
            sockets.push(socket);
            socket.on("error", reject);
            socket.on("open", () => socket.send(JSON.stringify({ type: "join", roomId: 601 })));
            socket.on("message", (data) => {
              const event = JSON.parse(data.toString());
              messages[i].push(event);
              if (event.type === "presence") resolve();
            });
          })
      )
    );
    const received = sockets.map(
      (socket) =>
        new Promise<number>((resolve) => {
          socket.on("message", (data) => {
            const event = JSON.parse(data.toString());
            if (event.message?.meterCheck) resolve(event.message.id);
          });
        })
    );
    const input = request();
    const response = await fetch(`http://127.0.0.1:${port}/rooms/601/characters/601/meter-check`, {
      method: "POST",
      headers: { Cookie: "devils_session=check-601", "Content-Type": "application/json" },
      body: JSON.stringify(input)
    });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(await Promise.all(received)).toEqual([payload.message.id, payload.message.id]);
    for (const events of messages)
      expect(events.find((event) => event.message?.meterCheck)?.message).toEqual(payload.message);
    const save = await fetch(`http://127.0.0.1:${port}/rooms/601/characters/601`, {
      method: "PATCH",
      headers: { Cookie: "devils_session=check-601", "Content-Type": "application/json" },
      body: JSON.stringify({ sheet: { bullets: 2, unrelated: "edited" }, expectedMeterCounts: { bullets: 2 } })
    });
    expect(save.status).toBe(200);
    expect((await save.json()).character.sheet).toEqual({ bullets: 3, unrelated: "edited" });
  } finally {
    for (const socket of sockets) socket.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
