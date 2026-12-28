import http from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { GameSystem, SystemConfiguration } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { registerSystem } from "./systems.js";
import { refuseUninstallableBundle } from "./system-install.js";
import { createRoom } from "./rooms.js";
import { characterRouter, type CharacterRow, updateCharacter } from "./characters.js";
import { characterLinkRouter } from "./character-link-routes.js";
import { managementRouter } from "./management.js";
import { characterAdmission } from "./character-context.js";
import { characterLink, characterSheet } from "./character-links.js";
import { roomSystemConfiguration, setRoomSystemConfiguration } from "./system-composition.js";

const system: GameSystem = structuredClone(installToybox());
it("preserves a legacy trade-good stack and upgrades only the occupation dagger", () => {
  const id = "occupation-fixture";
  registerSystem({
    ...system,
    id,
    dccAdvancement: { play: { occupationDamage: { dagger: "1d4/1d10" } } } as unknown as GameSystem["dccAdvancement"]
  });
  const sheet = characterSheet({
    id: -1,
    system: id,
    sheet_json: JSON.stringify({
      tradeGood: "Rope",
      equipment: "Rope × 2",
      trainedWeapon: "Razor (as dagger, 1d4)",
      weapons: "Razor (as dagger, 1d4) × 2\nRazor (as dagger, 1d8)"
    })
  });
  expect(sheet.equipment).toBe("Rope × 2");
  expect(sheet.dccTradeGoodIssued).toBe(true);
  expect(sheet.trainedWeapon).toBe("Razor (as dagger)");
  expect(sheet.weapons).toBe("Razor (as dagger, 1d4/1d10) × 2\nRazor (as dagger, 1d8)");
});
system.warningRules = [];
system.characterSheet = {
  sections: [
    {
      id: "profile",
      label: "Profile",
      fields: [
        { key: "experiences", label: "Experiences", kind: "entries" },
        { key: "strength", label: "Strength", kind: "number", defaultValue: 2 }
      ]
    }
  ],
  lists: []
};
system.composition = {
  defaultBase: "first",
  bases: [
    { id: "first", label: "First", modules: ["first"] },
    {
      id: "second",
      label: "Second",
      modules: ["second"],
      characterRequires: ["other-mechanics"],
      characterSheet: {
        sections: [
          {
            id: "profile",
            label: "Profile",
            fields: [
              system.characterSheet.sections[0].fields[0],
              { key: "power", label: "Power", kind: "number", defaultValue: 5 }
            ]
          }
        ],
        lists: []
      }
    }
  ],
  modules: [
    { id: "first", label: "First", kind: "base", requires: [], contentModules: [] },
    { id: "second", label: "Second", kind: "base", requires: [], contentModules: [] },
    { id: "other-mechanics", label: "Other mechanics", kind: "mechanic", requires: [], contentModules: [] },
    { id: "crossover", label: "Crossover", kind: "crossover", requires: [], contentModules: [] }
  ],
  mechanicVariants: [
    {
      mechanic: "experience-view",
      variant: "hidden",
      requires: ["other-mechanics"],
      characterSheet: { removeFields: ["experiences"] }
    },
    {
      mechanic: "virtual-lives",
      variant: "one",
      requires: ["crossover"],
      characterSheet: {
        sections: [
          {
            id: "virtual-life",
            label: "Virtual Life",
            fields: [{ key: "lives", label: "Lives", kind: "number", defaultValue: 1 }]
          }
        ]
      }
    },
    {
      mechanic: "virtual-lives",
      variant: "three",
      requires: ["crossover"],
      characterSheet: {
        sections: [
          {
            id: "virtual-life",
            label: "Virtual Life",
            fields: [{ key: "lives", label: "Lives", kind: "number", defaultValue: 3 }]
          }
        ]
      }
    }
  ],
  modes: [
    {
      id: "online",
      label: "Online",
      moduleId: "crossover",
      default: "stuck",
      choices: [
        { id: "stuck", label: "Stuck", characterResolutions: { "virtual-lives": "three" } },
        {
          id: "in-and-out",
          label: "In and Out",
          characterLink: {
            label: "Virtual avatar",
            sharedFields: ["experiences"],
            characterResolutions: { "virtual-lives": "one" }
          }
        }
      ]
    }
  ]
};
registerSystem(system);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (831, 'links-gm', '', 'gm'), (832, 'links-owner', '', 'player'), (833, 'links-other', '', 'player')"
).run();
const app = express()
  .use(express.json())
  .use((req: AuthedRequest, _res, next) => {
    const id = Number(req.headers["test-account"] ?? 832);
    req.account = { id, username: `links-${id}`, isAdmin: false, role: id === 831 ? "gm" : "player" };
    next();
  })
  .use(characterRouter)
  .use(characterLinkRouter)
  .use(managementRouter);
const server = http.createServer(app);
let origin: string, roomId: number, plainRoom: number, stuckRoom: number;
const configuration = (value = "in-and-out"): SystemConfiguration => ({
  base: "first",
  modules: ["crossover", "other-mechanics"],
  resolutions: {},
  modes: { online: value }
});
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
  roomId = createRoom({
    name: "In and Out",
    system: system.id,
    theme: "used",
    gmAccountId: 831,
    configuration: configuration()
  });
  plainRoom = createRoom({ name: "Plain", system: system.id, theme: "used", gmAccountId: 831 });
  stuckRoom = createRoom({
    name: "Stuck",
    system: system.id,
    theme: "used",
    gmAccountId: 831,
    configuration: configuration("stuck")
  });
  db.prepare("UPDATE rooms SET show_other_room_characters = 1 WHERE id IN (?, ?)").run(plainRoom, stuckRoom);
  for (const room of [roomId, plainRoom, stuckRoom])
    for (const id of [832, 833])
      db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'player')").run(room, id);
});
const experiences = [{ id: "memory-1", name: "Escape", text: "We escaped together" }];
function row(id: number) {
  return one<CharacterRow>("SELECT c.*, NULL AS owner_username FROM characters c WHERE id = ?", id)!;
}
async function request(route: string, method = "GET", body?: unknown, account = 832) {
  const response = await fetch(origin + route, {
    method,
    headers: { "Content-Type": "application/json", "test-account": String(account) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
}
async function createPair(unassigned = false) {
  const real = await request(
    `/rooms/${roomId}/characters`,
    "POST",
    { name: "Real Hero", unassigned, sheet: { experiences, strength: 3 } },
    unassigned ? 831 : 832
  );
  expect(real.status).toBe(201);
  const linked = await request(
    `/rooms/${roomId}/characters/${real.data.character.id}/linked-character`,
    "POST",
    { modeId: "online", name: "Virtual Hero", sheet: { strength: 9, privateNote: "Virtual only" } },
    unassigned ? 831 : 832
  );
  expect(linked.status).toBe(201);
  return { real: linked.data.character as { id: number }, avatar: linked.data.linkedCharacter as { id: number } };
}

it("removes module-dependent avatars from the room and preserves the player-owned sheets", async () => {
  const owned = await createPair();
  const pooled = await createPair(true);
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = 832").run(
    owned.avatar.id,
    roomId
  );
  db.prepare("UPDATE rooms SET archived = 1 WHERE id = ?").run(roomId);
  setRoomSystemConfiguration(roomId, { base: "first", modules: [], resolutions: {} }, 0, true);
  expect(one("SELECT active_character_id FROM memberships WHERE room_id = ? AND account_id = 832", roomId)).toEqual({
    active_character_id: null
  });
  expect(row(owned.avatar.id)).toBeDefined();
  expect(row(owned.real.id)).toBeDefined();
  expect(row(pooled.avatar.id)).toBeUndefined();
  expect(characterLink(pooled.real.id)).toBeUndefined();
  expect(characterSheet(row(pooled.real.id))).toMatchObject({ experiences, strength: 3 });
});

it("validates shared declarations and permanently records an enabled play-mode choice", () => {
  refuseUninstallableBundle({ system });
  const broken = structuredClone(system);
  broken.composition!.modes![0].choices[1].characterLink!.sharedFields = ["missing"];
  expect(() => refuseUninstallableBundle({ system: broken })).toThrow(/Shared field/);
  expect(roomSystemConfiguration(roomId)?.resolved.configuration.modes).toEqual({ online: "in-and-out" });
  expect(() => setRoomSystemConfiguration(roomId, configuration("stuck"), 0)).toThrow(/mode.*locked/);
  expect(() =>
    setRoomSystemConfiguration(
      plainRoom,
      { base: "first", modules: [], resolutions: {}, modes: { online: "in-and-out" } },
      0
    )
  ).toThrow(/not enabled/);
});

it("creates independent sheets with exactly one canonical Experiences record", async () => {
  const pair = await createPair();
  const link = characterLink(pair.real.id)!;
  expect(characterLink(pair.avatar.id)?.id).toBe(link.id);
  expect(JSON.parse(link.shared_json)).toEqual({ experiences });
  for (const id of [pair.real.id, pair.avatar.id])
    expect(JSON.parse(row(id).sheet_json)).not.toHaveProperty("experiences");
  expect(characterSheet(row(pair.real.id))).toEqual({ strength: 3, experiences });
  expect(characterSheet(row(pair.avatar.id))).toEqual({
    strength: 9,
    lives: 1,
    privateNote: "Virtual only",
    experiences
  });
  expect(row(pair.real.id).owner_account_id).toBe(row(pair.avatar.id).owner_account_id);
  const roster = await request(`/rooms/${roomId}/characters`);
  expect(roster.data.characters.find((actor: { id: number }) => actor.id === pair.avatar.id).link).toMatchObject({
    side: "avatar",
    counterpartId: pair.real.id,
    sharedFields: ["experiences"]
  });
});

it("merges GM field edits into the shared record without changing either local sheet", async () => {
  const pair = await createPair();
  const path = `/rooms/${roomId}/characters/${pair.avatar.id}/fields`;
  expect((await request(path, "PATCH", { experiences: [] })).status).toBe(404);
  expect((await request(path, "PATCH", { experiences: [] }, 831)).status).toBe(200);
  expect(characterSheet(row(pair.real.id))).toEqual({ experiences: [], strength: 3 });
  expect(characterSheet(row(pair.avatar.id))).toMatchObject({ experiences: [], strength: 9 });
});

it("updates shared data from either sheet while retaining distinct names and stats", async () => {
  const pair = await createPair();
  const updated = [...experiences, { id: "memory-2", name: "Discovery", text: "Found the key" }];
  expect(
    (
      await request(`/rooms/${roomId}/characters/${pair.avatar.id}`, "PATCH", {
        sheet: { experiences: updated, strength: 10 },
        expectedSharedFields: { experiences }
      })
    ).status
  ).toBe(200);
  expect(characterSheet(row(pair.real.id))).toEqual({ experiences: updated, strength: 3 });
  expect(characterSheet(row(pair.avatar.id))).toEqual({ experiences: updated, strength: 10 });
  expect(
    (
      await request(`/rooms/${roomId}/characters/${pair.real.id}`, "PATCH", {
        sheet: { experiences: [], strength: 4 },
        expectedSharedFields: { experiences: updated }
      })
    ).status
  ).toBe(200);
  expect(characterSheet(row(pair.avatar.id)).experiences).toEqual([]);
  expect(row(pair.avatar.id).name).toBe("Virtual Hero");
});

it("allows different profiles and stats on the two sheets", async () => {
  const real = await request(`/rooms/${roomId}/characters`, "POST", {
    name: "Original",
    sheet: { experiences, strength: 4 }
  });
  const linked = await request(`/rooms/${roomId}/characters/${real.data.character.id}/linked-character`, "POST", {
    name: "Different avatar",
    modeId: "online",
    ruleContext: { profile: "second", modules: [], resolutions: {} }
  });
  expect(linked.status).toBe(201);
  expect(linked.data.linkedCharacter.sheet).toEqual({ experiences, power: 5, lives: 1 });
  expect(characterSheet(row(real.data.character.id))).toEqual({ experiences, strength: 4 });
});

it("keeps the avatar mechanic fixed while allowing ordinary profile and manual value edits", async () => {
  const { avatar, real } = await createPair();
  const path = `/rooms/${roomId}/characters/${avatar.id}`;
  const before = row(avatar.id);
  const expectedRuleContext = JSON.parse(before.rule_context_json!);
  const incompatible = await request(path, "PATCH", {
    ruleContext: { ...expectedRuleContext, resolutions: { "virtual-lives": "three" } },
    expectedRuleContext
  });
  expect(incompatible.status).toBe(409);
  expect(row(avatar.id).rule_context_json).toBe(before.rule_context_json);

  const changed = await request(path, "PATCH", {
    ruleContext: { profile: "second", modules: [], resolutions: {} },
    expectedRuleContext
  });
  expect(changed.status).toBe(200);
  expect(changed.data.character).toMatchObject({
    ruleContext: { profile: "second", modules: ["crossover"], resolutions: { "virtual-lives": "one" } },
    lockedResolutions: { "virtual-lives": "one" },
    sheet: { lives: 1, experiences }
  });
  expect(
    (
      await request(path, "PATCH", {
        sheet: { ...changed.data.character.sheet, lives: 0 },
        expectedSharedFields: { experiences }
      })
    ).status
  ).toBe(200);
  expect(characterSheet(row(avatar.id)).lives).toBe(0);
  expect(characterSheet(row(real.id)).lives).toBeUndefined();
});

it("refuses rule changes that would hide the shared field on either linked sheet", async () => {
  const { real, avatar } = await createPair();
  for (const { id } of [real, avatar]) {
    const before = row(id);
    const expectedRuleContext = JSON.parse(before.rule_context_json!);
    const response = await request(`/rooms/${roomId}/characters/${id}`, "PATCH", {
      ruleContext: {
        ...expectedRuleContext,
        resolutions: { ...expectedRuleContext.resolutions, "experience-view": "hidden" }
      },
      expectedRuleContext
    });
    expect(response).toMatchObject({ status: 409, data: { error: expect.stringContaining("experiences") } });
    expect(row(id)).toEqual(before);
    expect(characterSheet(row(id)).experiences).toEqual(experiences);
  }
});

it("refuses to link a character whose effective sheet hides the shared field", async () => {
  const created = await request(`/rooms/${roomId}/characters`, "POST", {
    name: "Hidden field",
    sheet: { experiences },
    ruleContext: { profile: "first", modules: [], resolutions: { "experience-view": "hidden" } }
  });
  expect(created.status).toBe(201);
  const id = created.data.character.id;
  const before = row(id);
  const response = await request(`/rooms/${roomId}/characters/${id}/linked-character`, "POST", {
    modeId: "online",
    name: "Avatar"
  });
  expect(response).toMatchObject({ status: 409, data: { error: expect.stringContaining("experiences") } });
  expect(row(id)).toEqual(before);
  expect(characterLink(id)).toBeUndefined();
});

it("does not let a stale full-sheet save undo the other sheet's Experiences", async () => {
  const pair = await createPair();
  const next = [{ id: "new", name: "New", text: "Changed from real world" }];
  expect(
    updateCharacter(832, roomId, pair.real.id, {
      sheetPatch: { experiences: next },
      expectedSharedFields: { experiences }
    })
  ).not.toHaveProperty("error");
  expect(
    updateCharacter(832, roomId, pair.avatar.id, {
      sheet: { experiences, strength: 12 },
      expectedSharedFields: { experiences }
    })
  ).not.toHaveProperty("error");
  expect(characterSheet(row(pair.avatar.id))).toEqual({ experiences: next, strength: 12 });
  const conflict = updateCharacter(832, roomId, pair.avatar.id, {
    name: "Should not save",
    sheet: { experiences: [], strength: 99 },
    expectedSharedFields: { experiences }
  });
  expect(conflict).toMatchObject({ status: 409 });
  expect(row(pair.avatar.id).name).toBe("Virtual Hero");
  expect(characterSheet(row(pair.avatar.id)).strength).toBe(12);
});

it("requires an expected shared value for edits and rolls back both records on a failed shared write", async () => {
  const pair = await createPair();
  expect(updateCharacter(832, roomId, pair.real.id, { sheetPatch: { experiences: [] } })).toMatchObject({
    status: 409
  });
  db.exec(
    "CREATE TEMP TRIGGER refuse_shared_save BEFORE UPDATE ON character_links BEGIN SELECT RAISE(ABORT, 'test failure'); END"
  );
  try {
    expect(() =>
      updateCharacter(832, roomId, pair.real.id, {
        name: "Not saved",
        sheetPatch: { experiences: [], strength: 99 },
        expectedSharedFields: { experiences }
      })
    ).toThrow(/test failure/);
  } finally {
    db.exec("DROP TRIGGER refuse_shared_save");
  }
  expect(row(pair.real.id).name).toBe("Real Hero");
  expect(characterSheet(row(pair.real.id))).toEqual({ experiences, strength: 3 });
});

it("keeps real-world admission independent and requires the enabled mode for avatars", async () => {
  const pair = await createPair();
  expect(characterAdmission(row(pair.real.id), plainRoom).allowed).toBe(true);
  expect(characterAdmission(row(pair.avatar.id), plainRoom).allowed).toBe(false);
  expect(characterAdmission(row(pair.avatar.id), stuckRoom).allowed).toBe(false);
  expect(characterAdmission(row(pair.avatar.id), roomId).allowed).toBe(true);
  expect((await request(`/rooms/${stuckRoom}/active-character`, "PATCH", { characterId: pair.avatar.id })).status).toBe(
    409
  );
});

it("rejects unavailable modes, other players and a second link without creating extra sheets", async () => {
  const pair = await createPair();
  const body = { modeId: "online", name: "Another avatar" };
  expect((await request(`/rooms/${roomId}/characters/${pair.real.id}/linked-character`, "POST", body)).status).toBe(
    409
  );
  expect(
    (await request(`/rooms/${roomId}/characters/${pair.real.id}/linked-character`, "POST", body, 833)).status
  ).toBe(404);
  const ordinary = await request(`/rooms/${stuckRoom}/characters`, "POST", { name: "Ordinary" });
  expect(ordinary.data.character.sheet.lives).toBe(3);
  expect(
    (await request(`/rooms/${stuckRoom}/characters/${ordinary.data.character.id}/linked-character`, "POST", body))
      .status
  ).toBe(409);
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM characters")?.count).toBe(3);
});

it("refuses ownership changes and deletion if a linked sheet belongs to another room", async () => {
  const pair = await createPair();
  db.prepare("UPDATE characters SET pool_room_id = ? WHERE id = ?").run(plainRoom, pair.avatar.id);
  const url = `/rooms/${roomId}/characters/${pair.real.id}`;
  expect((await request(url + "/unassign", "POST", {}, 831)).status).toBe(403);
  expect((await request(url, "DELETE", { confirmation: "DELETE" }, 831)).status).toBe(403);
  expect(row(pair.real.id).owner_account_id).toBe(832);
  expect(row(pair.avatar.id).pool_room_id).toBe(plainRoom);
  expect(characterLink(pair.real.id)?.avatar_character_id).toBe(pair.avatar.id);
});

it("claims and unassigns both sheets together while allowing separate active identities", async () => {
  const pair = await createPair(true);
  expect((await request(`/rooms/${roomId}/characters/${pair.avatar.id}/claim`, "POST", {})).status).toBe(200);
  for (const id of [pair.real.id, pair.avatar.id]) expect(row(id).owner_account_id).toBe(832);
  expect((await request(`/rooms/${roomId}/active-character`, "PATCH", { characterId: pair.real.id })).status).toBe(200);
  expect((await request(`/rooms/${roomId}/characters/${pair.real.id}/unassign`, "POST", {}, 831)).status).toBe(200);
  for (const id of [pair.real.id, pair.avatar.id])
    expect(row(id)).toMatchObject({ owner_account_id: null, pool_room_id: roomId });
  expect(
    one<{ active_character_id: number | null }>(
      "SELECT active_character_id FROM memberships WHERE room_id = ? AND account_id = 832",
      roomId
    )?.active_character_id
  ).toBeNull();
});

it("moves linked ownership together and refuses an incompatible room assignment", async () => {
  const pair = await createPair();
  expect(
    (await request(`/management/characters/${pair.avatar.id}`, "PATCH", { ownerAccountId: 833 }, 831)).status
  ).toBe(200);
  for (const id of [pair.real.id, pair.avatar.id]) expect(row(id).owner_account_id).toBe(833);
  expect(
    (await request(`/rooms/${roomId}/characters/${pair.real.id}`, "PATCH", { name: "No longer mine" })).status
  ).toBe(404);
  expect(
    (await request(`/management/characters/${pair.real.id}`, "PATCH", { ownerAccountId: null, roomId: plainRoom }, 831))
      .status
  ).toBe(409);
  for (const id of [pair.real.id, pair.avatar.id]) expect(row(id).owner_account_id).toBe(833);
});

it.each(["real", "avatar"] as const)(
  "keeps shared Experiences on the surviving sheet when deleting the %s",
  async (side) => {
    const pair = await createPair();
    const deleted = pair[side].id,
      survivor = pair[side === "real" ? "avatar" : "real"].id;
    const url = `/rooms/${roomId}/characters/${deleted}`;
    expect((await request(url, "DELETE", { confirmation: "DELETE" })).status).toBe(403);
    expect((await request(url, "DELETE", {}, 831)).status).toBe(400);
    expect((await request(url, "DELETE", { confirmation: "delete" }, 831)).status).toBe(400);
    expect((await request(url, "DELETE", { confirmation: "DELETE" }, 831)).status).toBe(204);
    expect(characterLink(survivor)).toBeUndefined();
    expect(JSON.parse(row(survivor).sheet_json).experiences).toEqual(experiences);
  }
);

it("reserves a shared class once across both linked identities", async () => {
  const pair = await createPair();
  const modified = structuredClone(system);
  modified.classReservation = { field: "job", label: "Job", values: ["Pilot"] };
  modified.characterSheet = {
    ...modified.characterSheet,
    sections: [
      ...modified.characterSheet.sections,
      { id: "jobs", label: "Jobs", fields: [{ key: "job", label: "Job", kind: "text" }] }
    ]
  };
  registerSystem(modified);
  try {
    db.prepare("UPDATE character_links SET shared_fields_json=?, shared_json=? WHERE real_character_id=?").run(
      JSON.stringify(["experiences", "job"]),
      JSON.stringify({ experiences, job: "Pilot" }),
      pair.real.id
    );
    const path = "/rooms/" + roomId + "/characters";
    for (const id of [pair.real.id, pair.avatar.id]) {
      expect((await request(path + "?reservedFor=" + id)).data.occupied).toEqual([]);
    }
    const duplicate = await request(path, "POST", { name: "Other", sheet: { job: "Pilot" } }, 833);
    expect(duplicate.status).toBe(409);
  } finally {
    registerSystem(system);
  }
});
