import express from "express";
import http from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AuthedRequest } from "./auth.js";
import { coreRouletteRouter } from "./core-roulette.js";
import { db, one } from "./db.js";
import { registerSystem } from "./systems.js";
import { toyboxDefinition } from "./test-fixture.js";

const app = express();
app.use(
  express.json(),
  (req: AuthedRequest, _res, next) => {
    req.account = { id: 1, username: "director", role: "gm", isAdmin: false };
    next();
  },
  coreRouletteRouter
);
const server = http.createServer(app);
let base: string;

beforeAll(async () => {
  registerSystem({
    ...toyboxDefinition(),
    id: "outgunned",
    characterSheet: {
      lists: [],
      sections: [
        {
          id: "resources",
          label: "Resources",
          fields: [{ key: "spotlight", label: "Spotlight", kind: "number", meter: { max: 3, shape: "circle" } }]
        }
      ]
    }
  });
  db.exec(`
    INSERT INTO systems (id,name,origin) VALUES ('outgunned','Outgunned','installed');
    INSERT INTO accounts (id,username,password_hash) VALUES (1,'director',''), (2,'first',''), (3,'second','');
    INSERT INTO rooms (id,name,system,theme,created_by) VALUES (1,'Table','outgunned','used',1);
    INSERT INTO characters (origin_room_id,id,system,name,owner_account_id,sheet_json) VALUES
      (1,10,'outgunned','Fallen',1,'{"spotlight":0,"lethalBullets":3}'),
      (1,20,'outgunned','First',2,'{"spotlight":1}'), (1,30,'outgunned','Second',3,'{"spotlight":1}');
    INSERT INTO memberships (room_id,account_id,role,active_character_id) VALUES
      (1,1,'gm',NULL), (1,2,'player',20), (1,3,'player',30);
    INSERT INTO core_roulette_outcomes (check_id,room_id,character_id,bullets) VALUES ('roll',1,10,3);
  `);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/rooms/1/roulette`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function rescue(check: string, rescuerCharacterId?: number) {
  return fetch(`${base}/${check}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "rescued", rescuerCharacterId })
  });
}

it("replays the chosen rescuer after their Spotlight is spent and rejects a different Hero", async () => {
  const first = await rescue("roll", 20);
  expect(first.status).toBe(201);
  const receipt = await first.json();
  expect((await rescue("roll", 30)).status).toBe(409);
  expect((await rescue("roll")).status).toBe(409);
  const retry = await rescue("roll", 20);
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual(receipt);
  expect(one("SELECT count(*) AS count FROM messages")).toEqual({ count: 1 });
  expect(
    db
      .prepare(
        "SELECT id, json_extract(sheet_json, '$.spotlight') AS spotlight FROM characters WHERE id IN (20,30) ORDER BY id"
      )
      .all()
  ).toEqual([
    { id: 20, spotlight: 0 },
    { id: 30, spotlight: 1 }
  ]);
});

it("replays a legacy receipt only when no explicit rescuer needs verification", async () => {
  db.prepare(
    `INSERT INTO core_roulette_outcomes
    (check_id,room_id,character_id,bullets,resolution,resolved_by,result_json)
    VALUES ('legacy',1,10,3,'rescued',1,?)`
  ).run(JSON.stringify({ message: { id: 99 } }));
  expect((await rescue("legacy", 20)).status).toBe(409);
  const retry = await rescue("legacy");
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({ message: { id: 99 } });
});
