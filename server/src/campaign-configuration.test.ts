import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { strToU8, unzipSync, zipSync } from "fflate";
import type { SystemConfiguration } from "@devils-toys/shared";
import { config } from "./config.js";
import { db, one } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { registerSystem } from "./systems.js";
import { createRoom } from "./rooms.js";
import { campaignRouter, campaignPreview } from "./campaign-routes.js";
import { groupRouter } from "./group.js";
import { mediaRouter } from "./media.js";
import { wikiRouter } from "./wiki.js";
import { exportRoomCampaign } from "./campaign-export.js";
import { stageCampaignArchive } from "./campaign-staging.js";
import { applyCampaign } from "./campaign-apply.js";
import * as realtime from "./realtime.js";
import { configurationForCampaignRoom } from "./campaign-configuration.js";
import { roomSystemConfiguration, setRoomSystemConfiguration } from "./system-composition.js";
import type { AuthedRequest } from "./auth.js";

const system = structuredClone(installToybox());
system.composition = {
  defaultBase: "core",
  bases: [
    { id: "core", label: "Core", modules: ["core"] },
    { id: "adventure", label: "Adventure", modules: ["adventure"] },
    { id: "super", label: "Super", modules: ["super"] }
  ],
  modules: [
    {
      id: "core",
      label: "Core",
      kind: "base",
      requires: [],
      contentModules: [],
      mechanics: [{ id: "recovery", variant: "adrenaline", scope: "room" }]
    },
    {
      id: "adventure",
      label: "Adventure",
      kind: "base",
      requires: [],
      contentModules: [],
      mechanics: [{ id: "recovery", variant: "luck", scope: "room" }]
    },
    {
      id: "super",
      label: "Super",
      kind: "base",
      requires: [],
      contentModules: [],
      mechanics: [{ id: "recovery", variant: "power", scope: "room" }]
    },
    {
      id: "powers",
      label: "Powers",
      kind: "book",
      requires: [],
      contentModules: [],
      mechanics: [{ id: "recovery", variant: "power", scope: "room" }]
    },
    ...["first-flick", "second-flick"].map((id) => ({
      id,
      label: id,
      kind: "flick" as const,
      requires: [],
      contentModules: []
    })),
    ...["first-book", "second-book"].map((id) => ({
      id,
      label: id,
      kind: "book" as const,
      requires: [],
      contentModules: []
    })),
    { id: "crossover", label: "Online", kind: "crossover", requires: [], contentModules: [] }
  ],
  modes: [
    {
      id: "online",
      label: "Online",
      moduleId: "crossover",
      default: "stuck",
      choices: [
        { id: "stuck", label: "Stuck" },
        { id: "in-and-out", label: "In and Out" }
      ]
    }
  ]
};
const adventureSheet = structuredClone(system.characterSheet);
system.composition.modules.find((module) => module.id === "first-book")!.characterSheet = {
  lists: [{ ...system.characterSheet.lists[0], key: "bookGear", label: "Book gear" }]
};
adventureSheet.lists = [{ ...system.characterSheet.lists[0], key: "relics", label: "Relics" }];
system.composition.bases.find((base) => base.id === "adventure")!.characterSheet = adventureSheet;
registerSystem(system);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (841, 'campaign-gm', '', 'gm'), (842, 'campaign-player', '', 'player')"
).run();
const cfg = (
  modules: string[] = [],
  base = "core",
  resolutions: Record<string, string> = {},
  modes?: Record<string, string>
): SystemConfiguration => ({ base, modules, resolutions, ...(modes ? { modes } : {}) });
let roomId: number;
const app = express()
  .use(express.json())
  .use((req: AuthedRequest, _res, next) => {
    const id = Number(req.headers["test-account"] ?? 841);
    req.account = { id, username: `campaign-${id}`, isAdmin: false, role: id === 841 ? "gm" : "player" };
    next();
  })
  .use(campaignRouter)
  .use(groupRouter)
  .use(mediaRouter)
  .use(wikiRouter);
const server = http.createServer(app);
let origin: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});
beforeEach(() => {
  db.prepare("DELETE FROM rooms").run();
  roomId = createRoom({ name: "Destination", system: system.id, theme: "used", gmAccountId: 841 });
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 842, 'player')").run(roomId);
});
function bundle(configuration?: SystemConfiguration, version = 3, systemId = system.id) {
  return zipSync({
    "manifest.json": strToU8(
      JSON.stringify({
        app: "devils-toys-campaign",
        bundleVersion: version,
        campaignId: "rules-test",
        name: "Rules test",
        system: systemId
      })
    ),
    "room.json": strToU8(
      JSON.stringify({ name: "Campaign name", ...(configuration ? { systemConfiguration: configuration } : {}) })
    ),
    "references/welcome.md": strToU8("# Original QA notes\nNo published adventure content.\n")
  });
}
function stage(archive: Uint8Array) {
  const file = path.join(config.dataDir, `rules-${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(file, archive);
  return stageCampaignArchive(file, { roomId, accountId: 841, archiveName: "rules.devilcampaign.zip" });
}
function apply(archive: Uint8Array, takeRoomSettings = false) {
  const staged = stage(archive);
  return applyCampaign(staged.directory, staged.campaign, roomId, 841, { policy: "skip", takeRoomSettings });
}
async function upload(route: string, archive: Uint8Array, account = 841) {
  const body = new FormData();
  body.append("campaign", new Blob([new Uint8Array(archive)]), "rules.devilcampaign.zip");
  const response = await fetch(origin + route, { method: "POST", headers: { "test-account": String(account) }, body });
  return { status: response.status, data: await response.json() };
}

it("keeps existing books by default and rejects incompatible characters before any changes", async () => {
  const files = unzipSync(bundle(cfg(["first-book"])));
  files["characters/vale.json"] = strToU8(JSON.stringify({ name: "Vale" }));
  files["characters/ivy.json"] = strToU8(JSON.stringify({ name: "Ivy", sheet: { bookGear: ["Rope"] } }));
  const route = `/rooms/${roomId}/campaign`;
  const { data } = await upload(route + "/stage", zipSync(files));
  const submit = (action: string, selection: string[]) =>
    fetch(`${origin}${route}/${data.token}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection })
    });
  const before = roomSystemConfiguration(roomId)!;
  for (const action of ["review", "apply"]) {
    const blocked = await submit(action, ["characters/vale.json", "characters/ivy.json"]);
    expect(blocked.status).toBe(400);
    expect((await blocked.json()).error).toMatch(/ivy.json.*bookGear/);
  }
  expect(one("SELECT id FROM characters WHERE origin_room_id = ?", roomId)).toBeUndefined();
  const selection = ["characters/vale.json"];
  expect((await (await submit("review", selection)).json()).rules).toBeUndefined();
  expect((await submit("apply", selection)).status).toBe(200);
  expect(roomSystemConfiguration(roomId)!.revision).toBe(before.revision);
  expect(roomSystemConfiguration(roomId)!.resolved.moduleIds).not.toContain("first-book");
});

it("reviews and applies only selected entries, retaining earlier character imports and explicitly selected books", async () => {
  const files = unzipSync(bundle(cfg(["first-book"])));
  files["characters/vale.json"] = strToU8(JSON.stringify({ name: "Vale", sheet: { bookGear: ["Rope"] } }));
  files["characters/ivy.json"] = strToU8(JSON.stringify({ name: "Ivy" }));
  const archive = zipSync(files);
  const route = `/rooms/${roomId}/campaign`;
  const submit = (token: string, action: string, selection: string[], account = "841") =>
    fetch(`${origin}${route}/${token}/${action}`, {
      method: "POST",
      headers: { "test-account": account, "Content-Type": "application/json" },
      body: JSON.stringify({ selection, takeRoomSettings: true })
    });
  const first = await upload(route + "/stage", archive);
  const { token, parts } = first.data;
  expect(parts).toContainEqual({ id: "characters/vale.json", kind: "characters", label: "Vale" });
  const choice = ["characters/vale.json", "rules"];
  expect((await submit(token, "review", choice, "842")).status).toBe(403);
  for (const invalid of [[], ["missing"], [...choice, ...choice]]) {
    expect((await submit(token, "apply", invalid)).status).toBe(400);
  }
  const preview = await (await submit(token, "review", choice)).json();
  expect(preview.kinds).toEqual([{ kind: "characters", new: 1, conflict: 0 }]);
  expect(preview.bytes.incoming).toBe(0);
  expect(preview.required).toEqual([]);
  expect(preview.rules.additions).toEqual(["first-book"]);
  const count = () => one<{ n: number }>("SELECT COUNT(*) AS n FROM characters WHERE origin_room_id = ?", roomId)!.n;
  expect(count()).toBe(0);
  expect((await submit(token, "apply", choice)).status).toBe(200);
  expect(count()).toBe(1);
  expect(one("SELECT name FROM rooms WHERE id = ?", roomId)).toEqual({ name: "Destination" });
  expect(one("SELECT id FROM media WHERE room_id = ?", roomId)).toBeUndefined();
  expect(roomSystemConfiguration(roomId)!.resolved.moduleIds).toContain("first-book");
  const second = await upload(route + "/stage", archive);
  expect((await submit(second.data.token, "apply", ["characters/ivy.json"])).status).toBe(200);
  const third = await upload(route + "/stage", archive);
  expect(third.data.kinds).toContainEqual({ kind: "characters", new: 0, conflict: 0, preserved: 2 });
  expect((await submit(third.data.token, "apply", choice)).status).toBe(200);
  expect(count()).toBe(2);
});

it("imports a handout without applying an incompatible campaign base or changing the room", async () => {
  const route = `/rooms/${roomId}/campaign`;
  const { data } = await upload(route + "/stage", bundle(cfg([], "super")));
  expect(data.rules.error).toBeTruthy();
  for (const action of ["review", "apply"]) {
    const response = await fetch(`${origin}${route}/${data.token}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selection: ["references/welcome.md"] })
    });
    expect(response.status).toBe(200);
    const result = await response.json();
    if (action === "review") expect(result.rules).toBeUndefined();
    else expect(result.media.added).toBe(1);
  }
  expect(roomSystemConfiguration(roomId)!.resolved.configuration.base).toBe("core");
});

it.each(["core", "adventure", "super"])(
  "round-trips the %s base, selections, explicit mechanics and play mode through the new-room HTTP route",
  async (base) => {
    const recovery = base === "adventure" ? "luck" : base === "super" ? "power" : "adrenaline";
    const configuration = cfg(
      ["first-flick", "second-flick", "powers", "crossover"],
      base,
      { recovery },
      { online: "in-and-out" }
    );
    const source = createRoom({ name: "Source", system: system.id, theme: "used", gmAccountId: 841, configuration });
    const group = {
      notes: "Handwritten clue",
      bullet: true,
      "planB.bullet": "blade",
      "superheroes.teamwork": 3,
      "$director.need": 13,
      "$director.notes": "PRIVATE_IMPORTED_TARGET"
    };
    db.prepare("UPDATE room_state SET group_json = ? WHERE room_id = ?").run(JSON.stringify(group), source);
    const exported = exportRoomCampaign(source);
    const files = unzipSync(exported.archive);
    expect(JSON.parse(Buffer.from(files["manifest.json"]).toString()).bundleVersion).toBe(4);
    const expected = roomSystemConfiguration(source)!.resolved.configuration;
    expect(JSON.parse(Buffer.from(files["room.json"]).toString()).systemConfiguration).toEqual(expected);
    const result = await upload("/rooms/from-campaign", exported.archive);
    expect(result.status).toBe(201);
    expect(roomSystemConfiguration(result.data.room.id)?.resolved.configuration).toEqual(expected);
    expect(
      JSON.parse(
        one<{ group_json: string }>("SELECT group_json FROM room_state WHERE room_id = ?", result.data.room.id)!
          .group_json
      )
    ).toEqual(group);
    db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 842, 'player')").run(
      result.data.room.id
    );
    const gmView = await (
      await fetch(`${origin}/rooms/${result.data.room.id}/group`, { headers: { "test-account": "841" } })
    ).json();
    expect(gmView.state).toEqual(group);
    const playerView = await (
      await fetch(`${origin}/rooms/${result.data.room.id}/group`, { headers: { "test-account": "842" } })
    ).json();
    expect(playerView.state.notes).toBe("Handwritten clue");
    expect(JSON.stringify(playerView)).not.toContain("$director.");
    expect(JSON.stringify(playerView)).not.toContain("PRIVATE_IMPORTED_TARGET");
  }
);

it("imports shared group fields only with room settings, retaining other fields and invalidating stale group saves", () => {
  const existing = { local: "Retain", notes: "Old", bullet: false };
  db.prepare("UPDATE room_state SET group_json = ? WHERE room_id = ?").run(JSON.stringify(existing), roomId);
  const files = unzipSync(bundle(cfg()));
  const room = JSON.parse(Buffer.from(files["room.json"]).toString());
  room.groupState = { notes: "Imported", bullet: true };
  files["room.json"] = strToU8(JSON.stringify(room));
  const archive = zipSync(files);
  apply(archive, false);
  const read = () =>
    one<{ group_json: string; group_revision: number }>(
      "SELECT group_json, group_revision FROM room_state WHERE room_id = ?",
      roomId
    )!;
  expect(JSON.parse(read().group_json)).toEqual(existing);
  const revision = read().group_revision;
  apply(archive, true);
  expect(JSON.parse(read().group_json)).toEqual({ ...existing, ...room.groupState });
  expect(read().group_revision).toBe(revision + 1);
  apply(archive, true);
  expect(read().group_revision).toBe(revision + 1);
});

it("refreshes open group views after a campaign imports shared and Director fields", async () => {
  const files = unzipSync(bundle(cfg(), 4));
  const groupState = { notes: "Public clue", "$director.notes": "Director clue" };
  files["room.json"] = strToU8(JSON.stringify({ groupState }));
  const archive = zipSync(files);
  const route = `/rooms/${roomId}`;
  const confirm = async (takeRoomSettings: boolean, incoming = archive) => {
    const staged = await upload(`${route}/campaign/stage`, incoming);
    expect(staged.status).toBe(201);
    return fetch(`${origin}${route}/campaign/${staged.data.token}/apply`, {
      method: "POST",
      headers: { "test-account": "841", "Content-Type": "application/json" },
      body: JSON.stringify({ takeRoomSettings })
    });
  };
  const broadcast = vi.spyOn(realtime, "broadcastRoom");
  try {
    expect((await confirm(false)).status).toBe(200);
    expect(broadcast).not.toHaveBeenCalledWith(roomId, { type: "group-updated" });
    expect((await confirm(true)).status).toBe(200);
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "group-updated" });
    const read = async (account: string) => {
      const response = await fetch(`${origin}${route}/group`, { headers: { "test-account": account } });
      expect(response.status).toBe(200);
      return response.json();
    };
    expect((await read("841")).state).toEqual(groupState);
    expect((await read("842")).state).toEqual({ notes: "Public clue" });

    broadcast.mockClear();
    expect((await confirm(true)).status).toBe(200);
    expect(broadcast).not.toHaveBeenCalledWith(roomId, { type: "group-updated" });

    files["hirelings/helper.json"] = strToU8(JSON.stringify({ name: "Campaign helper" }));
    expect((await confirm(false, zipSync(files))).status).toBe(200);
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "group-updated" });
    expect((await read("842")).hirelings).toMatchObject([{ name: "Campaign helper" }]);
  } finally {
    broadcast.mockRestore();
  }
});

it("refreshes open NPC views when a campaign adds or updates an NPC", async () => {
  const files = unzipSync(bundle(cfg()));
  const route = `/rooms/${roomId}/campaign`;
  const confirm = async (notes: string, alreadyHere = false) => {
    files["npcs/contact.json"] = strToU8(JSON.stringify({ name: "Campaign contact", notes }));
    const staged = await upload(`${route}/stage`, zipSync(files));
    expect(staged.status).toBe(201);
    if (alreadyHere) expect(staged.data.kinds).toContainEqual({ kind: "npcs", new: 0, conflict: 1 });
    const response = await fetch(`${origin}${route}/${staged.data.token}/apply`, {
      method: "POST",
      headers: { "test-account": "841", "Content-Type": "application/json" },
      body: JSON.stringify({ policy: "skip" })
    });
    expect(response.status).toBe(200);
    return (await response.json()).npcs;
  };
  const broadcast = vi.spyOn(realtime, "broadcastRoom");
  try {
    expect(await confirm("First clue")).toMatchObject({ added: 1 });
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "npcs-updated" });

    broadcast.mockClear();
    expect(await confirm("Second clue")).toMatchObject({ replaced: 1 });
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "npcs-updated" });

    broadcast.mockClear();
    expect(await confirm("Second clue")).toMatchObject({ unchanged: 1 });
    expect(broadcast).not.toHaveBeenCalledWith(roomId, { type: "npcs-updated" });

    db.prepare("UPDATE custom_npcs SET name = ?, notes = ? WHERE room_id = ?").run(
      "Renamed contact",
      "Director edit",
      roomId
    );
    expect(await confirm("Third clue", true)).toMatchObject({ skipped: 1 });
    expect(broadcast).not.toHaveBeenCalledWith(roomId, { type: "npcs-updated" });
    expect(one("SELECT notes FROM custom_npcs WHERE room_id = ?", roomId)).toEqual({ notes: "Director edit" });
  } finally {
    broadcast.mockRestore();
  }
});

it("refreshes the open Wiki after imports and respects page visibility on reload", async () => {
  const files = unzipSync(bundle(cfg()));
  const route = `/rooms/${roomId}`;
  const confirm = async (wiki: { pages: number; folders: number }) => {
    const staged = await upload(`${route}/campaign/stage`, zipSync(files));
    expect(staged.status).toBe(201);
    expect(staged.data.wiki).toEqual(wiki);
    expect(staged.data.kinds.map((kind: { kind: string }) => kind.kind)).not.toContain("wiki folders");
    expect(staged.data.kinds.map((kind: { kind: string }) => kind.kind)).not.toContain("wiki pages");
    const response = await fetch(`${origin}${route}/campaign/${staged.data.token}/apply`, {
      method: "POST",
      headers: { "test-account": "841", "Content-Type": "application/json" },
      body: JSON.stringify({ policy: "skip" })
    });
    expect(response.status).toBe(200);
    return response.json();
  };
  const read = async (account: string, resource = "wiki") => {
    const response = await fetch(`${origin}${route}/${resource}`, { headers: { "test-account": account } });
    expect(response.status).toBe(200);
    return response.json();
  };
  const folders = [{ path: "notes", sortOrder: 0 }];
  const page = { file: "notes/clues/clue.md", title: "Campaign clue", visible: false, map: "maps/test.png" };
  files[page.map] = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aTHcAAAAASUVORK5CYII=",
    "base64"
  );
  const broadcast = vi.spyOn(realtime, "broadcastRoom");
  try {
    files["wiki/index.json"] = strToU8(JSON.stringify({ folders }));
    expect((await confirm({ pages: 0, folders: 1 })).wikiFoldersAdded).toBe(1);
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "wiki-updated" });
    expect((await read("841")).folders).toMatchObject([{ name: "notes" }]);
    expect((await read("842")).folders).toEqual([]);
    const map = one<{ id: number }>("SELECT id FROM media WHERE room_id = ? AND category = 'map'", roomId)!;
    db.prepare("UPDATE media SET visible = 1 WHERE id = ?").run(map.id);
    db.prepare("UPDATE room_state SET map_id = ? WHERE room_id = ?").run(map.id, roomId);

    broadcast.mockClear();
    files["wiki/notes/clues/clue.md"] = strToU8("An original test clue.");
    files["wiki/index.json"] = strToU8(JSON.stringify({ folders, files: [page] }));
    expect(await confirm({ pages: 1, folders: 2 })).toMatchObject({ wiki: { added: 1 }, wikiFoldersAdded: 1 });
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "wiki-updated" });
    expect((await read("841")).pages).toMatchObject([{ title: page.title }]);
    expect((await read("842")).pages).toEqual([]);
    expect((await read("841", "media")).map.legend).toMatchObject({ title: page.title });
    expect((await read("842", "media")).map.legend).toBeNull();

    broadcast.mockClear();
    files["wiki/index.json"] = strToU8(JSON.stringify({ folders, files: [{ ...page, visible: true }] }));
    expect(await confirm({ pages: 1, folders: 2 })).toMatchObject({ wiki: { replaced: 1 }, wikiFoldersAdded: 0 });
    expect(broadcast).toHaveBeenCalledWith(roomId, { type: "wiki-updated" });
    expect((await read("842")).pages).toMatchObject([{ title: page.title }]);
    expect((await read("842", "media")).map.legend).toMatchObject({ title: page.title });

    broadcast.mockClear();
    expect(await confirm({ pages: 1, folders: 2 })).toMatchObject({ wikiFoldersAdded: 0, wiki: { unchanged: 1 } });
    expect(broadcast).not.toHaveBeenCalledWith(roomId, { type: "wiki-updated" });
  } finally {
    broadcast.mockRestore();
  }
});

it.each([2, 3])("refuses shared group data outside its v3 concrete-system boundary (version %i)", (version) => {
  const files = unzipSync(bundle(undefined, version, version === 3 ? "*" : system.id));
  files["room.json"] = strToU8(JSON.stringify({ groupState: { notes: "Campaign" } }));
  expect(() => stage(zipSync(files))).toThrow(/groupState|game system/);
});

it.each([1, 2, 3])("refuses Director group values in downlevel campaign format %i before any import", (version) => {
  const files = unzipSync(bundle(cfg(), version));
  files["room.json"] = strToU8(JSON.stringify({ groupState: { "$director.need": 14, notes: "Public clue" } }));
  const before = one("SELECT group_json, group_revision FROM room_state WHERE room_id = ?", roomId);
  expect(() => stage(zipSync(files))).toThrow(/Director group values require campaign bundleVersion 4/);
  expect(one("SELECT group_json, group_revision FROM room_state WHERE room_id = ?", roomId)).toEqual(before);
});

it("rolls shared group changes back with the campaign and refuses an oversized merged record", () => {
  const local = { local: "x".repeat(130_000) };
  db.prepare("UPDATE room_state SET group_json = ? WHERE room_id = ?").run(JSON.stringify(local), roomId);
  const archive = (groupState: Record<string, unknown>) => {
    const files = unzipSync(bundle(cfg()));
    files["room.json"] = strToU8(JSON.stringify({ name: "Imported", groupState }));
    return zipSync(files);
  };
  const read = () =>
    one<{ group_json: string; group_revision: number }>(
      "SELECT group_json, group_revision FROM room_state WHERE room_id = ?",
      roomId
    )!;
  const before = read();
  expect(() => apply(archive({ imported: "y".repeat(130_000) }), true)).toThrow(/Group data is too large/);
  expect(read()).toEqual(before);
  db.exec(
    "CREATE TRIGGER reject_group_campaign BEFORE UPDATE OF name ON rooms BEGIN SELECT RAISE(ABORT, 'test group rollback'); END"
  );
  try {
    expect(() => apply(archive({ notes: "Imported clue" }), true)).toThrow(/test group rollback/);
    expect(read()).toEqual(before);
  } finally {
    db.exec("DROP TRIGGER reject_group_campaign");
  }
});

it("takes required rules while leaving optional name and appearance settings alone", () => {
  setRoomSystemConfiguration(roomId, cfg(["second-book"]), 0);
  const result = apply(bundle(cfg(["first-book"])));
  expect(result.room).toContain("required book configuration applied");
  expect(roomSystemConfiguration(roomId)?.resolved.configuration.modules).toEqual(["first-book", "second-book"]);
  expect(one<{ name: string }>("SELECT name FROM rooms WHERE id = ?", roomId)?.name).toBe("Destination");
  const revision = roomSystemConfiguration(roomId)?.revision;
  apply(bundle(cfg(["first-book"])));
  expect(roomSystemConfiguration(roomId)?.revision).toBe(revision);
});

it("imports gear against the selected base's lists", () => {
  roomId = createRoom({
    name: "Adventure target",
    system: system.id,
    theme: "used",
    gmAccountId: 841,
    configuration: cfg([], "adventure")
  });
  const archive = unzipSync(bundle(cfg(["first-book"], "adventure")));
  archive["items/index.json"] = strToU8(JSON.stringify({ added: [{ name: "Original QA relic", listKey: "relics" }] }));
  expect(apply(zipSync(archive)).items.added).toBe(1);
  expect(one("SELECT list_key FROM room_items WHERE room_id = ?", roomId)).toEqual({ list_key: "relics" });
});

it("previews permanent additions and refuses a conflicting locked base without importing any content", () => {
  const staged = stage(bundle(cfg(["first-book"])));
  expect(campaignPreview(staged.campaign, staged.record.token, roomId).rules).toMatchObject({
    base: "Core",
    additions: ["first-book"]
  });
  const conflicting = stage(bundle(cfg([], "adventure")));
  expect(campaignPreview(conflicting.campaign, conflicting.record.token, roomId).rules?.error).toMatch(
    /base profile is locked/
  );
  expect(() =>
    applyCampaign(conflicting.directory, conflicting.campaign, roomId, 841, { policy: "skip", takeRoomSettings: true })
  ).toThrow(/base profile is locked/);
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM media")?.count).toBe(0);
});

it("refuses incompatible mechanic and mode choices, including an incoming implicit mechanic", () => {
  setRoomSystemConfiguration(roomId, cfg(["powers"], "core", { recovery: "power" }), 0);
  expect(() => apply(bundle(cfg(["powers"], "core", { recovery: "adrenaline" })))).toThrow(/resolution.*locked/);
  expect(() => apply(bundle(cfg()))).toThrow(/campaign requires recovery: adrenaline/);
  setRoomSystemConfiguration(
    roomId,
    cfg(["powers", "crossover"], "core", { recovery: "power" }, { online: "in-and-out" }),
    1
  );
  expect(() => apply(bundle(cfg(["powers", "crossover"], "core", { recovery: "power" }, { online: "stuck" })))).toThrow(
    /mode.*locked/
  );
});

it("previews the default mode and preserves an existing mode lock through the import routes", async () => {
  setRoomSystemConfiguration(roomId, cfg(["crossover"], "core", {}, { online: "in-and-out" }), 0);
  const archive = bundle(cfg(["crossover", "first-book"]));
  const campaignPath = `/rooms/${roomId}/campaign`;
  const conflict = await upload(`${campaignPath}/stage`, archive);
  expect(conflict.status).toBe(201);
  expect(conflict.data.rules).toMatchObject({
    modes: { online: "stuck" },
    additions: [],
    error: expect.stringMatching(/mode.*locked/)
  });
  const headers = { "test-account": "841" };
  const refused = await fetch(`${origin}${campaignPath}/${conflict.data.token}/apply`, { method: "POST", headers });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toMatchObject({ error: expect.stringMatching(/mode.*locked/) });
  expect(roomSystemConfiguration(roomId)).toMatchObject({
    revision: 1,
    resolved: { configuration: cfg(["crossover"], "core", {}, { online: "in-and-out" }) }
  });
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM media")?.count).toBe(0);
  const retained = await fetch(`${origin}${campaignPath}/${conflict.data.token}`, { headers });
  expect(retained.status).toBe(200);

  const emptyRoom = createRoom({ name: "Compatible destination", system: system.id, theme: "used", gmAccountId: 841 });
  const compatiblePath = `/rooms/${emptyRoom}/campaign`;
  const compatible = await upload(`${compatiblePath}/stage`, archive);
  expect(compatible.status).toBe(201);
  expect(compatible.data.rules.modes).toEqual({ online: "stuck" });
  expect(compatible.data.rules.error).toBeUndefined();
  const applied = await fetch(`${origin}${compatiblePath}/${compatible.data.token}/apply`, { method: "POST", headers });
  expect(applied.status).toBe(200);
  expect(roomSystemConfiguration(emptyRoom)?.resolved.configuration).toEqual(
    cfg(["crossover", "first-book"], "core", {}, { online: "stuck" })
  );
});

it("revalidates a staged import after the room changes", () => {
  const staged = stage(bundle(cfg(["first-flick"])));
  expect(campaignPreview(staged.campaign, staged.record.token, roomId).rules?.error).toBeUndefined();
  setRoomSystemConfiguration(roomId, cfg(["second-flick"]), 0);
  expect(() =>
    applyCampaign(staged.directory, staged.campaign, roomId, 841, { policy: "skip", takeRoomSettings: false })
  ).toThrow(/crossover/);
  expect(roomSystemConfiguration(roomId)?.resolved.configuration.modules).toEqual(["second-flick"]);
  expect(fs.existsSync(path.join(staged.directory, "references/welcome.md"))).toBe(true);
});

it("rolls back book additions with a failed content import and restores its staged file", () => {
  const staged = stage(bundle(cfg(["first-book"])));
  db.exec(
    "CREATE TEMP TRIGGER refuse_campaign_media BEFORE INSERT ON media BEGIN SELECT RAISE(ABORT, 'test media failure'); END"
  );
  try {
    expect(() =>
      applyCampaign(staged.directory, staged.campaign, roomId, 841, { policy: "skip", takeRoomSettings: false })
    ).toThrow(/test media failure/);
  } finally {
    db.exec("DROP TRIGGER refuse_campaign_media");
  }
  expect(roomSystemConfiguration(roomId)?.resolved.configuration).toEqual(cfg());
  expect(roomSystemConfiguration(roomId)?.revision).toBe(0);
  expect(fs.existsSync(path.join(staged.directory, "references/welcome.md"))).toBe(true);
});

it.each([1, 2])(
  "continues reading version %s without configuration and refuses newer fields under the old version",
  (version) => {
    const legacy = stage(bundle(undefined, version));
    expect(configurationForCampaignRoom(legacy.campaign, system.id)).toBeUndefined();
    expect(() => stage(bundle(cfg(), version))).toThrow(/requires campaign bundleVersion 3/);
  }
);

it("refuses agnostic configuration, unknown fields and missing graph references", async () => {
  expect(() => stage(bundle(cfg(), 3, "*"))).toThrow(/must name its game system/);
  const archive = unzipSync(bundle(cfg()));
  archive["room.json"] = strToU8(JSON.stringify({ systemConfiguration: { ...cfg(), ignored: true } }));
  expect(() => stage(zipSync(archive))).toThrow(/room.json/);
  const before = one<{ count: number }>("SELECT COUNT(*) AS count FROM rooms")!.count;
  const invalid = await upload("/rooms/from-campaign", bundle(cfg(["missing-module"])));
  expect(invalid).toMatchObject({ status: 400, data: { error: expect.stringContaining("Unknown module") } });
  expect(one<{ count: number }>("SELECT COUNT(*) AS count FROM rooms")!.count).toBe(before);
});

it("does not let players create campaign rooms or stage rule changes", async () => {
  expect((await upload("/rooms/from-campaign", bundle(cfg()), 842)).status).toBe(403);
  expect((await upload(`/rooms/${roomId}/campaign/stage`, bundle(cfg(["first-book"])), 842)).status).toBe(403);
  expect(roomSystemConfiguration(roomId)?.resolved.configuration).toEqual(cfg());
});
