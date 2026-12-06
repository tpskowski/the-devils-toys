import { beforeAll, expect, it } from "vitest";
import { characterEntryChoices, newCharacterRuleContext, resolveCharacterContext } from "@devils-toys/shared";
import { db } from "./db.js";
import { installToybox } from "./test-fixture.js";
import { buildSystemBundle, readSystemBundle, renameSystem } from "./system-bundles.js";
import { refuseUninstallableBundle, systemContentFor, writeSystemBundle } from "./system-install.js";
import { registerSystem } from "./systems.js";
import { createRoom } from "./rooms.js";
import { characterItemsFor } from "./character-items.js";
import { characterAdmission } from "./character-context.js";
import { updateCharacter } from "./characters.js";

installToybox();
const content = renameSystem(systemContentFor("toybox"), "entry-box");
const system = content.system;
system.characterSheet.sections = [
  ...system.characterSheet.sections,
  {
    id: "talents",
    label: "Talents",
    fields: [{ key: "talents", label: "Talents", kind: "entries" }]
  }
];
system.composition = {
  defaultBase: "core",
  bases: [{ id: "core", label: "Core", modules: ["entry-box/core"], characterRequires: ["entry-box/rules"] }],
  modules: [
    { id: "entry-box/core", label: "Core", kind: "base", requires: ["entry-box/rules"], contentModules: [] },
    { id: "entry-box/rules", label: "Core rules", kind: "mechanic", requires: [], contentModules: [] },
    { id: "entry-box/extra", label: "Extra book", kind: "book", requires: ["entry-box/powers"], contentModules: [] },
    { id: "entry-box/powers", label: "Powers", kind: "mechanic", requires: [], contentModules: [] },
    {
      id: "entry-box/role",
      label: "Isolated role",
      kind: "role",
      requires: ["entry-box/powers"],
      contentModules: [],
      characterOptions: [
        { id: "entry-box/role", fieldKey: "role", label: "Isolated role", requires: ["entry-box/powers"] }
      ]
    }
  ]
};
system.entryCatalogues = [
  {
    fieldKey: "talents",
    options: [
      { id: "entry-box/ordinary", title: "Ordinary", text: "Ordinary rules.", requires: ["entry-box/rules"] },
      {
        id: "entry-box/shared",
        title: "Shared",
        text: "Role or book.",
        requires: ["entry-box/powers"],
        providers: ["entry-box/extra", "entry-box/role"]
      },
      {
        id: "entry-box/book-only",
        title: "Book only",
        text: "Requires the whole book.",
        providers: ["entry-box/extra"]
      }
    ]
  }
];
const base = { base: "core", modules: [] as string[], resolutions: {} };
const isolated = { ...base, modules: ["entry-box/role"] };
const expanded = { ...base, modules: ["entry-box/extra"] };
const chosen = {
  talents: [{ title: "Edited by hand", text: "Still linked to the printed source.", catalogueId: "entry-box/shared" }]
};
const context = newCharacterRuleContext(system, base);
let coreRoom: number;
let expandedRoom: number;

beforeAll(() => {
  content.items.lists = {
    ...content.items.lists,
    inventory: [
      ...content.items.lists.inventory,
      {
        ...content.items.lists.inventory[0],
        id: "entry-box/extra-gear",
        label: "Extra gear",
        requires: ["entry-box/extra"]
      }
    ]
  };
  const installed = readSystemBundle(buildSystemBundle(content));
  refuseUninstallableBundle(installed);
  writeSystemBundle(installed);
  registerSystem(installed.system);
  db.prepare("INSERT INTO systems (id, name, origin, manifest_json) VALUES (?, ?, 'installed', '{}')").run(
    system.id,
    system.name
  );
  db.prepare(
    "INSERT INTO accounts (id, username, password_hash, account_role) VALUES (840, 'catalogue-gm', '', 'gm')"
  ).run();
  coreRoom = createRoom({ name: "Core", system: system.id, gmAccountId: 840, theme: "used" });
  expandedRoom = createRoom({
    name: "Expanded",
    system: system.id,
    gmAccountId: 840,
    theme: "used",
    configuration: expanded
  });
});

it("filters choices by mandatory requirements and alternative providers", () => {
  const ids = (configuration: typeof base) =>
    characterEntryChoices(system, configuration).talents.map((option) => option.id);
  expect(ids(base)).toEqual(["entry-box/ordinary"]);
  expect(ids(isolated)).toEqual(["entry-box/ordinary", "entry-box/shared"]);
  expect(ids(expanded)).toEqual(["entry-box/ordinary", "entry-box/shared", "entry-box/book-only"]);
});

it("uses an admitted isolated Role as the provider without enabling the book", () => {
  const resolved = resolveCharacterContext(system, isolated, { ...chosen, role: "entry-box/role" }, context);
  expect(resolved.missingModules).toEqual([]);
  expect(resolved.requiredModules).toContain("entry-box/role");
  expect(resolved.requiredModules).not.toContain("entry-box/extra");
});

it("reuses a required provider independently of the order of entries on the sheet", () => {
  const fixture = structuredClone(system);
  fixture.entryCatalogues![0].options.push({
    id: "entry-box/role-only",
    title: "Isolated role entry",
    text: "Provided by the isolated role.",
    providers: ["entry-box/role"]
  });
  const crossover = { ...base, modules: ["entry-box/extra", "entry-box/role"] };
  const shared = chosen.talents[0];
  const roleOnly = { catalogueId: "entry-box/role-only" };
  for (const talents of [
    [shared, roleOnly],
    [roleOnly, shared]
  ]) {
    const result = resolveCharacterContext(fixture, crossover, { talents }, context);
    expect(result.requiredModules).toEqual(["entry-box/powers", "entry-box/role", "entry-box/rules"]);
    expect(resolveCharacterContext(fixture, isolated, { talents }, result.context).missingModules).toEqual([]);
  }
});

it("uses a stable provider when entries with overlapping alternatives are reordered", () => {
  const fixture = structuredClone(system);
  fixture.entryCatalogues![0].options.push({
    id: "entry-box/alternate",
    title: "Alternate entry",
    text: "Provided by either module.",
    providers: ["entry-box/role", "entry-box/extra"]
  });
  const crossover = { ...base, modules: ["entry-box/extra", "entry-box/role"] };
  const shared = chosen.talents[0];
  const alternate = { catalogueId: "entry-box/alternate" };
  for (const talents of [
    [shared, alternate],
    [alternate, shared]
  ]) {
    expect(resolveCharacterContext(fixture, crossover, { talents }, context).requiredModules).toEqual([
      "entry-box/powers",
      "entry-box/role",
      "entry-box/rules"
    ]);
  }
});

it("refuses a source-linked entry in a room without its dependencies", () => {
  const row = {
    id: 0,
    system: system.id,
    sheet_json: JSON.stringify(chosen),
    rule_context_json: JSON.stringify(context)
  };
  expect(characterAdmission(row, coreRoom).allowed).toBe(false);
  expect(characterAdmission(row, expandedRoom).allowed).toBe(true);
});

it("prefers a canonical Role ID over another module's legacy alias", () => {
  const fixture = structuredClone(system);
  const modules = fixture.composition!.modules;
  modules.find((module) => module.id === "entry-box/extra")!.characterOptions = [
    {
      id: "entry-box/alternate-role",
      fieldKey: "role",
      label: "Alternate role",
      requires: [],
      aliases: ["entry-box/role", "Old Role"],
      combinesWith: { fieldKey: "trope", label: "Combined Role" }
    }
  ];
  modules.find((module) => module.id === "entry-box/role")!.characterOptions![0].aliases = ["Old Role"];

  const canonical = resolveCharacterContext(fixture, isolated, { role: "entry-box/role" }, context);
  expect(canonical.requiredModules).toContain("entry-box/role");
  expect(canonical.requiredModules).not.toContain("entry-box/extra");
  expect(canonical.missingModules).toEqual([]);
  expect(() => resolveCharacterContext(fixture, isolated, { role: "Old Role" }, context)).toThrow(
    /ambiguous legacy option/
  );
});

it("enforces catalogue dependencies on actual sheet saves and preserves editable source entries", () => {
  const id = Number(
    db
      .prepare(
        "INSERT INTO characters (origin_room_id, system, owner_account_id, name, sheet_json, rule_context_json) VALUES (?, ?, 840, 'Catalogue character', '{}', ?)"
      )
      .run(expandedRoom, system.id, JSON.stringify(context)).lastInsertRowid
  );
  db.prepare("UPDATE rooms SET show_other_room_characters = 1 WHERE id = ?").run(coreRoom);
  expect(updateCharacter(840, coreRoom, id, { sheetPatch: chosen })).toMatchObject({ status: 409 });
  expect(
    updateCharacter(840, expandedRoom, id, {
      sheetPatch: { talents: [{ catalogueId: "invented", title: "Forged", text: "" }] }
    })
  ).toMatchObject({ status: 400 });
  const saved = updateCharacter(840, expandedRoom, id, { sheetPatch: chosen });
  expect(saved).toMatchObject({ character: { sheet: chosen } });
  expect(
    JSON.parse(
      (db.prepare("SELECT sheet_json FROM characters WHERE id = ?").get(id) as { sheet_json: string }).sheet_json
    )
  ).toEqual(chosen);
  expect(
    characterAdmission(
      { id, system: system.id, sheet_json: JSON.stringify(chosen), rule_context_json: JSON.stringify(context) },
      coreRoom
    ).allowed
  ).toBe(false);
});

it("retains unrestricted manual entries and rejects a forged catalogue id", () => {
  expect(
    resolveCharacterContext(system, base, { talents: [{ title: "Freeform", text: "Manual effect." }] }, context)
      .missingModules
  ).toEqual([]);
  expect(() => resolveCharacterContext(system, expanded, { talents: [{ catalogueId: "invented" }] }, context)).toThrow(
    /Unknown catalogue entry/
  );
});

it("filters installed gear for the room and uses the default base in a pool", () => {
  const ids = (room?: number) => characterItemsFor(system.id, room).inventory.map((item) => item.id);
  expect(ids()).not.toContain("entry-box/extra-gear");
  expect(ids(coreRoom)).not.toContain("entry-box/extra-gear");
  expect(ids(expandedRoom)).toContain("entry-box/extra-gear");
  expect(ids(coreRoom).length).toBeGreaterThan(0);
});

it.each([
  [
    "missing field",
    (copy: typeof content) => {
      copy.system.entryCatalogues![0].fieldKey = "absent";
    },
    /needs an entries field/
  ],
  [
    "wrong field kind",
    (copy: typeof content) => {
      copy.system.entryCatalogues![0].fieldKey = "role";
    },
    /needs an entries field/
  ],
  [
    "unknown requirement",
    (copy: typeof content) => {
      copy.system.entryCatalogues![0].options[0].requires = ["missing"];
    },
    /Unknown entry catalogue dependency/
  ],
  [
    "unknown provider",
    (copy: typeof content) => {
      copy.system.entryCatalogues![0].options[0].providers = ["missing"];
    },
    /Unknown entry catalogue dependency/
  ],
  [
    "duplicate entry",
    (copy: typeof content) => {
      copy.system.entryCatalogues![0].options.push(copy.system.entryCatalogues![0].options[0]);
    },
    /Duplicate catalogue entry/
  ],
  [
    "duplicate catalogue",
    (copy: typeof content) => {
      copy.system.entryCatalogues!.push(copy.system.entryCatalogues![0]);
    },
    /Duplicate entry catalogue field/
  ]
])("refuses %s at the real installation boundary", (_name, change, message) => {
  const copy = structuredClone(content);
  change(copy);
  expect(() => refuseUninstallableBundle(copy)).toThrow(message);
});

it("refuses unknown gear dependencies while reading a bundle", () => {
  const copy = structuredClone(content);
  copy.items.lists.inventory[0].requires = ["missing"];
  expect(() => readSystemBundle(buildSystemBundle(copy))).toThrow(/dependency/);
});

it("renames composition, catalogue and gear references together", () => {
  const copy = renameSystem(content, "renamed-box");
  const reread = readSystemBundle(buildSystemBundle(copy));
  expect(() => refuseUninstallableBundle(reread)).not.toThrow();
  const namespaced = JSON.stringify({
    composition: reread.system.composition,
    entries: reread.system.entryCatalogues,
    items: reread.items
  });
  expect(namespaced).not.toContain("entry-box/");
  expect(characterEntryChoices(reread.system, { ...isolated, modules: ["renamed-box/role"] }).talents).toHaveLength(2);
  expect(
    resolveCharacterContext(
      reread.system,
      { ...expanded, modules: ["renamed-box/extra"] },
      { talents: [{ catalogueId: "renamed-box/shared" }] },
      context
    ).missingModules
  ).toEqual([]);
});

it("renames namespaced mode choices and sheet defaults without renaming storage keys", () => {
  const copy = structuredClone(content);
  const field = {
    key: "flavor",
    label: "Flavor",
    kind: "text" as const,
    defaultValue: "entry-box/value",
    options: [{ value: "entry-box/value", label: "Choice" }]
  };
  copy.system.characterSheet.sections = [
    ...copy.system.characterSheet.sections,
    { id: "flavor-section", label: "Flavor", fields: [field] }
  ];
  copy.system.composition!.bases[0].characterSheet = copy.system.characterSheet;
  copy.system.composition!.modules[3].mechanics = [
    { id: "entry-box/mechanic", variant: "entry-box/variant", scope: "character" }
  ];
  copy.system.composition!.modules[3].characterSheet = {
    sections: [{ id: "extra-section", label: "Extra", fields: [field] }]
  };
  copy.system.composition!.mechanicVariants = [
    {
      mechanic: "entry-box/mechanic",
      variant: "entry-box/variant",
      requires: ["entry-box/powers"],
      characterSheet: { fields: [{ sectionId: "talents", field }] }
    }
  ];
  copy.system.composition!.modes = [
    {
      id: "entry-box/play",
      label: "Play",
      moduleId: "entry-box/extra",
      default: "entry-box/online",
      choices: [
        {
          id: "entry-box/online",
          label: "Online",
          characterResolutions: { "entry-box/mechanic": "entry-box/variant" },
          characterLink: {
            label: "Pair",
            sharedFields: ["talents"],
            characterResolutions: { "entry-box/mechanic": "entry-box/variant" }
          }
        }
      ]
    }
  ];
  const renamed = readSystemBundle(buildSystemBundle(renameSystem(copy, "renamed-box")));
  expect(() => refuseUninstallableBundle(renamed)).not.toThrow();
  expect(
    JSON.stringify({ sheet: renamed.system.characterSheet, composition: renamed.system.composition })
  ).not.toContain("entry-box/");
  expect(renamed.system.characterSheet.sections.at(-1)!.fields[0].key).toBe("flavor");
  expect(renamed.system.composition!.modes![0].choices[0].characterLink!.sharedFields).toEqual(["talents"]);
});
