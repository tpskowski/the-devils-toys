import http from "node:http";
import express from "express";
import { beforeEach, expect, it } from "vitest";
import {
  composeGroupPage,
  type GroupPageDefinition,
  type SystemCompositionModule,
  type SystemMechanicVariant
} from "@devils-toys/shared";
import { db } from "./db.js";
import type { AuthedRequest } from "./auth.js";
import { groupRouter } from "./group.js";
import { createRoom } from "./rooms.js";
import { registerSystem } from "./systems.js";
import { systemForRoom, setRoomSystemConfiguration } from "./system-composition.js";
import { installToybox, toyboxRepo } from "./test-fixture.js";
import { readSystemRepoDirectory } from "./system-repo.js";
import { writeSystemBundle, refuseUninstallableBundle } from "./system-install.js";
import { renameSystem } from "./system-bundles.js";
import { gameSystemSchema } from "./system-schema.js";

const section = (id: string, key = id) => ({ id, label: id, fields: [{ key, label: key, kind: "number" as const }] });
const base: GroupPageDefinition = {
  label: "Mission",
  sections: [
    section("heat"),
    {
      id: "plan",
      label: "Plan B",
      fields: [
        {
          key: "planType",
          label: "Plan B",
          kind: "text",
          defaultValue: "backup",
          options: [{ value: "backup", label: "Backup" }]
        }
      ]
    }
  ]
};
const module = (id: string): SystemCompositionModule => ({
  id,
  label: id,
  kind: "book",
  requires: [],
  contentModules: [],
  groupPage: { sections: [section(id)] }
});
const variant = (id: string, key = id): SystemMechanicVariant => ({
  mechanic: id,
  variant: "custom",
  requires: [],
  groupPageChanges: { fields: [{ sectionId: "heat", field: { key, label: id, kind: "number" } }] }
});

it("composes independent fragments and variants without selection or declaration order precedence", () => {
  const before = JSON.stringify(base);
  const expected = composeGroupPage(
    base,
    [module("gold"), module("team")],
    [variant("countdown"), variant("teamwork")]
  );
  expect(composeGroupPage(base, [module("team"), module("gold")], [variant("teamwork"), variant("countdown")])).toEqual(
    expected
  );
  expect(expected!.sections.flatMap((section) => section.fields.map((field) => field.key))).toEqual([
    "heat",
    "countdown",
    "teamwork",
    "planType",
    "gold",
    "team"
  ]);
  expect(JSON.stringify(base)).toBe(before);
});

it("extends available choices, removes forbidden choices, and leaves absent base mechanics absent", () => {
  const addon = module("gold");
  addon.groupFieldOptions = [
    { key: "planType", options: [{ value: "belmont", label: "Belmont" }], removeValues: ["backup"] }
  ];
  const composed = composeGroupPage(base, [addon])!;
  const field = composed.sections[1].fields[0];
  expect(field.options).toEqual([{ value: "belmont", label: "Belmont" }]);
  expect(field.defaultValue).toBeUndefined();
  expect(composeGroupPage({ sections: [] }, [addon])!.sections).toEqual([section("gold")]);
});

it("refuses contradictory section, field, asset and option declarations", () => {
  expect(() => composeGroupPage(base, [module("heat")])).not.toThrow();
  const bad = module("heat");
  bad.groupPage!.sections[0].label = "Another heat";
  expect(() => composeGroupPage(base, [bad])).toThrow(/Conflicting group section/);
  expect(() => composeGroupPage(base, [], [variant("one", "same"), variant("two", "same")])).toThrow(
    /Conflicting group field/
  );
  expect(() =>
    composeGroupPage(base, [module("a"), { ...module("b"), groupPage: { sections: [section("b", "a")] } }])
  ).toThrow(/Duplicate group field/);
  const options = module("options");
  options.groupFieldOptions = [{ key: "planType", options: [{ value: "backup", label: "Different" }] }];
  expect(() => composeGroupPage(base, [options])).toThrow(/Conflicting group option/);
  const asset = { kind: "ride", label: "Rides", singularLabel: "Ride", sheet: { sections: [], lists: [] } };
  expect(() =>
    composeGroupPage({ sections: [], groupAssets: [asset] }, [
      { ...module("assets"), groupPage: { sections: [], groupAssets: [{ ...asset, label: "Different" }] } }
    ])
  ).toThrow(/Conflicting group asset/);
});

it("supports legacy full replacements but refuses two different replacements instead of picking the first", () => {
  const a = { ...variant("one"), groupPage: { sections: [section("heat")] } };
  const b = { ...variant("two"), groupPage: { sections: [section("different")] } };
  expect(composeGroupPage(base, [], [a])!.sections[0].fields.some((field) => field.key === "one")).toBe(true);
  expect(() => composeGroupPage(base, [], [a, b])).toThrow(/Conflicting group page replacements/);
  expect(composeGroupPage(undefined, [])).toBeUndefined();
});

it("refuses removing a section that a different active variant writes", () => {
  expect(() =>
    composeGroupPage(base, [], [variant("one"), { ...variant("two"), groupPageChanges: { removeSections: ["heat"] } }])
  ).toThrow(/Conflicting group field/);
});

it("retains a legacy starship kind when a supplement adds another shared asset kind", () => {
  const sheet = { sections: [], lists: [] };
  const addition = {
    ...module("rides"),
    groupPage: { sections: [], groupAssets: [{ kind: "ride", label: "Rides", singularLabel: "Ride", sheet }] }
  };
  expect(
    composeGroupPage({ sections: [], starshipSheet: sheet }, [addition])!.groupAssets!.map((asset) => asset.kind)
  ).toEqual(["starship", "ride"]);
});

it("refuses opposing field removals and replacements, including writes inside replacement sections", () => {
  expect(() =>
    composeGroupPage(base, [], [variant("one"), { ...variant("two"), groupPageChanges: { removeFields: ["one"] } }])
  ).toThrow(/Conflicting group field removal/);
  expect(() =>
    composeGroupPage(
      base,
      [],
      [
        variant("one"),
        {
          ...variant("two"),
          groupPageChanges: {
            sections: [{ id: "heat", label: "Heat", fields: [{ key: "one", label: "Different", kind: "number" }] }]
          }
        }
      ]
    )
  ).toThrow(/Conflicting group field replacement/);
});

const fixture = structuredClone(installToybox());
fixture.groupPage = base;
fixture.composition = {
  defaultBase: "first",
  bases: [
    { id: "first", label: "First", modules: ["first"] },
    {
      id: "second",
      label: "Second",
      modules: ["second"],
      groupPage: { label: "Team Sheet", sections: [section("teamwork")] }
    }
  ],
  modules: [
    {
      ...module("first"),
      groupPage: undefined,
      kind: "base",
      contentModules: fixture.contentModules.map((module) => module.id)
    },
    {
      ...module("second"),
      groupPage: undefined,
      kind: "base",
      contentModules: fixture.contentModules.map((module) => module.id)
    },
    module("gold")
  ]
};
let roomId: number;
beforeEach(() => {
  writeSystemBundle({ ...readSystemRepoDirectory(toyboxRepo()), system: fixture });
  registerSystem(fixture);
  db.prepare("DELETE FROM rooms").run();
  db.prepare(
    "INSERT OR IGNORE INTO accounts (id, username, password_hash, account_role) VALUES (831, 'group-gm', '', 'gm'), (832, 'group-player', '', 'player')"
  ).run();
  roomId = createRoom({
    name: "Team",
    system: fixture.id,
    theme: "used",
    gmAccountId: 831,
    configuration: { base: "second", modules: [], resolutions: {} }
  });
  db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, 832, 'player')").run(roomId);
});

it("accepts strict additive group declarations and rejects duplicate fields at installation", () => {
  expect(gameSystemSchema.parse(fixture).composition).toEqual(fixture.composition);
  refuseUninstallableBundle({ system: fixture });
  const bad = structuredClone(fixture);
  bad.composition!.modules[2].groupPage!.sections = [
    ...bad.composition!.modules[2].groupPage!.sections,
    section("other", "gold")
  ];
  expect(() => refuseUninstallableBundle({ system: bad })).toThrow(/Duplicate group field/);
});

it("renames choice references in base, module and mechanic group fragments while keeping saved keys", () => {
  const content = readSystemRepoDirectory(toyboxRepo());
  content.system = structuredClone(fixture);
  const choiceSection = {
    id: "choice",
    label: "Choice",
    fields: [
      {
        key: "saved.key",
        label: "Choice",
        kind: "text" as const,
        options: [{ value: "toybox/choice", label: "Choice" }]
      }
    ]
  };
  content.system.composition!.bases[1].groupPage!.sections = [
    ...content.system.composition!.bases[1].groupPage!.sections,
    choiceSection
  ];
  content.system.composition!.modules[2].groupFieldOptions = [
    { key: "saved.key", options: [{ value: "toybox/second", label: "Second" }], removeValues: ["toybox/choice"] }
  ];
  content.system.composition!.mechanicVariants = [
    { mechanic: "counter", variant: "one", requires: [], groupPageChanges: { sections: [choiceSection] } }
  ];
  const renamed = renameSystem(content, "renamed").system;
  expect(renamed.composition!.bases[1].groupPage!.sections[1].fields[0]).toMatchObject({
    key: "saved.key",
    options: [{ value: "renamed/choice" }]
  });
  expect(renamed.composition!.modules[2].groupFieldOptions![0]).toMatchObject({
    key: "saved.key",
    options: [{ value: "renamed/second" }],
    removeValues: ["renamed/choice"]
  });
  expect(renamed.composition!.mechanicVariants![0].groupPageChanges!.sections![0].fields[0].options![0].value).toBe(
    "renamed/choice"
  );
});

it("serves the selected base and enabled supplements through HTTP, preserving manual state and GM/revision boundaries", async () => {
  const app = express();
  app.use(express.json());
  app.use((req: AuthedRequest, _res, next) => {
    const id = Number(req.headers["test-account"]);
    if ([831, 832].includes(id))
      req.account = { id, username: "test", isAdmin: false, role: id === 831 ? "gm" : "player" };
    next();
  });
  app.use(groupRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/rooms/${roomId}/group`;
  const request = (account: number, state: unknown, revision: number) =>
    fetch(url, {
      method: "PATCH",
      headers: { "test-account": String(account), "Content-Type": "application/json" },
      body: JSON.stringify({ state, revision })
    });
  try {
    expect((await fetch(url)).status).toBe(401);
    const initial = await (await fetch(url, { headers: { "test-account": "832" } })).json();
    expect(initial.definition).toMatchObject({ label: "Team Sheet", sections: [section("teamwork")] });
    const state = { teamwork: 2, legacy: "retain", bullet: true, planType: "manually annotated" };
    expect((await request(832, state, 0)).status).toBe(403);
    expect((await request(831, state, 0)).status).toBe(200);
    expect((await request(831, { teamwork: 6 }, 0)).status).toBe(409);
    expect(setRoomSystemConfiguration(roomId, { base: "second", modules: ["gold"], resolutions: {} }, 0)).toMatchObject(
      { revision: 1 }
    );
    const current = await (await fetch(url, { headers: { "test-account": "832" } })).json();
    expect(current.definition.sections.map((section: { id: string }) => section.id)).toEqual(["teamwork", "gold"]);
    expect(current.state).toEqual(state);
    expect(systemForRoom(roomId).groupPage!.sections).toEqual(current.definition.sections);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});
