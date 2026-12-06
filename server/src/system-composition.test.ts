import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import express from "express";
import type { AuthedRequest } from "./auth.js";
import { beforeEach, expect, it } from "vitest";
import { type GameSystem, type SystemConfiguration } from "@devils-toys/shared";
import { db, one } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { installedSystemRoot } from "./system-content.js";
import { registerSystem, rulesMarkdown, forgetLinkedRules, ownedRules } from "./systems.js";
import { createRoom } from "./rooms.js";
import { sectionsFor } from "./room-config.js";
import { configurableRoom } from "./room-config-permissions.js";
import {
  roomHasSupplements,
  roomSystemConfiguration,
  setRoomSystemConfiguration,
  systemForRoom,
  systemCompositionRouter
} from "./system-composition.js";
import { gameSystemSchema } from "./system-schema.js";
import { refuseUninstallableBundle } from "./system-install.js";
import { updateCharacter } from "./characters.js";

const fixture = structuredClone(installToybox());
fixture.characterSheet = {
  ...fixture.characterSheet,
  sections: [
    ...fixture.characterSheet.sections,
    {
      id: "counter",
      label: "Counter",
      fields: [
        {
          key: "bullets",
          label: "Bullets",
          kind: "number",
          defaultValue: 1,
          meter: {
            max: 6,
            shape: "circle",
            presentation: "cylinder",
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
    }
  ]
};
fixture.sourceDocuments = [
  { id: "main", markdownFile: "main.md", license: "Test" },
  { id: "extension", markdownFile: "extension.md", license: "Test" }
];
fixture.contentModules = [
  {
    id: "main",
    label: "Main",
    sourceDocumentId: "main",
    rootHeadings: ["Base Rules", "Secret"],
    classification: "player",
    storageNamespace: "main",
    provides: [],
    requires: []
  },
  {
    id: "extension",
    label: "Extension",
    sourceDocumentId: "extension",
    rootHeadings: ["Extension"],
    classification: "player",
    storageNamespace: "extension",
    provides: [],
    requires: []
  },
  {
    id: "extension-gm",
    label: "Director",
    sourceDocumentId: "extension",
    rootHeadings: ["Extension Secrets"],
    classification: "gm",
    storageNamespace: "extension.gm",
    provides: [],
    requires: []
  }
];
fixture.gmOnlyHeadings = ["Secret", "Extension Secrets"];
fixture.composition = {
  defaultBase: "first",
  bases: [
    { id: "first", label: "First", modules: ["first"] },
    {
      id: "second",
      label: "Second",
      modules: ["second"],
      characterSheet: {
        sections: [
          { id: "power", label: "Power", fields: [{ key: "power", label: "Power", kind: "number", defaultValue: 1 }] }
        ],
        lists: []
      }
    }
  ],
  modules: [
    { id: "first", label: "First", kind: "base", requires: [], contentModules: ["main"] },
    { id: "second", label: "Second", kind: "base", requires: [], contentModules: ["extension", "extension-gm"] },
    { id: "addon", label: "Addon", kind: "book", requires: [], contentModules: ["extension", "extension-gm"] }
  ]
};
const root = path.join(installedSystemRoot(fixture.id), "rules");
fs.writeFileSync(path.join(root, "main.md"), "# Base Rules\nMain rules\n\n# Secret\nDirector only\n");
fs.writeFileSync(
  path.join(root, "extension.md"),
  "# Extension\nSupplementary rules\n\n# Extension Secrets\nHidden material\n"
);
registerSystem(fixture);
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (811, 'composition-gm', '', 'gm')"
).run();
const input = (modules: string[] = [], base = "first"): SystemConfiguration => ({ base, modules, resolutions: {} });
db.prepare(
  "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (812, 'composition-player', '', 'player')"
).run();
let roomId: number;
beforeEach(() => {
  db.prepare("DELETE FROM rooms").run();
  forgetLinkedRules();
  roomId = createRoom({ name: "Configured room", system: fixture.id, theme: "used", gmAccountId: 811 });
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 812, 'player')").run(roomId);
});

it("preserves strict declarations and refuses missing content references", () => {
  expect(gameSystemSchema.parse(fixture).composition).toEqual(fixture.composition);
  refuseUninstallableBundle({ system: fixture });
  const broken: GameSystem = structuredClone(fixture);
  broken.composition!.modules[0].contentModules = ["missing"];
  expect(() => refuseUninstallableBundle({ system: broken })).toThrow(/Unknown content module/);
});
it("stores the selected base at creation and uses its sheet and defaults", () => {
  const alternate = createRoom({
    name: "Alternate",
    system: fixture.id,
    theme: "used",
    gmAccountId: 811,
    configuration: input([], "second")
  });
  expect(roomSystemConfiguration(alternate)?.resolved.base.id).toBe("second");
  expect(systemForRoom(alternate).characterSheet.sections[0].fields[0]).toMatchObject({
    key: "power",
    defaultValue: 1
  });
  expect(() => setRoomSystemConfiguration(alternate, input(), 0)).toThrow(/base profile is locked/);
});
it("defaults an existing room without a configuration row, without migrating its contents", () => {
  db.prepare("DELETE FROM room_system_configuration WHERE room_id = ?").run(roomId);
  expect(roomSystemConfiguration(roomId)).toMatchObject({ revision: 0, resolved: { configuration: input() } });
  expect(setRoomSystemConfiguration(roomId, input(["addon"]), 0)).toMatchObject({ revision: 1 });
  expect(one("SELECT 1 FROM room_system_configuration WHERE room_id = ?", roomId)).toBeDefined();
});

it("offers supplements only on room bases with optional content, including after a supplement is saved", () => {
  const system = structuredClone(fixture);
  const composition = system.composition!;
  composition.modules.push({ id: "class", label: "Class", kind: "role", requires: ["addon"], contentModules: [] });
  composition.bases[1].modules.push("class");
  registerSystem(system);
  try {
    const gm = { id: 811, username: "composition-gm", role: "gm", isAdmin: false } as const;
    const books = (id: number) => sectionsFor(configurableRoom(gm, id)!).find((section) => section.id === "books");
    const fixedRoom = createRoom({
      name: "Fixed class room",
      system: system.id,
      theme: "used",
      gmAccountId: gm.id,
      configuration: input([], "second")
    });
    expect(books(fixedRoom)).toBeUndefined();
    db.prepare("DELETE FROM room_system_configuration WHERE room_id = ?").run(roomId);
    expect(books(roomId)).toBeUndefined();
    const outgunned = { ...system, id: "outgunned" };
    expect(roomHasSupplements(fixedRoom, outgunned)).toBe(false);
    expect(roomHasSupplements(roomId, outgunned)).toBe(true);
    setRoomSystemConfiguration(roomId, input(["class"]), 0);
    expect(roomHasSupplements(roomId, outgunned)).toBe(true);
  } finally {
    registerSystem(fixture);
  }
});
it("saves an alternate base sheet without requiring counters that only the default base has", () => {
  const alternate = createRoom({
    name: "Alternate sheet",
    system: fixture.id,
    theme: "used",
    gmAccountId: 811,
    configuration: input([], "second")
  });
  const id = Number(
    db
      .prepare(
        "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json) VALUES (?, ?, 811, 'Alternate Hero', ?)"
      )
      .run(alternate, fixture.id, JSON.stringify({ power: 1 })).lastInsertRowid
  );
  expect(updateCharacter(811, alternate, id, { sheet: { power: 2 }, expectedMeterCounts: {} })).not.toHaveProperty(
    "error"
  );
});
it("rejects stale revisions and removals without changing the saved configuration", () => {
  setRoomSystemConfiguration(roomId, input(["addon"]), 0);
  expect(setRoomSystemConfiguration(roomId, input(), 0)).toMatchObject({ status: 409 });
  expect(() => setRoomSystemConfiguration(roomId, input(), 1)).toThrow(/confirm permanent removal/);
  expect(roomSystemConfiguration(roomId)?.resolved.configuration).toEqual(input(["addon"]));
  expect(roomSystemConfiguration(roomId)?.revision).toBe(1);
});
it("reads enabled sections from every document and never reuses another configuration or role's cache", () => {
  const base = rulesMarkdown(fixture.id, "player", input());
  expect(base).toContain("Main rules");
  expect(base).not.toContain("Supplementary");
  expect(base).not.toContain("Director only");
  const extended = rulesMarkdown(fixture.id, "player", input(["addon"]));
  expect(extended).toContain("Supplementary rules");
  expect(extended).not.toContain("Hidden material");
  expect(rulesMarkdown(fixture.id, "gm", input(["addon"]))).toContain("Hidden material");
  expect(rulesMarkdown(fixture.id, "player", input())).toBe(base);
});
it("honours heading ownership without leaking adjacent sibling roots", () => {
  expect(ownedRules("# A\nIncluded\n## Child\nChild text\n# B\nPrivate\n", ["A"])).toBe(
    "# A\nIncluded\n## Child\nChild text"
  );
});

it("lets the GM configure books through HTTP while withholding declarations and writes from players", async () => {
  const app = express();
  app.use(express.json());
  app.use((req: AuthedRequest, _res, next) => {
    const id = Number(req.headers["test-account"]);
    if (id === 811 || id === 812)
      req.account = { id, username: "test", isAdmin: false, role: id === 811 ? "gm" : "player" };
    next();
  });
  app.use(systemCompositionRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/rooms/${roomId}/system-configuration`;
  try {
    expect((await fetch(url)).status).toBe(401);
    const player = await fetch(url, { headers: { "test-account": "812" } });
    expect(player.status).toBe(200);
    expect(await player.json()).not.toHaveProperty("declaration");
    const save = (id: number, revision = 0) =>
      fetch(url, {
        method: "PATCH",
        headers: { "test-account": String(id), "Content-Type": "application/json" },
        body: JSON.stringify({ configuration: input(["addon"]), revision })
      });
    expect((await save(812)).status).toBe(403);
    expect((await save(811)).status).toBe(200);
    expect((await save(811)).status).toBe(409);
    expect(roomSystemConfiguration(roomId)?.resolved.configuration).toEqual(input(["addon"]));
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
