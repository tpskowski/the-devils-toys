import http from "node:http";
import { randomUUID } from "node:crypto";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type CharacterRuleContext, type CharacterSheetDefinition, resolveCharacterContext } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { registerSystem } from "./systems.js";
import { createRoom } from "./rooms.js";
import { characterRouter, type CharacterRow, updateCharacter } from "./characters.js";
import { characterAdmission, characterRules, availableCharacterContexts } from "./character-context.js";
import { managementRouter } from "./management.js";
import { meterCheckRouter } from "./meter-checks.js";
import { encounterRouter } from "./encounters.js";
import { roomMembers } from "./realtime.js";
import { wikiMentionables } from "./wiki-mentions.js";
import { roomDisplayName } from "./display-name.js";
import { publicMessage, privateRollMessage } from "./chat-messages.js";
import { tableRouter } from "./tables.js";
import { tablesForSystem } from "./table-sets.js";
import { characterLinkRouter } from "./character-link-routes.js";
import { playerPreviewMiddleware } from "./player-preview.js";
import * as roomDice from "./dice-3d.js";

const fixture = structuredClone(installToybox());
fixture.initiative = {
  ...fixture.initiative,
  sideOrder: "roll",
  roll: { dice: "1d6", modifierFrom: "best-dex", label: "Initiative" }
};
const roulette: CharacterSheetDefinition["sections"][number] = {
  id: "roulette",
  label: "Roulette",
  fields: [
    {
      key: "bullets",
      label: "Bullets",
      kind: "number",
      defaultValue: 1,
      meter: {
        max: 6,
        shape: "circle",
        check: {
          label: "Check",
          sides: 6,
          successLabel: "Passed",
          failureLabel: "Failed",
          successSound: "click",
          failureSound: "shot"
        }
      }
    }
  ]
};
const coreSheet: CharacterSheetDefinition = {
  sections: [
    { id: "identity", label: "Identity", fields: [{ key: "role", label: "Role", kind: "text", options: [] }] },
    {
      id: "resources",
      label: "Resources",
      fields: [{ key: "adrenaline", label: "Adrenaline", kind: "number", defaultValue: 0 }]
    },
    roulette
  ],
  lists: []
};
const superSheet: CharacterSheetDefinition = {
  ...coreSheet,
  sections: [
    coreSheet.sections[0],
    {
      id: "resources",
      label: "Resources",
      fields: [{ key: "power", label: "Power", kind: "number", defaultValue: 1 }]
    },
    { id: "conditions", label: "Conditions", fields: [{ key: "powerless", label: "Powerless", kind: "text" }] }
  ]
};
fixture.characterSheet = coreSheet;
fixture.composition = {
  defaultBase: "core",
  bases: [
    {
      id: "core",
      label: "Core",
      modules: ["base-core"],
      characterRequires: ["core-mechanics"],
      characterSignature: ["adrenaline"],
      mechanics: { recovery: "adrenaline", ending: "roulette" }
    },
    {
      id: "super",
      label: "Super",
      modules: ["base-super"],
      characterRequires: ["powers"],
      characterSignature: ["power"],
      mechanics: { recovery: "power", ending: "powerless" },
      characterSheet: superSheet
    }
  ],
  modules: [
    {
      id: "base-core",
      label: "Core",
      kind: "base",
      requires: ["core-mechanics", "agent"],
      contentModules: [],
      mechanics: [
        { id: "recovery", variant: "adrenaline", scope: "room" },
        { id: "ending", variant: "roulette", scope: "room" }
      ]
    },
    {
      id: "base-super",
      label: "Super",
      kind: "base",
      requires: ["powers", "armored"],
      contentModules: [],
      mechanics: [
        { id: "recovery", variant: "power", scope: "room" },
        { id: "ending", variant: "powerless", scope: "room" }
      ]
    },
    { id: "core-mechanics", label: "Core mechanics", kind: "mechanic", requires: ["roulette"], contentModules: [] },
    { id: "roulette", label: "Roulette", kind: "mechanic", requires: [], contentModules: [] },
    {
      id: "agent",
      label: "Agent",
      kind: "role",
      requires: [],
      contentModules: [],
      characterOptions: [{ id: "role/agent", label: "Agent", fieldKey: "role", aliases: ["Agent"], requires: [] }]
    },
    {
      id: "armored",
      label: "Armored",
      kind: "role",
      requires: ["powers"],
      contentModules: [],
      characterOptions: [{ id: "role/armored", label: "Armored", fieldKey: "role", requires: ["powers"] }]
    },
    {
      id: "powers",
      label: "Powers",
      kind: "mechanic",
      requires: [],
      contentModules: [],
      characterSheet: {
        scope: "character",
        sections: [{ id: "powers", label: "Powers", fields: [{ key: "powers", label: "Powers", kind: "text" }] }]
      }
    }
  ],
  mechanicVariants: [
    {
      mechanic: "recovery",
      variant: "adrenaline",
      requires: ["core-mechanics"],
      characterSheet: {
        removeFields: ["adrenaline", "power"],
        fields: [{ sectionId: "resources", field: coreSheet.sections[1].fields[0] }]
      }
    },
    {
      mechanic: "recovery",
      variant: "power",
      requires: ["powers"],
      characterSheet: {
        removeFields: ["adrenaline", "power"],
        fields: [{ sectionId: "resources", field: superSheet.sections[1].fields[0] }]
      }
    },
    {
      mechanic: "ending",
      variant: "roulette",
      requires: ["roulette"],
      characterSheet: { removeFields: ["powerless"], sections: [roulette] }
    },
    {
      mechanic: "ending",
      variant: "powerless",
      requires: ["powers"],
      characterSheet: { removeSections: ["roulette"], sections: [superSheet.sections[2]] }
    }
  ]
};
registerSystem(fixture);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (821, 'context-gm', '', 'gm'), (822, 'context-player', '', 'player'), (823, 'context-peer', '', 'player')"
).run();
const player = { id: 822, username: "context-player", isAdmin: false, role: "player" as const };
let coreRoom: number, expandedRoom: number, superRoom: number;
const server = http.createServer(
  express()
    .use(express.json())
    .use((req: AuthedRequest, _res, next) => {
      const id = Number(req.headers["test-account"] ?? 822);
      req.account =
        id === 821
          ? { id, username: "context-gm", isAdmin: false, role: "gm" }
          : id === 823
            ? { ...player, id, username: "context-peer" }
            : player;
      next();
    })
    .use(playerPreviewMiddleware)
    .use("/api", characterRouter)
    .use(characterRouter)
    .use(managementRouter)
    .use(meterCheckRouter)
    .use(encounterRouter)
    .use(tableRouter)
    .use(characterLinkRouter)
);
let origin: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});
beforeEach(() => {
  db.prepare("DELETE FROM characters").run();
  db.prepare("DELETE FROM rooms").run();
  coreRoom = createRoom({ name: "Core room", system: fixture.id, theme: "used", gmAccountId: 821 });
  expandedRoom = createRoom({
    name: "Role only",
    system: fixture.id,
    theme: "used",
    gmAccountId: 821,
    configuration: { base: "core", modules: ["armored"], resolutions: {} }
  });
  superRoom = createRoom({
    name: "Super room",
    system: fixture.id,
    theme: "used",
    gmAccountId: 821,
    configuration: { base: "super", modules: [], resolutions: {} }
  });
  db.prepare("UPDATE rooms SET show_other_room_characters = 1 WHERE id IN (?, ?, ?)").run(
    coreRoom,
    expandedRoom,
    superRoom
  );
  for (const room of [coreRoom, expandedRoom, superRoom])
    db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 822, 'player')").run(room);
});
function row(id: number) {
  return one<CharacterRow>("SELECT c.*, NULL AS owner_username FROM characters c WHERE id = ?", id)!;
}
function legacy(sheet: Record<string, unknown>, poolRoom: number | null = null) {
  return Number(
    db
      .prepare(
        "INSERT INTO characters (system, owner_account_id, pool_room_id, origin_room_id, name, sheet_json) VALUES (?, ?, ?, ?, 'Travelling Hero', ?)"
      )
      .run(fixture.id, poolRoom ? null : 822, poolRoom, poolRoom ?? coreRoom, JSON.stringify(sheet)).lastInsertRowid
  );
}
async function request(route: string, method = "GET", body?: unknown, account = 822) {
  const response = await fetch(origin + route, {
    method,
    headers: { "Content-Type": "application/json", "test-account": String(account) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, data: await response.json() };
}
const keys = (definition: CharacterSheetDefinition) =>
  definition.sections.flatMap((section) => section.fields.map((field) => field.key));
const superContext: CharacterRuleContext = {
  profile: "super",
  modules: [],
  resolutions: { recovery: "power", ending: "powerless" }
};

it("infers legacy rules from the actor instead of the destination and preserves saved numbers", () => {
  const id = legacy({ adrenaline: 8, bullets: 4, role: "Agent", notes: "Keep" });
  expect(characterRules(row(id), superRoom).context?.profile).toBe("core");
  expect(characterAdmission(row(id), superRoom)).toMatchObject({
    allowed: false,
    missingModules: ["agent", "core-mechanics", "roulette"]
  });
  expect(JSON.parse(row(id).sheet_json)).toEqual({ adrenaline: 8, bullets: 4, role: "Agent", notes: "Keep" });
  expect(characterAdmission(row(id), coreRoom).allowed).toBe(true);
});

it("retains the inferred legacy profile when a sheet edit changes its identifying fields", async () => {
  const core = legacy({ notes: "Core by default" });
  const powered = legacy({ power: 2, notes: "Inferred from Power" });
  const cases = [
    { id: core, profile: "core", sheet: { power: 3, notes: "Keep a manual value" } },
    { id: powered, profile: "super", sheet: { notes: "Clear the old value" } }
  ];
  for (const { id, profile, sheet } of cases) {
    const response = await request(`/rooms/${expandedRoom}/characters/${id}`, "PATCH", { sheet });
    expect(response.status).toBe(200);
    expect(response.data.character).toMatchObject({ ruleContext: { profile }, sheet });
    expect(JSON.parse(row(id).sheet_json)).toEqual(sheet);
    expect(JSON.parse(row(id).rule_context_json!)).toMatchObject({ profile });
  }
  expect(characterAdmission(row(core), coreRoom).allowed).toBe(true);
  expect(characterAdmission(row(powered), coreRoom)).toMatchObject({ allowed: false, missingModules: ["powers"] });
});

it("does not grant powers globally when an isolated Role enables power mechanics", async () => {
  const created = await request(`/rooms/${expandedRoom}/characters`, "POST", {
    name: "Ordinary Hero",
    sheet: { role: "role/agent" }
  });
  expect(created.status).toBe(201);
  expect(keys(created.data.character.sheetDefinition)).toContain("adrenaline");
  expect(keys(created.data.character.sheetDefinition)).not.toContain("powers");
  expect(created.data.character.requiredModules).not.toContain("powers");
  expect(availableCharacterContexts(expandedRoom)?.profiles.map((profile) => profile.id)).toEqual(["core", "super"]);
  expect(availableCharacterContexts(coreRoom)?.profiles.map((profile) => profile.id)).toEqual(["core"]);
});

it("creates an independent Super actor under a Core world using only enabled dependencies", async () => {
  const created = await request(`/rooms/${expandedRoom}/characters`, "POST", {
    name: "Armored Hero",
    ruleContext: superContext,
    sheet: { role: "role/armored" }
  });
  expect(created.status).toBe(201);
  expect(created.data.character.sheet).toMatchObject({ power: 1 });
  expect(keys(created.data.character.sheetDefinition)).toEqual(
    expect.arrayContaining(["power", "powerless", "powers"])
  );
  expect(keys(created.data.character.sheetDefinition)).not.toContain("bullets");
  expect(created.data.character.requiredModules).toEqual(["armored", "powers"]);
  expect(JSON.parse(row(created.data.character.id).rule_context_json!)).toEqual(superContext);
  const rejected = await request(`/rooms/${coreRoom}/characters`, "POST", {
    name: "Armored Hero",
    ruleContext: superContext
  });
  expect(rejected).toMatchObject({ status: 409, data: { missingModules: ["powers"] } });
});

it("applies explicit per-actor mechanic variants without changing the room or stored values", async () => {
  const id = legacy({ adrenaline: 7, bullets: 3, role: "Agent" });
  const current = characterRules(row(id), expandedRoom).context!;
  const changed = updateCharacter(822, expandedRoom, id, {
    ruleContext: { ...superContext, resolutions: { recovery: "power", ending: "roulette" } },
    expectedRuleContext: current
  });
  expect(changed).not.toHaveProperty("error");
  if ("error" in changed) return;
  expect(keys(changed.character.sheetDefinition!)).toEqual(expect.arrayContaining(["power", "bullets"]));
  expect(keys(changed.character.sheetDefinition!)).not.toContain("adrenaline");
  expect(changed.character.sheet).toEqual({ adrenaline: 7, bullets: 3, role: "Agent" });
  expect(updateCharacter(822, expandedRoom, id, { ruleContext: current, expectedRuleContext: current })).toMatchObject({
    status: 409
  });
});

it("uses the selected mechanic defaults for new sheets and retains counts on existing sheets", async () => {
  const custom = structuredClone(fixture);
  custom.composition!.mechanicVariants!.push({
    mechanic: "ending",
    variant: "practice",
    requires: ["roulette"],
    characterSheet: {
      sections: [{ ...roulette, fields: [{ ...roulette.fields[0], defaultValue: 2 }] }]
    }
  });
  registerSystem(custom);
  try {
    const context = { profile: "core", modules: [], resolutions: { recovery: "adrenaline", ending: "practice" } };
    const roomCreated = await request(`/rooms/${coreRoom}/characters`, "POST", {
      name: "Room fixture",
      ruleContext: context
    });
    expect(roomCreated.status).toBe(201);
    expect(roomCreated.data.character.sheet.bullets).toBe(2);
    const entered = await request(`/rooms/${coreRoom}/characters`, "POST", {
      name: "Manual value fixture",
      ruleContext: context,
      sheet: { bullets: 0 }
    });
    expect(entered.status).toBe(201);
    expect(entered.data.character.sheet.bullets).toBe(0);
    const managed = await request(
      "/management/characters",
      "POST",
      {
        name: "Management fixture",
        system: fixture.id,
        roomId: coreRoom,
        ruleContext: context
      },
      821
    );
    expect(managed.status).toBe(201);
    expect(JSON.parse(row(managed.data.character.id).sheet_json).bullets).toBe(2);

    const existingId = legacy({ role: "role/agent", bullets: 4 });
    const expectedRuleContext = characterRules(row(existingId), coreRoom).context!;
    const changed = await request(`/rooms/${coreRoom}/characters/${existingId}`, "PATCH", {
      ruleContext: context,
      expectedRuleContext
    });
    expect(changed.status).toBe(200);
    expect(changed.data.character.sheet.bullets).toBe(4);
    expect(JSON.parse(row(existingId).sheet_json).bullets).toBe(4);
  } finally {
    registerSystem(fixture);
  }
});

it("refuses a stale manual sheet save after another view changes its profile", async () => {
  const id = legacy({ role: "role/agent", adrenaline: 7, bullets: 3, notes: "Original" });
  const route = `/rooms/${expandedRoom}/characters/${id}`;
  const core = characterRules(row(id), expandedRoom).context!;
  const changed = await request(route, "PATCH", { ruleContext: superContext, expectedRuleContext: core });
  expect(changed.status).toBe(200);

  const current = await request(route, "PATCH", {
    sheet: { ...changed.data.character.sheet, power: 4, notes: "Current profile edit" },
    expectedRuleContext: changed.data.character.ruleContext
  });
  expect(current.status).toBe(200);
  const stale = await request(route, "PATCH", {
    name: "Old draft name",
    sheet: { role: "role/agent", adrenaline: 1, bullets: 3, notes: "Old draft" },
    expectedRuleContext: core
  });
  expect(stale).toMatchObject({ status: 409, data: { error: expect.stringMatching(/Character rules changed/) } });
  expect(row(id).name).toBe("Travelling Hero");
  expect(JSON.parse(row(id).sheet_json)).toEqual(current.data.character.sheet);
  expect(JSON.parse(row(id).rule_context_json!)).toEqual(changed.data.character.ruleContext);
});

it("clears incompatible active bindings after a Role change and reports missing rules to the owner", async () => {
  const id = legacy({ adrenaline: 5, bullets: 2, role: "Agent" });
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 822").run(id);
  expect(updateCharacter(822, expandedRoom, id, { sheetPatch: { role: "role/armored" } })).not.toHaveProperty("error");
  expect(
    one<{ active_character_id: number | null }>(
      "SELECT active_character_id FROM memberships WHERE account_id = 822 AND room_id = ?",
      coreRoom
    )?.active_character_id
  ).toBeNull();
  const roster = await request(`/rooms/${coreRoom}/characters`);
  expect(roster.data.characters).toEqual([]);
  expect(roster.data.unavailableCharacters).toEqual([
    { id, name: "Travelling Hero", reason: expect.stringContaining("Armored") }
  ]);
  expect(roster.data.activeCharacterId).toBeNull();
  expect(JSON.parse(row(id).sheet_json)).toMatchObject({ adrenaline: 5, bullets: 2 });
});

it("refuses incompatible activation, sheet writes, portraits, checks, claims and management assignment", async () => {
  const id = legacy({ power: 2, role: "role/armored" });
  expect((await request(`/rooms/${coreRoom}/active-character`, "PATCH", { characterId: id })).status).toBe(409);
  expect((await request(`/rooms/${coreRoom}/characters/${id}`, "PATCH", { name: "Changed" })).status).toBe(404);
  expect(
    (await fetch(`${origin}/rooms/${coreRoom}/characters/${id}/portrait`, { headers: { "test-account": "822" } }))
      .status
  ).toBe(404);
  expect(
    (
      await request(`/rooms/${coreRoom}/characters/${id}/meter-check`, "POST", {
        fieldKey: "bullets",
        expectedCount: 1,
        requestId: randomUUID()
      })
    ).status
  ).toBe(403);
  expect((await request(`/management/characters/${id}`, "PATCH", { roomId: coreRoom }, 821)).status).toBe(409);
  const pooled = legacy({ power: 2, role: "role/armored" }, coreRoom);
  expect((await request(`/rooms/${coreRoom}/characters/${pooled}/claim`, "POST", {})).status).toBe(409);
  expect(row(id).name).toBe("Travelling Hero");
  expect(row(pooled).owner_account_id).toBeNull();
});

it("refuses incompatible portrait mutations, builder routes, unassignment, deletion and link creation without changes", async () => {
  const id = legacy({ power: 2, role: "role/armored", notes: "Retain me" });
  const saved = row(id);
  const prefix = `/rooms/${coreRoom}/characters/${id}`;
  for (const [suffix, method, body] of [
    ["/portrait", "POST", {}],
    ["/portrait", "DELETE", undefined],
    ["/creation/roll", "POST", {}],
    ["/creation", "PATCH", { stepId: "anything-else", text: "Changed" }],
    ["/creation/finish", "POST", {}],
    ["/unassign", "POST", {}],
    ["", "DELETE", undefined],
    ["/linked-character", "POST", { modeId: "virtual", name: "Unwanted extra sheet" }]
  ] as const) {
    const result = await request(prefix + suffix, method, body, suffix === "/unassign" ? 821 : 822);
    expect(result.status, method + " " + suffix).toBe(suffix === "/unassign" ? 403 : 404);
    expect(row(id)).toEqual(saved);
  }
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM characters")?.count).toBe(1);
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM character_links")?.count).toBe(0);
});

it("withholds stale incompatible identities from peers, presence and wiki links", async () => {
  const id = legacy({ power: 2, role: "role/armored" });
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 822 AND room_id = ?").run(id, coreRoom);
  expect(roomMembers(coreRoom).find((member) => member.accountId === 822)).toMatchObject({
    activeCharacterId: null,
    displayName: "context-player"
  });
  expect(roomDisplayName(coreRoom, 822, "context-player")).toBe("context-player");
  expect(wikiMentionables(player, coreRoom, "Travelling")).toEqual([]);
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 823, 'player')").run(coreRoom);
  const route = `/rooms/${coreRoom}/characters`;
  expect((await request(route, "GET", undefined, 823)).data).toMatchObject({
    characters: [],
    unavailableCharacters: []
  });
  for (const reader of [821, 822]) {
    expect((await request(route, "GET", undefined, reader)).data.unavailableCharacters).toEqual([
      { id, name: "Travelling Hero", reason: expect.stringContaining("Armored") }
    ]);
  }
});

it("finds admitted Wiki characters after the first page of matching unavailable sheets", () => {
  const insert = db.prepare(
    "INSERT INTO characters (system, owner_account_id, origin_room_id, name, sheet_json) VALUES (?, 822, ?, ?, ?)"
  );
  const unavailable = JSON.stringify({ role: "role/armored", power: 2 });
  for (let index = 0; index < 241; index++)
    insert.run(fixture.id, coreRoom, `Search Hero A ${String(index).padStart(3, "0")}`, unavailable);
  const admitted = insert.run(fixture.id, coreRoom, "Search Hero Z", JSON.stringify({ role: "role/agent" }));
  const expected = [{ kind: "pc", id: Number(admitted.lastInsertRowid), label: "Search Hero Z" }];

  expect(wikiMentionables(player, coreRoom, "Search Hero")).toEqual(expected);
  expect(
    wikiMentionables({ id: 821, username: "context-gm", isAdmin: false, role: "gm" }, coreRoom, "Search Hero")
  ).toEqual(expected);
});

it("applies room admission to generic and selected player previews with stale roster bindings", async () => {
  const id = legacy({ power: 2, role: "role/armored", notes: "Fixture sheet" });
  db.prepare("UPDATE characters SET portrait_stored_name = ?, portrait_mime_type = ? WHERE id = ?").run(
    "fixture.png",
    "image/png",
    id
  );
  for (const room of [coreRoom, expandedRoom]) {
    db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 822 AND room_id = ?").run(id, room);
  }

  for (const selection of ["generic", "822"]) {
    const prefix = (room: number) => `/api/player-preview/${room}/${selection}`;
    const roster = (room: number) => `${prefix(room)}/rooms/${room}/characters`;
    const compatible = await request(roster(expandedRoom), "GET", undefined, 821);
    expect(compatible.status).toBe(200);
    expect(compatible.data.characters).toMatchObject([
      {
        id,
        sheet: { notes: "Fixture sheet" },
        portraitUrl: `${roster(expandedRoom)}/${id}/portrait?v=fixture.png`
      }
    ]);
    expect(compatible.data.activeCharacterId).toBe(selection === "generic" ? null : id);

    const incompatible = await request(roster(coreRoom), "GET", undefined, 821);
    expect(incompatible.status).toBe(200);
    expect(incompatible.data).toMatchObject({
      characters: [],
      activeCharacterId: null,
      unavailableCharacters:
        selection === "generic" ? [] : [{ id, name: "Travelling Hero", reason: expect.stringContaining("Armored") }]
    });
    for (const room of [coreRoom, expandedRoom]) {
      const portrait = `/rooms/${room}/characters/${id}/portrait?v=fixture.png`;
      const response = await fetch(origin + prefix(room) + portrait, {
        headers: { "test-account": "821" },
        redirect: "manual"
      });
      expect(response.status).toBe(room === coreRoom ? 404 : 307);
      expect(response.headers.get("location")).toBe(room === coreRoom ? null : `/api${portrait}`);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    expect((await request(`${roster(expandedRoom)}/${id}`, "PATCH", { name: "Changed" }, 821)).status).toBe(403);
    expect((await request(`${prefix(expandedRoom)}/rooms/${coreRoom}/characters`, "GET", undefined, 821)).status).toBe(
      403
    );
  }
  expect(row(id).name).toBe("Travelling Hero");
});

it("uses admitted identities for public/chat history and private-roll messages without changing results", () => {
  const id = legacy({ power: 2, role: "role/armored" });
  for (const room of [coreRoom, expandedRoom])
    db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 822 AND room_id = ?").run(id, room);
  for (const [room, displayName] of [
    [coreRoom, "context-player"],
    [expandedRoom, "Travelling Hero (context-player)"]
  ] as const) {
    const source = {
      id: 99999,
      room_id: room,
      account_id: 822,
      username: "context-player",
      character_name: "Stale SQL alias",
      created_at: "2026-01-01 00:00:00"
    };
    expect(publicMessage({ ...source, kind: "chat", body: "Manual chat" })).toMatchObject({
      displayName,
      body: "Manual chat"
    });
    expect(publicMessage({ ...source, kind: "roll", body: "2d6 → 8", detail: "[4, 4]" })).toMatchObject({
      displayName,
      body: "2d6 → 8",
      detail: "[4, 4]"
    });
    expect(
      privateRollMessage({
        ...source,
        expression: "2d6",
        result: JSON.stringify({ total: 8, detail: "[4, 4]", visibility: "invisible" })
      })
    ).toMatchObject({ displayName, body: "2d6 → 8", detail: "[4, 4]", private: true, rollVisibility: "invisible" });
  }
  expect(
    one<{ active_character_id: number }>(
      "SELECT active_character_id FROM memberships WHERE account_id = 822 AND room_id = ?",
      coreRoom
    )?.active_character_id
  ).toBe(id);
});

it("uses the same admission-aware identity on every table-roll visibility route", async () => {
  const id = legacy({ power: 2, role: "role/armored" });
  const table = tablesForSystem(fixture.id)[0];
  expect(table).toBeDefined();
  for (const [room, displayName] of [
    [coreRoom, "context-gm"],
    [expandedRoom, "Travelling Hero (context-gm)"]
  ] as const) {
    // A persisted legacy binding can survive outside ordinary activation routes.
    db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 821 AND room_id = ?").run(id, room);
    for (const visibility of ["public", "private", "invisible", "reveal"]) {
      const result = await request(
        `/rooms/${room}/tables/roll`,
        "POST",
        { setId: `system:${fixture.id}`, tableId: table.id, visibility },
        821
      );
      expect(result.status).toBe(201);
      expect(result.data.message.displayName).toBe(displayName);
      expect(result.data.roll.tableId).toBe(table.id);
    }
  }
});

it("permits a compatible actor in encounters and rejects the same actor in a room missing its rules", async () => {
  const id = legacy({ power: 2, role: "role/armored" });
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 822 AND room_id = ?").run(
    id,
    expandedRoom
  );
  for (const [room, expected] of [
    [coreRoom, 404],
    [expandedRoom, 201]
  ]) {
    const encounter = Number(
      db.prepare("INSERT INTO encounters (room_id, name, created_by) VALUES (?, 'Context encounter', 821)").run(room)
        .lastInsertRowid
    );
    const result = await request(
      `/rooms/${room}/encounters/${encounter}/combatants`,
      "POST",
      { kind: "character", characterId: id },
      821
    );
    expect(result.status).toBe(expected);
  }
});

it("lets the GM move a player's token without rewriting the character or returning the whole encounter", async () => {
  const characterId = legacy({ power: 2, role: "role/armored" });
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE account_id = 822 AND room_id = ?").run(
    characterId,
    expandedRoom
  );
  const root = `/rooms/${expandedRoom}/encounters`;
  const created = await request(root, "POST", { name: "Player map placement" }, 821);
  const encounter = `${root}/${created.data.encounter.id}`;
  const added = await request(encounter + "/combatants", "POST", { kind: "character", characterId }, 821);
  expect(added.status).toBe(201);
  const [pc] = added.data.encounter.combatants;
  const before = row(characterId);
  for (const mapPosition of [{ x: 0.4, y: 0.6 }, { x: 0.3, y: 0.8 }, null]) {
    const response = await fetch(origin + encounter + "/combatants/" + pc.id, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "test-account": "821", Prefer: "return=minimal" },
      body: JSON.stringify({ mapPosition })
    });
    expect(response.status).toBe(204);
    const saved = await request(encounter, "GET", undefined, 821);
    expect(saved.data.encounter.combatants[0].mapPosition).toEqual(mapPosition);
  }
  expect(row(characterId)).toEqual(before);
});

it("places a new NPC on the map when the opposing side has a system-specific id", async () => {
  registerSystem({
    ...fixture,
    initiative: {
      ...fixture.initiative,
      sides: [
        { id: "party", label: "Party" },
        { id: "opponents", label: "Opponents" }
      ]
    }
  });
  try {
    const root = `/rooms/${coreRoom}/encounters`;
    const created = await request(root, "POST", { name: "Map placement" }, 821);
    const encounter = `${root}/${created.data.encounter.id}`;
    const added = await request(encounter + "/combatants", "POST", { kind: "npc", newNpc: { name: "Guard" } }, 821);
    expect(added.status).toBe(201);
    const [npc] = added.data.encounter.combatants;
    expect(npc.side).toBe("opponents");
    const mapPosition = { x: 0.4, y: 0.6 };
    const placed = await request(encounter + "/combatants/" + npc.id, "PATCH", { mapPosition }, 821);
    expect(placed.status).toBe(200);
    const saved = await request(encounter, "GET", undefined, 821);
    expect(saved.data.encounter.combatants[0].mapPosition).toEqual(mapPosition);
  } finally {
    registerSystem(fixture);
  }
});

it("uses current character admission when queued initiative evaluates", async () => {
  const id = legacy({ role: "role/agent", dexModifier: 20 });
  const root = `/rooms/${coreRoom}/encounters`;
  const created = await request(root, "POST", { name: "Queued initiative" }, 821);
  expect(created.status).toBe(201);
  const encounter = `${root}/${created.data.encounter.id}`;
  expect((await request(encounter + "/combatants", "POST", { kind: "character", characterId: id }, 821)).status).toBe(
    201
  );

  const roll = () => request(encounter + "/roll-initiative", "POST", {}, 821);
  const initial = await roll();
  expect(initial.status).toBe(200);
  expect(
    initial.data.encounter.sides.find((side: { side: string }) => side.side === "party").initiative
  ).toBeGreaterThan(20);

  const queuedRoll = vi.spyOn(roomDice, "withRoomDice").mockImplementationOnce(async (_room, _account, evaluate) => {
    evaluate();
    db.prepare("UPDATE characters SET sheet_json = ? WHERE id = ?").run(
      JSON.stringify({ role: "role/armored", power: 2, dexModifier: 20 }),
      id
    );
    return evaluate();
  });
  try {
    expect((await roll()).status).toBe(409);
  } finally {
    queuedRoll.mockRestore();
  }
  expect((await request(encounter, "GET", undefined, 821)).data.encounter.sides).toEqual(initial.data.encounter.sides);
  const current = await roll();
  expect(current.status).toBe(200);
  expect(current.data.encounter.combatants).toEqual([]);
  expect(
    current.data.encounter.sides.find((side: { side: string }) => side.side === "party").initiative
  ).toBeLessThanOrEqual(6);
});

it("refuses unknown options and dependencies without implicitly enabling a book", () => {
  expect(() => resolveCharacterContext(fixture, undefined, { role: "unknown" })).toThrow(/not a declared/);
  expect(() =>
    resolveCharacterContext(fixture, undefined, {}, { profile: "core", modules: ["unknown"], resolutions: {} })
  ).toThrow(/Unknown character dependency/);
});
