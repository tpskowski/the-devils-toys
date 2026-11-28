import fs from "node:fs";
import http from "node:http";
import express from "express";
import { afterAll, beforeAll, expect, it } from "vitest";
import { resolveSystemConfiguration, type SystemComposition } from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { db, one } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { buildSystemBundle, renameSystem } from "./system-bundles.js";
import { systemContentFor } from "./system-install.js";
import { installedSystemRoot } from "./system-content.js";
import { systemOrThrow } from "./systems.js";
import { systemRouter } from "./system-routes.js";
import { createRoom } from "./rooms.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { configurationAfterSystemUpgrade, applyRoomConfigurationUpgrade } from "./system-configuration-upgrade.js";
import { characterRouter } from "./characters.js";

installToybox();
const before: SystemComposition = {
  defaultBase: "base",
  bases: [{ id: "base", label: "Base", modules: ["upgrade-box/core"], mechanics: { recovery: "adrenaline" } }],
  modules: [
    {
      id: "upgrade-box/core",
      label: "Core",
      kind: "base",
      requires: [],
      contentModules: [],
      mechanics: [{ id: "recovery", variant: "adrenaline", scope: "room" }]
    },
    { id: "upgrade-box/extra", label: "Extra", kind: "book", requires: [], contentModules: [] }
  ]
};
const after = structuredClone(before);
after.modules[1].mechanics = [{ id: "recovery", variant: "qi", scope: "room" }];
const expanded = { base: "base", modules: ["upgrade-box/extra"], resolutions: {} };

it("pins a previously used mechanic when an update introduces a conflict", () => {
  expect(() => resolveSystemConfiguration(after, expanded)).toThrow(/Resolve recovery/);
  const result = configurationAfterSystemUpgrade(before, after, expanded);
  expect(result.resolutions).toEqual({ recovery: "adrenaline" });
  expect(resolveSystemConfiguration(after, result).mechanics.recovery).toBe("adrenaline");
  expect(configurationAfterSystemUpgrade(after, after, result)).toEqual(result);
});

it("retains explicit choices and leaves unaffected/default rooms unchanged", () => {
  const explicit = { ...expanded, resolutions: { recovery: "adrenaline" } };
  expect(configurationAfterSystemUpgrade(before, after, explicit)).toEqual(explicit);
  expect(configurationAfterSystemUpgrade(before, after)).toEqual({ base: "base", modules: [], resolutions: {} });
});

it("uses a declared base rule for a newly named mechanic, without guessing a variant", () => {
  const old = structuredClone(before);
  old.modules[0].mechanics = [];
  expect(configurationAfterSystemUpgrade(old, after, expanded).resolutions).toEqual({ recovery: "adrenaline" });
  old.bases[0].mechanics = {};
  const next = structuredClone(after);
  next.bases[0].mechanics = {};
  expect(() => configurationAfterSystemUpgrade(old, next, expanded)).toThrow(/Resolve recovery/);
});

it("refuses an unavailable explicit choice or replacement/removal of a used rule", () => {
  const next = structuredClone(after);
  next.modules[0].mechanics = [];
  expect(() => configurationAfterSystemUpgrade(before, next, expanded)).toThrow(/would change/);
  expect(() =>
    configurationAfterSystemUpgrade(before, next, { ...expanded, resolutions: { recovery: "adrenaline" } })
  ).toThrow(/Invalid resolution/);
  next.modules[1].mechanics = [];
  expect(() => configurationAfterSystemUpgrade(before, next, expanded)).toThrow(/would change/);
});

it("requires the installation transaction before changing any room", () => {
  expect(() => applyRoomConfigurationUpgrade([])).toThrow(/installation transaction/);
});

let server: http.Server;
let origin: string;
beforeAll(async () => {
  db.prepare(
    "INSERT INTO accounts (id, username, password_hash, account_role, is_admin) VALUES (870, 'upgrade-admin', '', 'admin', 1)"
  ).run();
  const app = express()
    .use(express.json())
    .use((req: AuthedRequest, _res, next) => {
      req.account = { id: 870, username: "upgrade-admin", role: "admin", isAdmin: true };
      next();
    })
    .use(systemRouter)
    .use(characterRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  db.close();
});
const content = (id = "upgrade-box") => {
  const bundle = renameSystem(systemContentFor("toybox"), id);
  bundle.system.composition = structuredClone(before);
  return bundle;
};
async function install(bundle: ReturnType<typeof content>) {
  const form = new FormData();
  form.append("bundle", new Blob([new Uint8Array(buildSystemBundle(bundle))]), "upgrade.zip");
  return fetch(origin + "/admin/systems", { method: "POST", body: form });
}

it("upgrades real installed rooms atomically and is idempotent on reinstall", async () => {
  const original = content();
  expect((await install(original)).status).toBe(201);
  const room = createRoom({
    name: "Existing extra",
    system: "upgrade-box",
    gmAccountId: 870,
    theme: "used",
    configuration: expanded
  });
  const plain = createRoom({ name: "Default", system: "upgrade-box", gmAccountId: 870, theme: "used" });
  const replacement = content();
  replacement.system.composition = structuredClone(after);
  expect((await install(replacement)).status).toBe(200);
  expect(roomSystemConfiguration(room)?.resolved.mechanics.recovery).toBe("adrenaline");
  expect(roomSystemConfiguration(room)?.resolved.configuration.resolutions).toEqual({ recovery: "adrenaline" });
  expect(roomSystemConfiguration(room)?.revision).toBe(1);
  expect(roomSystemConfiguration(plain)?.revision).toBe(0);
  expect((await install(replacement)).status).toBe(200);
  expect(roomSystemConfiguration(room)?.revision).toBe(1);
});

it("preserves checkbox data through a counter upgrade, then saves counts and manual capacity independently", async () => {
  const original = content("counter-upgrade");
  original.system.characterSheet.sections = [
    ...original.system.characterSheet.sections,
    {
      id: "counter",
      label: "Counter",
      fields: [
        { key: "stacked", label: "Stacked", kind: "checkbox", defaultValue: false },
        { key: "loss", label: "Loss", kind: "number", meter: { max: 12, shape: "box" } },
        { key: "capacity", label: "Capacity", kind: "number", defaultValue: 12 }
      ]
    }
  ];
  expect((await install(original)).status).toBe(201);
  const room = createRoom({ name: "Counter upgrade", system: original.system.id, gmAccountId: 870, theme: "used" });
  const saved = { stacked: true, loss: 11, capacity: 10, notes: "Retain manual notes" };
  const characterId = Number(
    db
      .prepare("INSERT INTO characters (system, pool_room_id, name, sheet_json) VALUES (?, ?, 'Existing counter', ?)")
      .run(original.system.id, room, JSON.stringify(saved)).lastInsertRowid
  );
  const replacement = structuredClone(original);
  replacement.system.characterSheet.sections = replacement.system.characterSheet.sections.map((section) =>
    section.id !== "counter"
      ? section
      : {
          ...section,
          fields: [
            { key: "stacked", label: "Stacked instances", kind: "number", defaultValue: 0 },
            { ...section.fields[1], meter: { ...section.fields[1].meter!, capacityKey: "capacity" } },
            section.fields[2]
          ]
        }
  );
  expect((await install(replacement)).status).toBe(200);
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", characterId)!.sheet_json)
  ).toEqual(saved);
  const get = await fetch(`${origin}/rooms/${room}/characters`);
  expect(get.status).toBe(200);
  const visible = (await get.json()).characters.find((row: { id: number }) => row.id === characterId);
  expect(visible.sheet).toEqual(saved);
  expect(visible.sheetDefinition.sections.at(-1).fields[0].kind).toBe("number");
  const patch = async (sheet: Record<string, unknown>) =>
    fetch(`${origin}/rooms/${room}/characters/${characterId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sheet })
    });
  expect((await patch({ ...saved, notes: "Unrelated edit" })).status).toBe(200);
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", characterId)!.sheet_json)
  ).toEqual({ ...saved, notes: "Unrelated edit" });
  expect((await patch({ ...saved, stacked: 3, capacity: 7 })).status).toBe(200);
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", characterId)!.sheet_json)
  ).toEqual({ ...saved, stacked: 3, capacity: 7 });
  expect((await install(replacement)).status).toBe(200);
  expect(
    JSON.parse(one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", characterId)!.sheet_json)
  ).toEqual({ ...saved, stacked: 3, capacity: 7 });
});

it("refuses incompatible content before touching room rows or installed files", async () => {
  const original = content("upgrade-refused");
  expect((await install(original)).status).toBe(201);
  createRoom({ name: "Refused", system: original.system.id, gmAccountId: 870, theme: "used", configuration: expanded });
  const root = installedSystemRoot(original.system.id);
  const disk = fs.readFileSync(root + "/system.json", "utf8");
  const rows = db.prepare("SELECT * FROM room_system_configuration ORDER BY room_id").all();
  const broken = content(original.system.id);
  broken.system.composition = structuredClone(after);
  broken.system.composition.modules[0].mechanics = [];
  expect((await install(broken)).ok).toBe(false);
  expect(fs.readFileSync(root + "/system.json", "utf8")).toBe(disk);
  expect(db.prepare("SELECT * FROM room_system_configuration ORDER BY room_id").all()).toEqual(rows);
  expect(systemOrThrow(original.system.id).composition).toEqual(before);
});

it("rolls back both configuration pinning and file replacement on database failure", async () => {
  const original = content("upgrade-rollback");
  // Composition identifiers are independent of the installed system id.
  expect((await install(original)).status).toBe(201);
  const room = createRoom({
    name: "Rollback",
    system: original.system.id,
    gmAccountId: 870,
    theme: "used",
    configuration: expanded
  });
  const root = installedSystemRoot(original.system.id);
  const disk = fs.readFileSync(root + "/system.json", "utf8");
  db.exec(
    "CREATE TRIGGER refuse_upgrade BEFORE UPDATE ON systems WHEN NEW.id = 'upgrade-rollback' BEGIN SELECT RAISE(ABORT, 'test registration failure'); END;"
  );
  try {
    const replacement = structuredClone(original);
    replacement.system.composition = structuredClone(after);
    expect((await install(replacement)).ok).toBe(false);
    expect(fs.readFileSync(root + "/system.json", "utf8")).toBe(disk);
    expect(
      one<{ configuration_json: string; revision: number }>(
        "SELECT configuration_json, revision FROM room_system_configuration WHERE room_id = ?",
        room
      )
    ).toMatchObject({ revision: 0 });
    expect(roomSystemConfiguration(room)?.resolved.configuration.resolutions).toEqual({});
    expect(systemOrThrow(original.system.id).composition).toEqual(before);
  } finally {
    db.exec("DROP TRIGGER refuse_upgrade");
  }
});
