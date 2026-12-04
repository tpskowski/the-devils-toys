import http from "node:http";
import express from "express";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AuthedRequest } from "./auth.js";
import { db } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { buildSystemBundle, readSystemBundle, renameSystem } from "./system-bundles.js";
import { refuseUninstallableBundle, systemContentFor, writeSystemBundle } from "./system-install.js";
import { registerSystem } from "./systems.js";
import { systemCompositionRouter } from "./system-composition.js";
import { createRoom } from "./rooms.js";
import { npcRouter, npcCatalog } from "./npcs.js";
import { encounterRouter } from "./encounters.js";
import { tableRouter } from "./tables.js";
import { tableSetRouter, tablesForSystem } from "./table-sets.js";
import { tableEditorRouter } from "./table-editor.js";
import { sessionRouter } from "./session-routes.js";
import { playerPreviewMiddleware } from "./player-preview.js";

installToybox();
const content = renameSystem(systemContentFor("toybox"), "catalog-box");
const system = content.system;
system.npcStatblock = {
  ...system.npcStatblock,
  hitPointsKey: "vigor",
  fields: system.npcStatblock.fields.map((field) =>
    field.key === "hp" ? { ...field, key: "vigor", label: "Vigor" } : field
  )
};
system.composition = {
  defaultBase: "core",
  bases: [
    { id: "core", label: "Core", modules: ["catalog-box/core"] },
    { id: "alt", label: "Alternate", modules: ["catalog-box/alt"] }
  ],
  modules: [
    { id: "catalog-box/core", label: "Core", kind: "base", requires: [], contentModules: [] },
    { id: "catalog-box/alt", label: "Alternate", kind: "base", requires: [], contentModules: [] },
    { id: "catalog-box/extra", label: "Extra", kind: "book", requires: [], contentModules: [] }
  ]
};
system.sourceDocuments = system.sourceDocuments.map((source) => ({ ...source, tablesRequires: ["catalog-box/core"] }));
system.sourceDocuments = [
  ...system.sourceDocuments,
  {
    id: "extra",
    markdownFile: "extra.md",
    tablesFile: "extra.json",
    tablesRequires: ["catalog-box/extra"],
    license: "CC0 1.0"
  }
];
content.rules["extra.md"] = "# Extra\n\nAdditional tables.\n";
system.contentModules = [
  ...system.contentModules,
  {
    id: "catalog-box/extra-reference",
    label: "Extra",
    sourceDocumentId: "extra",
    rootHeadings: ["Extra"],
    classification: "player",
    storageNamespace: "catalog-box.extra",
    provides: [],
    requires: []
  }
];
const table = (id: string, classification: "player" | "gm", cell: string) => ({
  id,
  name: id,
  section: "Extra",
  category: "Extra",
  dice: "d6",
  columns: ["Result"],
  tags: [],
  classification,
  rows: [{ label: "1-6", min: 1, max: 6, cells: [cell] }]
});
content.tables["extra.json"] = JSON.stringify({
  formatVersion: 1,
  setName: "Extra",
  tables: [
    table("catalog-box/public", "player", "Public result"),
    table("catalog-box/secret", "gm", "Hidden Director result")
  ]
});
system.npcCatalog.entries = [
  {
    id: "catalog-box/core-enemy",
    name: "Sentinel",
    markdown: "Core sentinel.",
    statblock: { vigor: 7 },
    requires: ["catalog-box/core"]
  },
  {
    id: "catalog-box/extra-enemy",
    name: "Sentinel",
    markdown: "Expansion sentinel.",
    statblock: { vigor: 11 },
    requires: ["catalog-box/extra"]
  }
];
let coreRoom: number;
let expandedRoom: number;
let altRoom: number;
let origin: string;
const server = http.createServer(
  express()
    .use(express.json())
    .use((req: AuthedRequest, _res, next) => {
      const player = req.headers["test-account"] === "player";
      req.account = {
        id: player ? 851 : 850,
        username: player ? "catalog-player" : "catalog-gm",
        role: player ? "player" : "gm",
        isAdmin: false
      };
      next();
    })
    .use(playerPreviewMiddleware)
    .use("/api", tableRouter)
    .use(systemCompositionRouter)
    .use(npcRouter)
    .use(encounterRouter)
    .use(tableRouter)
    .use(tableSetRouter)
    .use(tableEditorRouter)
    .use(sessionRouter)
);

beforeAll(async () => {
  const installed = readSystemBundle(buildSystemBundle(content));
  refuseUninstallableBundle(installed);
  writeSystemBundle(installed);
  registerSystem(installed.system);
  db.prepare("INSERT INTO systems (id, name, origin, manifest_json) VALUES (?, ?, 'installed', '{}')").run(
    system.id,
    system.name
  );
  db.prepare(
    "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (850, 'catalog-gm', '', 'gm'), (851, 'catalog-player', '', 'player')"
  ).run();
  coreRoom = createRoom({ name: "Core", system: system.id, theme: "used", gmAccountId: 850 });
  expandedRoom = createRoom({
    name: "Expanded",
    system: system.id,
    theme: "used",
    gmAccountId: 850,
    configuration: { base: "core", modules: ["catalog-box/extra"], resolutions: {} }
  });
  altRoom = createRoom({
    name: "Alternate",
    system: system.id,
    theme: "used",
    gmAccountId: 850,
    configuration: { base: "alt", modules: [], resolutions: {} }
  });
  for (const room of [coreRoom, expandedRoom, altRoom])
    db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 851, 'player')").run(room);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});
const request = (route: string, method = "GET", body?: unknown, player = false) =>
  fetch(origin + route, {
    method,
    headers: { "Content-Type": "application/json", "test-account": player ? "player" : "gm" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

it("filters structured enemies by the destination room and keeps a default-base reader", async () => {
  expect(npcCatalog(system.id).map((entry) => entry.id)).toEqual(["catalog-box/core-enemy"]);
  const core = await (await request(`/rooms/${coreRoom}/npcs`)).json();
  const expanded = await (await request(`/rooms/${expandedRoom}/npcs`)).json();
  const alt = await (await request(`/rooms/${altRoom}/npcs`)).json();
  expect(core.catalog).toHaveLength(1);
  expect(expanded.catalog).toHaveLength(2);
  expect(alt.catalog).toEqual([]);
});

it("uses stable ids for colliding names and refuses disabled entries on import", async () => {
  expect(
    (await request(`/rooms/${coreRoom}/npcs/from-catalog`, "POST", { id: "catalog-box/extra-enemy" })).status
  ).toBe(404);
  expect((await request(`/rooms/${expandedRoom}/npcs/from-catalog`, "POST", { name: "Sentinel" })).status).toBe(404);
  const imported = await request(`/rooms/${expandedRoom}/npcs/from-catalog`, "POST", { id: "catalog-box/extra-enemy" });
  expect(imported.status).toBe(201);
  expect((await imported.json()).npc).toMatchObject({
    statblock: { vigor: 11 },
    notes: "Expansion sentinel.",
    parseWarning: null
  });
  expect((await request(`/rooms/${coreRoom}/npcs/from-catalog`, "POST", { name: "Sentinel" })).status).toBe(201);
});

it("keeps bestiary data and import routes GM-only", async () => {
  expect((await request(`/rooms/${expandedRoom}/npcs`, "GET", undefined, true)).status).toBe(403);
  expect(
    (await request(`/rooms/${expandedRoom}/npcs/from-catalog`, "POST", { id: "catalog-box/extra-enemy" }, true)).status
  ).toBe(403);
  const status = await (await request("/status", "GET", undefined, true)).text();
  expect(status).not.toContain("Expansion sentinel.");
  expect(status).not.toContain("core-enemy");
});

it("enforces encounter catalogue admission and initializes the declared Grit/HP key", async () => {
  for (const room of [coreRoom, expandedRoom]) {
    const created = await (await request(`/rooms/${room}/encounters`, "POST", { name: "Fight" })).json();
    const response = await request(`/rooms/${room}/encounters/${created.encounter.id}/combatants`, "POST", {
      kind: "npc",
      catalogId: "catalog-box/extra-enemy"
    });
    if (room === coreRoom) expect(response.status).toBe(404);
    else {
      expect(response.status).toBe(201);
      const result = await response.json();
      const stored = db
        .prepare("SELECT hp_current, hp_max, statblock_json FROM encounter_combatants WHERE id = ?")
        .get(result.combatantId) as { hp_current: number; hp_max: number; statblock_json: string };
      expect(stored.hp_current).toBe(11);
      expect(stored.hp_max).toBe(11);
      expect(JSON.parse(stored.statblock_json)).toEqual({ vigor: 11 });
    }
  }
});

it("disabling a module deletes its templates, copies and combatants only in this room", async () => {
  const configuration = { base: "core", modules: ["catalog-box/extra"], resolutions: {} };
  const room = createRoom({ name: "Disposable", system: system.id, theme: "used", gmAccountId: 850, configuration });
  const base = `/rooms/${room}`;
  const id = "catalog-box/extra-enemy";
  const { encounter } = await (await request(base + "/encounters", "POST", { name: "Scene" })).json();
  const legacy = await request(base + `/encounters/${encounter.id}/combatants`, "POST", {
    kind: "npc",
    catalogId: id,
    name: "Renamed legacy spawn"
  });
  expect(legacy.status).toBe(201);
  const { combatantId } = await legacy.json();
  db.prepare(
    "UPDATE custom_npcs SET source_catalog_key = NULL WHERE id = (SELECT npc_id FROM encounter_combatants WHERE id = ?)"
  ).run(combatantId);
  db.prepare(
    "INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, spawned) VALUES (?, ?, ?, ?, ?, 1)"
  ).run(room, 850, "Unidentified legacy spawn", "Previously edited notes", "{}");
  const template = await request(base + "/npcs/catalog/" + encodeURIComponent("id:" + id), "PUT", {
    name: "Renamed",
    notes: "",
    statblock: {}
  });
  expect(template.status).toBe(200);
  const copy = await (await request(base + "/npcs/from-catalog", "POST", { id })).json();
  expect((await request(base + `/npcs/${copy.npc.id}/clone`, "POST")).status).toBe(201);
  for (const combatant of [{ catalogId: id }, { npcId: copy.npc.id }, { catalogId: "catalog-box/core-enemy" }])
    expect(
      (await request(base + `/encounters/${encounter.id}/combatants`, "POST", { kind: "npc", ...combatant })).status
    ).toBe(201);
  const state = await (await request(base + "/system-configuration")).json();
  const change = { revision: state.revision, configuration: { ...configuration, modules: [] } };
  expect((await request(base + "/system-configuration", "PATCH", change)).status).toBe(400);
  expect((await request(base + "/system-configuration", "PATCH", { ...change, confirmRemoval: true })).status).toBe(
    409
  );
  db.prepare("UPDATE rooms SET archived = 1 WHERE id = ?").run(room);
  expect((await request(base + "/system-configuration", "PATCH", { ...change, confirmRemoval: true })).status).toBe(
    200
  );
  expect(db.prepare("SELECT name FROM custom_npcs WHERE room_id = ? ORDER BY name").all(room)).toEqual([
    { name: "Sentinel" },
    { name: "Unidentified legacy spawn" }
  ]);
  expect(db.prepare("SELECT name FROM encounter_combatants WHERE encounter_id = ?").all(encounter.id)).toEqual([
    { name: "Sentinel" }
  ]);
  expect(
    (await request(base + "/system-configuration", "PATCH", { configuration, revision: state.revision + 1 })).status
  ).toBe(200);
  const list = await (await request(base + "/npcs")).json();
  expect(list.custom).toHaveLength(0);
  expect(list.catalog.find((entry: { id: string }) => entry.id === id).statblock.vigor).toBe(11);
});
it("refuses a stored override when its source is unavailable in this room", async () => {
  const key = "id:catalog-box/extra-enemy";
  const row = db
    .prepare("INSERT INTO custom_npcs (room_id, created_by, name, notes, catalog_key) VALUES (?, ?, ?, ?, ?)")
    .run(coreRoom, 850, "Old Sentinel", "", key);
  try {
    const list = await (await request(`/rooms/${coreRoom}/npcs`)).json();
    expect(list.custom.some((entry: { catalogKey: string | null }) => entry.catalogKey === key)).toBe(false);
    expect(
      (await request(`/rooms/${coreRoom}/npcs/from-catalog`, "POST", { id: "catalog-box/extra-enemy" })).status
    ).toBe(404);
    const { encounter } = await (
      await request(`/rooms/${coreRoom}/encounters`, "POST", { name: "Unavailable template" })
    ).json();
    for (const selection of [{ catalogId: "catalog-box/extra-enemy" }, { npcId: Number(row.lastInsertRowid) }])
      expect(
        (
          await request(`/rooms/${coreRoom}/encounters/${encounter.id}/combatants`, "POST", {
            kind: "npc",
            ...selection
          })
        ).status
      ).toBe(404);
  } finally {
    db.prepare("DELETE FROM custom_npcs WHERE id = ?").run(row.lastInsertRowid);
  }
});

it("customizes a template once per room and uses the saved stats for new combatants", async () => {
  const key = "id:catalog-box/extra-enemy";
  const route = (room: number) => `/rooms/${room}/npcs/catalog/${encodeURIComponent(key)}`;
  const draft = { name: "Captain Sentinel", notes: "An old rival.", statblock: { vigor: 15 } };
  expect((await request(route(coreRoom), "PUT", draft)).status).toBe(404);
  expect((await request(route(expandedRoom), "PUT", draft, true)).status).toBe(403);
  expect((await request(route(expandedRoom), "PUT", { ...draft, statblock: { vigor: "15" } })).status).toBe(400);
  const saved = await request(route(expandedRoom), "PUT", draft);
  expect(saved.status).toBe(200);
  const { npc } = await saved.json();
  const updated = { ...draft, statblock: { vigor: 17 } };
  expect(await (await request(route(expandedRoom), "PUT", updated)).json()).toEqual({ npc });

  const { catalog, custom } = await (await request(`/rooms/${expandedRoom}/npcs`)).json();
  expect(catalog.map((entry: { catalogKey: string }) => entry.catalogKey)).toEqual(["id:catalog-box/core-enemy"]);
  expect(custom.filter((entry: { catalogKey: string }) => entry.catalogKey === key)).toEqual([
    expect.objectContaining({ ...updated, id: npc.id, revealed: false })
  ]);
  expect(npcCatalog(system.id).map((entry) => entry.name)).toEqual(["Sentinel"]);

  const { encounter } = await (await request(`/rooms/${expandedRoom}/encounters`, "POST", { name: "Rematch" })).json();
  const combatants = `/rooms/${expandedRoom}/encounters/${encounter.id}/combatants`;
  for (const selection of [{ npcId: npc.id }, { catalogId: "catalog-box/extra-enemy" }]) {
    const response = await request(combatants, "POST", { kind: "npc", ...selection });
    expect(response.status).toBe(201);
    const { combatantId } = await response.json();
    expect(db.prepare("SELECT name, hp_max FROM encounter_combatants WHERE id = ?").get(combatantId)).toEqual({
      name: updated.name,
      hp_max: 17
    });
  }

  expect((await request(`/rooms/${expandedRoom}/npcs/${npc.id}`, "DELETE")).status).toBe(204);
  expect(
    db.prepare("SELECT COUNT(*) AS total FROM encounter_combatants WHERE encounter_id = ?").get(encounter.id)
  ).toEqual({ total: 2 });
  const reset = await (await request(`/rooms/${expandedRoom}/npcs`)).json();
  expect(reset.catalog).toContainEqual(expect.objectContaining({ catalogKey: key, statblock: { vigor: 11 } }));
});

it("loads tables from every source while filtering default and configured views", async () => {
  expect(tablesForSystem(system.id).some((entry) => entry.id === "catalog-box/public")).toBe(false);
  const sets = await (await request(`/rooms/${expandedRoom}/tables`)).json();
  expect(
    sets.sets
      .find((set: { id: string }) => set.id === "system:catalog-box")
      .tables.some((entry: { id: string }) => entry.id === "catalog-box/public")
  ).toBe(true);
  const alt = await (await request(`/rooms/${altRoom}/tables`)).json();
  expect(alt.sets.find((set: { id: string }) => set.id === "system:catalog-box").tables).toEqual([]);
});

it("refuses disabled table reads, rules links and rolls even by an explicit id", async () => {
  const set = encodeURIComponent("system:catalog-box");
  const id = encodeURIComponent("catalog-box/public");
  expect((await request(`/rooms/${coreRoom}/tables/${set}/${id}`)).status).toBe(404);
  expect((await request(`/rooms/${coreRoom}/rules-tables/${set}/${id}`, "GET", undefined, true)).status).toBe(404);
  expect(
    (
      await request(`/rooms/${coreRoom}/tables/roll`, "POST", {
        setId: "system:catalog-box",
        tableId: "catalog-box/public"
      })
    ).status
  ).toBe(404);
  expect((await request(`/rooms/${expandedRoom}/rules-tables/${set}/${id}`, "GET", undefined, true)).status).toBe(200);
  expect(
    (
      await request(
        `/rooms/${expandedRoom}/rules-tables/${set}/${encodeURIComponent("catalog-box/secret")}`,
        "GET",
        undefined,
        true
      )
    ).status
  ).toBe(403);
});

it("keeps rules-linked tables scoped to the simulated player and room", async () => {
  const setId = "system:catalog-box";
  const tableId = "catalog-box/public";
  const publicPath = `rules-tables/${encodeURIComponent(setId)}/${encodeURIComponent(tableId)}`;
  const secretPath = `rules-tables/${encodeURIComponent(setId)}/${encodeURIComponent("catalog-box/secret")}`;
  for (const selection of ["generic", "851"]) {
    const preview = (room: number) => `/api/player-preview/${room}/${selection}/rooms/${room}`;
    const visible = await request(`${preview(expandedRoom)}/${publicPath}`);
    expect(visible.status).toBe(200);
    expect((await visible.json()).table).toMatchObject({ id: tableId });
    expect((await request(`${preview(expandedRoom)}/${secretPath}`)).status).toBe(403);
    expect((await request(`${preview(coreRoom)}/${publicPath}`)).status).toBe(404);
    expect((await request(`${preview(expandedRoom)}/tables/roll`, "POST", { setId, tableId })).status).toBe(403);
    expect((await request(`${preview(expandedRoom)}/${publicPath}`, "GET", undefined, true)).status).toBe(403);
  }
});

it("does not expose GM system tables through editor indexes, details or CSV exports", async () => {
  const set = encodeURIComponent("system:catalog-box");
  const index = await (await request("/table-sets", "GET", undefined, true)).text();
  const detail = await (await request(`/table-sets/${set}`, "GET", undefined, true)).text();
  expect(index).not.toContain("catalog-box/secret");
  expect(detail).not.toContain("Hidden Director result");
  expect(detail).toContain("Public result");
  expect(
    (await request(`/table-sets/${set}/tables/${encodeURIComponent("catalog-box/secret")}/csv`, "GET", undefined, true))
      .status
  ).toBe(404);
  expect(
    (await request(`/table-sets/${set}/tables/${encodeURIComponent("catalog-box/public")}/csv`, "GET", undefined, true))
      .status
  ).toBe(200);
});

it.each([
  [
    "unknown NPC dependency",
    (copy: typeof content) => {
      copy.system.npcCatalog.entries![0].requires = ["absent"];
    },
    /Unknown NPC catalogue dependency/
  ],
  [
    "duplicate NPC id",
    (copy: typeof content) => {
      copy.system.npcCatalog.entries!.push(copy.system.npcCatalog.entries![0]);
    },
    /Duplicate NPC catalogue id/
  ],
  [
    "unknown NPC field",
    (copy: typeof content) => {
      copy.system.npcCatalog.entries![0].statblock.unknown = 1;
    },
    /Invalid NPC catalogue statblock field/
  ],
  [
    "wrong NPC field type",
    (copy: typeof content) => {
      copy.system.npcCatalog.entries![0].statblock.vigor = "seven";
    },
    /Invalid NPC catalogue statblock field/
  ],
  [
    "unknown document dependency",
    (copy: typeof content) => {
      copy.system.sourceDocuments[1].tablesRequires = ["absent"];
    },
    /Unknown source table dependency/
  ],
  [
    "unknown table dependency",
    (copy: typeof content) => {
      const doc = JSON.parse(copy.tables["extra.json"]);
      doc.tables[0].requires = ["absent"];
      copy.tables["extra.json"] = JSON.stringify(doc);
    },
    /Unknown system table dependency/
  ],
  [
    "duplicate table id",
    (copy: typeof content) => {
      const doc = JSON.parse(copy.tables["extra.json"]);
      doc.tables.push(doc.tables[0]);
      copy.tables["extra.json"] = JSON.stringify(doc);
    },
    /table ids must be unique/
  ],
  [
    "player link into GM content",
    (copy: typeof content) => {
      const doc = JSON.parse(copy.tables["extra.json"]);
      doc.tables[0].rows[0].nextTableId = doc.tables[1].id;
      copy.tables["extra.json"] = JSON.stringify(doc);
    },
    /Player table links to a restricted table/
  ],
  [
    "missing linked table",
    (copy: typeof content) => {
      const doc = JSON.parse(copy.tables["extra.json"]);
      doc.tables[0].rows[0].nextTableId = "absent";
      copy.tables["extra.json"] = JSON.stringify(doc);
    },
    /System table link not found/
  ],
  [
    "under-declared linked requirements",
    (copy: typeof content) => {
      const doc = JSON.parse(copy.tables["extra.json"]);
      doc.tables[0].classification = "gm";
      doc.tables[0].rows[0].nextTableId = doc.tables[1].id;
      doc.tables[1].requires = ["catalog-box/core"];
      copy.tables["extra.json"] = JSON.stringify(doc);
    },
    /System table link needs additional modules/
  ],
  [
    "document dependency without tables",
    (copy: typeof content) => {
      delete copy.system.sourceDocuments[1].tablesFile;
    },
    /Source table dependencies need a tablesFile/
  ]
])("rejects %s at installation", (_name, change, message) => {
  const copy = structuredClone(content);
  change(copy);
  expect(() => refuseUninstallableBundle(copy)).toThrow(message);
});

it("renames NPC ids and table/source dependencies together", () => {
  const copy = structuredClone(content);
  const doc = JSON.parse(copy.tables["extra.json"]);
  for (const table of doc.tables) table.requires = ["catalog-box/core"];
  doc.tables[1].rows[0].nextTableId = doc.tables[0].id;
  copy.tables["extra.json"] = JSON.stringify(doc);
  const renamed = readSystemBundle(buildSystemBundle(renameSystem(copy, "catalog-copy")));
  expect(() => refuseUninstallableBundle(renamed)).not.toThrow();
  expect(JSON.stringify(renamed.system.npcCatalog)).not.toContain("catalog-box/");
  expect(JSON.stringify(renamed.system.sourceDocuments)).not.toContain("catalog-box/");
  const tables = JSON.parse(renamed.tables["extra.json"]).tables;
  expect(tables.map((table: { id: string }) => table.id)).toEqual(["catalog-copy/public", "catalog-copy/secret"]);
  expect(tables[0].name).toBe("catalog-box/public"); // A human label is not a reference.
  expect(tables[0].requires).toEqual(["catalog-copy/core"]);
  expect(tables[1].rows[0].nextTableId).toBe("catalog-copy/public");
});

it("also applies room configuration to a composed system's legacy Markdown bestiary", () => {
  const legacy = renameSystem(content, "catalog-legacy");
  delete legacy.system.npcCatalog.entries;
  legacy.system.npcCatalog.heading = "Arena";
  legacy.system.npcCatalog.entryLevel = 2;
  legacy.rules["extra.md"] = "# Arena\n\n## Marauder\n\n9 vigor\n";
  legacy.system.contentModules = legacy.system.contentModules.map((module) =>
    module.id.endsWith("/extra-reference") ? { ...module, rootHeadings: ["Arena"] } : module
  );
  legacy.system.composition!.modules.find((module) => module.id === "catalog-legacy/extra")!.contentModules = [
    "catalog-legacy/extra-reference"
  ];
  writeSystemBundle(legacy);
  registerSystem(legacy.system);
  expect(npcCatalog(legacy.system.id)).toEqual([]);
  expect(
    npcCatalog(legacy.system.id, { base: "core", modules: ["catalog-legacy/extra"], resolutions: {} }).map(
      (entry) => entry.name
    )
  ).toEqual(["Marauder"]);
});
