import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { beforeEach, beforeAll, afterAll, expect, it } from "vitest";
import { groupAssetSheet, startingGroupAssetSheet, type GroupAssetDefinition } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { config } from "./config.js";
import { installToybox, toyboxRepo } from "./test-fixture.js";
import { readSystemRepoDirectory } from "./system-repo.js";
import { writeSystemBundle, refuseUninstallableBundle } from "./system-install.js";
import { registerSystem } from "./systems.js";
import { createRoom } from "./rooms.js";
import { groupRouter } from "./group.js";
import { systemForRoom, setRoomSystemConfiguration } from "./system-composition.js";
import { renameSystem } from "./system-bundles.js";
import { strToU8, zipSync } from "fflate";
import { stageCampaignArchive } from "./campaign-staging.js";
import { applyCampaign } from "./campaign-apply.js";
import { digestOf } from "./campaign-ledger.js";
import { configurationForCampaignRoom } from "./campaign-configuration.js";
import { campaignPreview } from "./campaign-routes.js";

const basic = {
  sections: [
    {
      id: "vehicle",
      label: "Vehicle",
      fields: [
        { key: "speed", label: "Speed", kind: "number" as const },
        { key: "armor", label: "Armor", kind: "number" as const, defaultValue: 3 }
      ]
    }
  ],
  lists: []
};
const powered = {
  sections: [
    {
      id: "powered",
      label: "Powered",
      fields: [
        { key: "speed", label: "Driving bonus", kind: "number" as const },
        { key: "power", label: "Power", kind: "number" as const, defaultValue: 1 }
      ]
    }
  ],
  lists: []
};
const asset: GroupAssetDefinition = {
  kind: "vehicle",
  label: "Vehicles",
  singularLabel: "Vehicle",
  sheet: basic,
  defaultProfile: "basic",
  profiles: [
    { id: "basic", label: "Basic", requires: ["base"], sheet: basic },
    { id: "powered", label: "Powered", requires: ["addon"], sheet: powered }
  ]
};
const fixture = structuredClone(installToybox());
fixture.groupPage = { sections: [], groupAssets: [asset] };
fixture.composition = {
  defaultBase: "base",
  bases: [{ id: "base", label: "Base", modules: ["base"] }],
  modules: [
    {
      id: "base",
      label: "Base",
      kind: "base",
      requires: [],
      contentModules: fixture.contentModules.map((module) => module.id)
    },
    {
      id: "addon",
      label: "Addon",
      kind: "book",
      requires: [],
      contentModules: [],
      groupPage: {
        sections: [],
        groupAssets: [
          { kind: "companion", label: "Companions", singularLabel: "Companion", sheet: { sections: [], lists: [] } }
        ]
      }
    }
  ]
};
let room: number;
const app = express();
app.use(express.json());
app.use((req: AuthedRequest, _res, next) => {
  const id = Number(req.headers["test-account"]);
  if ([871, 872].includes(id))
    req.account = { id, username: "test", isAdmin: false, role: id === 871 ? "gm" : "player" };
  next();
});
app.use(groupRouter);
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
  writeSystemBundle({ ...readSystemRepoDirectory(toyboxRepo()), system: fixture });
  registerSystem(fixture);
  db.prepare("DELETE FROM rooms").run();
  db.prepare(
    "INSERT OR IGNORE INTO accounts (id, username, password_hash, account_role) VALUES (871, 'assets-gm', '', 'gm'), (872, 'assets-player', '', 'player')"
  ).run();
  room = createRoom({ name: "Assets", system: fixture.id, theme: "used", gmAccountId: 871 });
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 872, 'player')").run(room);
});
const request = (suffix = "", method = "GET", body?: unknown, account = 871) =>
  fetch(`${origin}/rooms/${room}/group${suffix}`, {
    method,
    headers: { "test-account": String(account), "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
const enable = () => setRoomSystemConfiguration(room, { base: "base", modules: ["addon"], resolutions: {} }, 0);

it("filters profiles/kinds by the room and seeds only universal defaults on explicit creation", async () => {
  const initial = await (await request()).json();
  expect(initial.definition.groupAssets[0].profiles.map((profile: { id: string }) => profile.id)).toEqual(["basic"]);
  expect((await request("/assets", "POST", { kind: "companion" })).status).toBe(404);
  expect((await request("/assets", "POST", { kind: "vehicle", sheet: { $profile: "powered" } })).status).toBe(400);
  const created = await (
    await request("/assets", "POST", { kind: "vehicle", name: "QA", sheet: { speed: 2, notes: "Manual" } })
  ).json();
  expect(created.asset).toMatchObject({
    kind: "vehicle",
    name: "QA",
    sheet: { $profile: "basic", armor: 3, speed: 2, notes: "Manual" }
  });
  expect(startingGroupAssetSheet(asset, { armor: 0, speed: "", $profile: "basic" })).toMatchObject({
    armor: 0,
    speed: ""
  });
});

it("purges disabled kinds and profiles only after confirmation", async () => {
  enable();
  for (const [name, kind, profile] of [
    ["ordinary", "vehicle", "basic"],
    ["powered", "vehicle", "powered"],
    ["companion", "companion", undefined]
  ]) {
    const result = await request("/assets", "POST", { name, kind, sheet: profile ? { $profile: profile } : {} });
    expect(result.status).toBe(201);
  }
  const base = { base: "base", modules: [], resolutions: {} };
  expect(() => setRoomSystemConfiguration(room, base, 1)).toThrow();
  expect(setRoomSystemConfiguration(room, base, 0, true)).toHaveProperty("status", 409);
  expect(setRoomSystemConfiguration(room, base, 1, true)).toHaveProperty("status", 409);
  db.prepare("UPDATE rooms SET archived = 1 WHERE id = ?").run(room);
  setRoomSystemConfiguration(room, base, 1, true);
  setRoomSystemConfiguration(room, { ...base, modules: ["addon"] }, 2);
  expect(db.prepare("SELECT name FROM group_assets WHERE room_id = ?").all(room)).toEqual([{ name: "ordinary" }]);
});
it("changes the profile without converting, reseeding or discarding manual values, and rejects stale saves", async () => {
  const created = await (
    await request("/assets", "POST", { kind: "vehicle", sheet: { speed: 4, armor: 1, note: "Preserve" } })
  ).json();
  enable();
  const sheet = { ...created.asset.sheet, $profile: "powered" };
  const response = await request(`/assets/${created.asset.id}`, "PATCH", { sheet, revision: created.asset.revision });
  expect(response.status).toBe(200);
  const updated = (await response.json()).asset;
  expect(updated.sheet).toEqual(sheet);
  expect(updated.sheet.power).toBeUndefined();
  expect(
    groupAssetSheet(systemForRoom(room).groupPage!.groupAssets![0], updated.sheet).sections[0].fields[0].label
  ).toBe("Driving bonus");
  expect(
    (await request(`/assets/${created.asset.id}`, "PATCH", { sheet: {}, revision: created.asset.revision })).status
  ).toBe(409);
});

it("keeps an asset visible when its saved profile falls back to the room default", async () => {
  const created = await (
    await request("/assets", "POST", {
      kind: "vehicle",
      sheet: { speed: 4, note: "Keep this value" }
    })
  ).json();
  const assetPath = `/assets/${created.asset.id}`;
  const sheet = { ...created.asset.sheet, $profile: null };
  expect((await request(assetPath, "PATCH", { sheet, revision: created.asset.revision })).status).toBe(200);
  for (const account of [871, 872]) {
    const read = await request("", "GET", undefined, account);
    expect((await read.json()).assets).toMatchObject([{ id: created.asset.id, sheet }]);
  }
  expect((await request(assetPath, "PATCH", { name: "Renamed without editing the sheet" })).status).toBe(200);
});

it.each([
  ["hidden", {}],
  ["vehicle", { $profile: "powered", speed: 7 }]
] as const)("keeps unavailable %s sheets and portraits inaccessible to both readers", async (kind, sheet) => {
  const uploads = path.join(config.dataDir, "uploads");
  fs.mkdirSync(uploads, { recursive: true });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yOZsAAAAASUVORK5CYII=",
    "base64"
  );
  fs.writeFileSync(path.join(uploads, "hidden-asset.png"), png);
  const hidden = Number(
    db
      .prepare(
        "INSERT INTO group_assets (room_id, kind, name, sheet_json, sort_order, portrait_stored_name) VALUES (?, ?, 'Hidden', ?, 93, 'hidden-asset.png')"
      )
      .run(room, kind, JSON.stringify(sheet)).lastInsertRowid
  );
  const visible = await (await request("/assets", "POST", { kind: "vehicle", name: "Visible" })).json();
  const read = await (await request("", "GET", undefined, 872)).json();
  expect(read.assets.map((entry: { name: string }) => entry.name)).toEqual(["Visible"]);
  expect((await (await request()).json()).assets.map((entry: { name: string }) => entry.name)).toEqual(["Visible"]);
  for (const method of ["PATCH", "DELETE"])
    expect((await request(`/assets/${hidden}`, method, method === "PATCH" ? { name: "No" } : undefined)).status).toBe(
      404
    );
  expect((await request(`/assets/${hidden}/image`, "GET", undefined, 872)).status).toBe(404);
  expect((await request(`/assets/${hidden}/image`, "DELETE")).status).toBe(404);
  const beforeFiles = fs.readdirSync(uploads).sort();
  const form = new FormData();
  form.append("file", new Blob([png], { type: "image/png" }), "new.png");
  expect(
    (
      await fetch(`${origin}/rooms/${room}/group/assets/${hidden}/image`, {
        method: "POST",
        headers: { "test-account": "871" },
        body: form
      })
    ).status
  ).toBe(404);
  expect(fs.readdirSync(uploads).sort()).toEqual(beforeFiles);
  for (const [suffix, method, body] of [
    ["/assets", "POST", { kind: "vehicle" }],
    [`/assets/${visible.asset.id}`, "PATCH", { name: "No" }],
    [`/assets/${visible.asset.id}`, "DELETE", undefined]
  ] as const)
    expect((await request(suffix, method, body, 872)).status).toBe(403);
  expect((await request("/order", "PATCH", { kind: "assets", ids: [hidden, visible.asset.id] })).status).toBe(200);
  expect(one<{ sort_order: number }>("SELECT sort_order FROM group_assets WHERE id = ?", hidden)!.sort_order).toBe(93);
  for (const kind of ["hirelings", "obligations"]) {
    expect((await request("/" + kind, "POST", {})).status).toBe(404);
    expect((await request("/" + kind + "/1", "PATCH", {})).status).toBe(404);
    expect((await request("/" + kind + "/1", "DELETE")).status).toBe(404);
  }
  if (kind === "vehicle") {
    enable();
    const restored = await (await request("", "GET", undefined, 872)).json();
    expect(restored.assets.find((entry: { id: number }) => entry.id === hidden).sheet).toEqual(sheet);
    expect((await request("/assets", "POST", { kind: "companion", sheet: { $profile: "powered" } })).status).toBe(400);
  }
});

it("validates profile dependencies and renames profile references and sheet choices", () => {
  const bad = structuredClone(fixture);
  bad.groupPage!.groupAssets![0].profiles![0].requires = ["missing"];
  expect(() => refuseUninstallableBundle({ system: bad })).toThrow(/Unknown asset profile dependency/);
  const content = { ...readSystemRepoDirectory(toyboxRepo()), system: structuredClone(fixture) };
  const definition = content.system.groupPage!.groupAssets![0];
  definition.profiles![0].id = "toybox/basic";
  definition.defaultProfile = "toybox/basic";
  definition.profiles![0].requires = ["toybox/base"];
  definition.defaultProfilesByBase = { "toybox/base": "toybox/basic" };
  const renamed = renameSystem(content, "renamed").system.groupPage!.groupAssets![0];
  expect(renamed.defaultProfile).toBe("renamed/basic");
  expect(renamed.profiles![0].requires).toEqual(["renamed/base"]);
  expect(renamed.defaultProfilesByBase).toEqual({ "renamed/base": "renamed/basic" });
});

function campaignAsset(
  kind: string,
  sheet: Record<string, unknown>,
  includeConfiguration = true,
  withImage: boolean | Buffer = false
) {
  const file = path.join(config.dataDir, "asset-campaign.zip");
  const json = (value: unknown) => strToU8(JSON.stringify(value));
  fs.writeFileSync(
    file,
    zipSync({
      "manifest.json": json({
        app: "devils-toys-campaign",
        bundleVersion: 3,
        campaignId: "asset-regression",
        name: "Assets",
        system: fixture.id
      }),
      "room.json": json(
        includeConfiguration ? { systemConfiguration: { base: "base", modules: ["addon"], resolutions: {} } } : {}
      ),
      "assets/property.json": json({
        kind,
        name: "Property",
        sheet,
        ...(withImage ? { portrait: "assets/property.png" } : {})
      }),
      ...(withImage
        ? {
            "assets/property.png":
              withImage === true
                ? Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yOZsAAAAASUVORK5CYII=",
                    "base64"
                  )
                : withImage
          }
        : {})
    })
  );
  return stageCampaignArchive(file, { roomId: room, accountId: 871, archiveName: "assets.devilcampaign.zip" });
}

it("refuses unavailable campaign profiles before changing rooms or imported content", () => {
  enable();
  const staged = campaignAsset("vehicle", { $profile: "unavailable", speed: 9 });
  expect(() => configurationForCampaignRoom(staged.campaign, fixture.id)).toThrow(/enabled rules profile/);
  const before = one<{ n: number }>("SELECT COUNT(*) AS n FROM group_assets")!.n;
  expect(() =>
    applyCampaign(staged.directory, staged.campaign, room, 871, { policy: "skip", takeRoomSettings: true })
  ).toThrow(/enabled rules profile/);
  expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM group_assets")!.n).toBe(before);
});

it("reports an unavailable asset profile at preview time when the archive has no book configuration", () => {
  const staged = campaignAsset("vehicle", { $profile: "powered", speed: 9 }, false);
  const apply = () =>
    applyCampaign(staged.directory, staged.campaign, room, 871, { policy: "skip", takeRoomSettings: false });
  const message = "assets/property.json: Choose an enabled rules profile for this asset.";
  expect(campaignPreview(staged.campaign, "fixture", room)).toMatchObject({ assetProfileError: message });
  expect(apply).toThrow(message);
  expect(one("SELECT id FROM group_assets WHERE room_id = ?", room)).toBeUndefined();

  enable();
  expect(campaignPreview(staged.campaign, "fixture", room).assetProfileError).toBeUndefined();
  expect(apply().group.added).toBe(1);
  expect(one("SELECT sheet_json FROM group_assets WHERE room_id = ?", room)).toEqual({
    sheet_json: JSON.stringify({ $profile: "powered", speed: 9 })
  });
});

it("updates an imported asset's kind, revision and portrait while identical reimports remain idempotent", async () => {
  enable();
  const apply = (kind: string, sheet: Record<string, unknown>) => {
    const staged = campaignAsset(kind, sheet, true, true);
    return applyCampaign(staged.directory, staged.campaign, room, 871, { policy: "skip", takeRoomSettings: false });
  };
  apply("vehicle", { $profile: "basic", speed: 2 });
  const before = one<{ id: number; revision: number; portrait_stored_name: string }>(
    "SELECT id, revision, portrait_stored_name FROM group_assets WHERE room_id = ?",
    room
  )!;
  const uploads = path.join(config.dataDir, "uploads");
  expect(fs.existsSync(path.join(uploads, before.portrait_stored_name))).toBe(true);
  apply("companion", { grit: 3, notes: "Updated source" });
  const after = one<{ id: number; kind: string; revision: number; portrait_stored_name: string }>(
    "SELECT id, kind, revision, portrait_stored_name FROM group_assets WHERE room_id = ?",
    room
  )!;
  expect(after).toMatchObject({ id: before.id, kind: "companion", revision: before.revision + 1 });
  expect(after.portrait_stored_name).not.toBe(before.portrait_stored_name);
  expect(fs.existsSync(path.join(uploads, after.portrait_stored_name))).toBe(true);
  expect(fs.existsSync(path.join(uploads, before.portrait_stored_name))).toBe(false);
  expect((await request(`/assets/${before.id}`, "PATCH", { sheet: {}, revision: before.revision })).status).toBe(409);
  apply("companion", { grit: 3, notes: "Updated source" });
  expect(one<{ revision: number }>("SELECT revision FROM group_assets WHERE id = ?", before.id)!.revision).toBe(
    after.revision
  );
  db.prepare(
    "INSERT INTO group_assets (room_id, kind, name, sheet_json, sort_order, portrait_stored_name) VALUES (?, 'companion', 'Shared portrait', '{}', 90, ?)"
  ).run(room, after.portrait_stored_name);
  apply("companion", { grit: 4 });
  expect(
    one<{ portrait_stored_name: string }>("SELECT portrait_stored_name FROM group_assets WHERE id = ?", before.id)
      ?.portrait_stored_name
  ).not.toBe(after.portrait_stored_name);
  expect(fs.existsSync(path.join(uploads, after.portrait_stored_name))).toBe(true);
});

it("imports portrait-only changes and preserves local portrait replacements and removals", async () => {
  const sheet = { $profile: "basic", speed: 2 };
  const apply = (image: boolean | Buffer) => {
    const staged = campaignAsset("vehicle", sheet, true, image);
    return applyCampaign(staged.directory, staged.campaign, room, 871, { policy: "skip", takeRoomSettings: false });
  };
  const held = () =>
    one<{ id: number; portrait_stored_name: string; revision: number }>(
      "SELECT id, portrait_stored_name, revision FROM group_assets WHERE room_id = ?",
      room
    )!;
  const uploads = path.join(config.dataDir, "uploads");
  expect(apply(false).group.added).toBe(1);
  expect(apply(true).group.replaced).toBe(1);
  const before = held();
  const original = fs.readFileSync(path.join(uploads, before.portrait_stored_name));
  const changed = Buffer.concat([original, Buffer.from("updated fixture bytes")]);
  // An older ledger knows the image path but cannot establish the saved image's provenance.
  const restoreLegacyLedger = () =>
    db
      .prepare(
        "UPDATE room_import_entries SET source_digest = ?, state_digest = ? WHERE kind = 'assets' AND row_id = ?"
      )
      .run(
        digestOf("vehicle", "Property", JSON.stringify(sheet), "assets/property.png"),
        digestOf("Property", JSON.stringify(sheet), "", "", ""),
        before.id
      );
  restoreLegacyLedger();
  expect(apply(changed).group.skipped).toBe(1);
  expect(held()).toEqual(before);
  expect(apply(true).group.unchanged).toBe(1);
  expect(held()).toEqual(before);
  expect(apply(changed).group.replaced).toBe(1);
  expect(held().revision).toBe(before.revision + 1);
  expect(fs.readFileSync(path.join(uploads, held().portrait_stored_name))).toEqual(changed);
  expect(apply(changed).group.unchanged).toBe(1);

  fs.writeFileSync(path.join(uploads, "local-property.png"), original);
  db.prepare("UPDATE group_assets SET portrait_stored_name = ? WHERE id = ?").run("local-property.png", before.id);
  expect(apply(true).group.skipped).toBe(1);
  expect(held().portrait_stored_name).toBe("local-property.png");
  restoreLegacyLedger();
  expect((await request(`/assets/${before.id}/image`, "DELETE")).status).toBe(200);
  expect(apply(true).group.skipped).toBe(1);
  expect(held().portrait_stored_name).toBeNull();
});
