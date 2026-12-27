import { afterAll, beforeAll, expect, it } from "vitest";
import { gmRollLogQuery, privateHistoryQuery, privateRollHistory, publicHistoryQuery } from "./chat-messages.js";
import { all, db } from "./db.js";

const quiet = 1;
const busy = 2;

beforeAll(() => {
  // The quiet room's entire history predates every entry in the busy room.
  db.exec(`
    INSERT INTO accounts (id, username, password_hash) VALUES (1, 'GM', ''), (2, 'Player', ''), (3, 'Other', '');
    INSERT INTO systems (id, name, origin) VALUES ('test', 'Test', 'installed');
    INSERT INTO rooms (id, name, system, theme, created_by) VALUES
      (1, 'Quiet', 'test', 'used', 1), (2, 'Busy', 'test', 'used', 1);
    INSERT INTO memberships (room_id, account_id, role) VALUES
      (1, 1, 'gm'), (1, 2, 'player'), (1, 3, 'player'), (2, 1, 'gm'), (2, 2, 'player'), (2, 3, 'player');
    INSERT INTO messages (room_id, account_id, kind, body) VALUES (1, 2, 'chat', 'Hello');
    INSERT INTO private_rolls (room_id, account_id, expression, result) VALUES
      (1, 2, 'Check', '{"total":1}'),
      (1, 1, 'Push', '{"total":2,"recipientId":2}'),
      (1, 1, 'Secret', '{"total":3,"visibility":"invisible"}');

    WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n < 500)
    INSERT INTO messages (room_id, account_id, kind, body) SELECT 2, 2, 'chat', n FROM seq;
    INSERT INTO private_rolls (room_id, account_id, expression, result)
      SELECT 2, 2, 'd6', '{"total":4}' FROM messages WHERE room_id = 2;
    INSERT INTO private_rolls (room_id, account_id, expression, result) VALUES (2, 3, 'd6', '{"total":5}');
  `);
});

afterAll(() => db.close());

it.each([quiet, busy])("searches room %i by index without sorting history", (roomId) => {
  function checkPlan(index: string, query: string, ...params: (number | string)[]) {
    const plan = all<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`, roomId, ...params)
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(new RegExp(`SEARCH .* USING (?:COVERING )?INDEX ${index} .*room_id=`));
    expect(plan).not.toMatch(/TEMP B-TREE/);
  }
  checkPlan("messages_room", publicHistoryQuery);
  checkPlan("private_rolls_room", privateHistoryQuery, 2, "player");
  checkPlan("private_rolls_room", privateHistoryQuery, 1, "gm");
  checkPlan("private_rolls_room", gmRollLogQuery);
});

it("keeps private and invisible rolls scoped to the room and intended audience", () => {
  expect(all<{ body: string }>(publicHistoryQuery, quiet).map((row) => row.body)).toEqual(["Hello"]);
  expect(privateRollHistory(quiet, 2, "player").map((row) => row.id)).toEqual([1, 2]);
  expect(privateRollHistory(quiet, 3, "player")).toEqual([]);
  expect(privateRollHistory(quiet, 1, "gm").map((row) => row.id)).toEqual([1, 2, 3]);
  expect(all<{ id: number }>(gmRollLogQuery, quiet).map((row) => row.id)).toEqual([3, 2, 1]);
});

it("limits each history to its latest visible entries in the original order", () => {
  const ids = (rows: { id: number }[]) => rows.map((row) => row.id);
  expect(ids(all(publicHistoryQuery, busy))).toEqual(Array.from({ length: 200 }, (_, i) => 501 - i));
  expect(ids(privateRollHistory(busy, 2, "player"))).toEqual(Array.from({ length: 200 }, (_, i) => 304 + i));
  expect(ids(privateRollHistory(busy, 1, "gm"))).toEqual(Array.from({ length: 200 }, (_, i) => 305 + i));
  expect(ids(all(gmRollLogQuery, busy))).toEqual(Array.from({ length: 100 }, (_, i) => 504 - i));
});
