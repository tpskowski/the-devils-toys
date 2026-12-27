// Cross-room supplements and skipped wizard steps. The local fixture is
// extended as declarative data, then installed through the public API.
import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { compare } from "./room-cases.mjs";
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
const s = JSON.parse(strFromU8(files["system.json"]));
const details = s.characterSheet.sections.find((section) => section.id === "details");
const ladder = [{ atLeast: 1, value: 1 }];
details.fields.push(
  { key: "rested", label: "Rested", kind: "checkbox" },
  { key: "report", label: "Report", kind: "textarea" }
);
details.fields.find((f) => f.key === "knacks").entryMarking = {
  categories: ["Gift"],
  label: "Ready",
  field: "coin",
  action: "Mark",
  ladder
};
details.recovery = {
  label: "Rest",
  pools: [
    { current: "hpCurrent", maximum: "hpMax" },
    { current: "nerveCurrent", maximum: "nerveMax" }
  ],
  clear: ["deprived"],
  limits: [
    { field: "criticalDamage", allow: ["hpCurrent"] },
    { field: "deprived", allow: [] }
  ],
  partial: {
    reportField: "report",
    options: [
      {
        label: "Camp",
        usedField: "rested",
        clearOne: true,
        rolls: [
          { current: "hpCurrent", sides: 6 },
          { current: "nerveCurrent", sides: 6, bonusDice: ["Spark"] }
        ]
      }
    ]
  }
};
s.composition = {
  defaultBase: "home",
  offerSupplements: true,
  bases: [{ id: "home", label: "Home", modules: ["home"] }],
  modules: [
    { id: "home", kind: "base", label: "Home", requires: [], contentModules: ["toybox/core"] },
    {
      id: "talents",
      kind: "mechanic",
      label: "Skills",
      requires: [],
      contentModules: [],
      characterSheet: {
        protect: true,
        scope: "character",
        addToSheet: "Training",
        sections: [{ id: "extra", label: "Skills", fields: [{ key: "aim", kind: "number", label: "Aim" }] }]
      }
    },
    {
      id: "guild",
      kind: "book",
      label: "Guild",
      requires: ["talents"],
      contentModules: ["toybox/gm"],
      characterSheet: {
        specialties: { step: "train", group: "Archer", like: "armor", ratings: { aim: [] } },
        spendOptions: { coin: [{ label: "Lesson", cost: 1 }] },
        entryCategories: { knacks: ["Rank one"] }
      }
    }
  ]
};
s.characterCreation = {
  label: "Training",
  steps: [
    {
      kind: "derive",
      id: "train",
      label: "Train",
      derive: [{ key: "armor", op: "constant", value: 3 }],
      selection: {
        multiplier: 2,
        countField: "trade",
        counts: { Archer: 1 },
        groupField: "trade",
        groupMinimum: 1,
        groups: { Archer: { fields: [], specialties: { armor: [] } } }
      }
    },
    {
      kind: "grant",
      id: "grant",
      label: "Talents",
      entryInto: { field: "knacks" },
      entryChoices: {
        ratingStep: "train",
        entryText: "Rank one",
        maximum: 2,
        requires: { field: "trade", value: "Archer" },
        common: ["Block"],
        byRating: { armor: [] },
        marking: { label: "Ready", field: "coin", ladder }
      }
    }
  ]
};
s.entryCatalogues = [
  {
    fieldKey: "knacks",
    options: [
      {
        id: "arrow",
        title: "Arrow",
        text: "Rank one\nShoot",
        requires: ["talents"],
        startingChoice: { step: "grant", rating: "aim" }
      }
    ]
  }
];
files["system.json"] = strToU8(JSON.stringify(s));
await compare(
  "book dependencies and creation grants",
  async ({ save, action, post, get, prefix, player, gm, base }) => {
    const form = new FormData();
    form.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
    const response = await fetch(base + "/api/admin/systems", {
      method: "POST",
      headers: { cookie: gm.cookie },
      body: form
    });
    assert.equal(response.status, 200, await response.text());
    const list = prefix + "/characters",
      config = prefix + "/system-configuration";
    const configure = (modules, revision = 0, status = 200) =>
      action("PATCH", config, { configuration: { base: "home", modules, resolutions: {} }, revision }, status);
    save("direct mechanic", await configure(["talents"], 0, 400));
    const before = await get(list, player);
    assert.deepEqual(before.ruleContextChoices.sheetOptions, []);
    save("without book", before);
    const sheet = { trade: "Archer", coin: 2, hpCurrent: 1, hpMax: 2, nerveCurrent: 0, nerveMax: 9 };
    const make = async (name, values = {}) =>
      (await post(list, { name, sheet: { ...sheet, ...values } }, 201, player)).character;
    const hero = await make("Robin");
    const path = list + "/" + hero.id;
    const edit = (v, status = 200) => action("PATCH", path, v, status, player);
    const roll = (stepId, options = {}, status = 200) =>
      post(path + "/creation/roll", { stepId, expectedRuns: 0, ...options }, status, player);
    const skip = (stepId, skip) => action("PATCH", path + "/creation", { stepId, skip }, 200, player);
    save("no specialty", await roll("train", { selectedRatings: ["aim"] }, 400));
    save("enable", await configure(["guild"]));
    const visible = await get(list, player);
    assert.deepEqual(visible.ruleContextChoices.sheetOptions, [{ id: "talents", label: "Skills", group: "Training" }]);
    assert.deepEqual(visible.creationDefinition.specialtyLabels, { aim: "Aim" });
    assert.deepEqual(visible.sheetDefinition.protectedFields, [{ key: "aim", label: "Aim" }]);
    save("with book", visible);
    assert.deepEqual((await get(config)).booksInUse, []);
    assert(!Object.hasOwn(await get(config, player), "booksInUse"));
    const trained = await roll("train", { selectedRatings: ["aim"] });
    save("specialty", trained);
    assert.equal(trained.character.sheet.aim, 6);
    const locks = await get(config);
    assert.deepEqual(locks.booksInUse, ["talents", "guild"]);
    save("in use", locks);
    save("old editor", await edit({ sheet: hero.sheet, expectedEncounterValues: {} }, 409));
    const merged = await edit({ sheet: { ...hero.sheet, notes: "Hello" }, expectedEncounterValues: { aim: null } });
    assert.equal(merged.character.sheet.aim, 6);
    save("concurrent update", merged);
    save("hidden but required", await skip("train", true));
    assert.deepEqual((await get(config)).booksInUse, locks.booksInUse);
    save("blocked by skipped draft", await configure([], 1, 409));
    save("restore training", await skip("train", false));
    const picked = { selectedEntries: ["Arrow"], markedEntries: ["Arrow"] };
    const grant = await roll("grant", picked);
    save("new grant", grant);
    const arrow = grant.character.sheet.knacks[0];
    assert.equal(arrow.creationGrant, JSON.stringify(["grant", "Arrow"]));
    assert.equal(arrow.text, "Rank one · Ready\nShoot");
    save("old entries editor", await edit({ sheet: merged.character.sheet, expectedEncounterValues: { aim: 6 } }, 409));
    const manual = { title: "Arrow", catalogueId: "arrow", text: "Rank one\nShoot" };
    const custom = { ...arrow, text: arrow.text + "\nKeep this note" };
    save("annotated", await edit({ sheet: { ...grant.character.sheet, knacks: [custom, manual] } }));
    const again = await roll("grant", { ...picked, expectedRuns: 1 });
    assert.deepEqual(again.character.sheet.knacks, [manual, custom]);
    save("annotated after reroll", again);
    const removed = await skip("grant", true);
    assert.deepEqual(removed.character.sheet.knacks, [manual]);
    save("manual copy", removed);
    save("restore grant", await skip("grant", false));
    const reset = await roll("train", { selectedRatings: ["armor"], expectedRuns: 1 });
    assert.deepEqual(reset.character.sheet.knacks, [manual, { title: "Notes — Arrow", text: "Keep this note" }]);
    save("prune with notes", reset);
    save("catalogue dependency", await configure([], 1, 409));
    save("remove last copy", await edit({ sheet: { ...reset.character.sheet, knacks: [] } }));
    await post(path + "/creation/finish", {}, 200, player);
    assert.deepEqual((await get(config)).booksInUse, []);
    save("released", await get(config));
    const injured = await make("Camp", { criticalDamage: true });
    const blocked = await make("Camp", { criticalDamage: true, deprived: true });
    const rest = (pc, extra = {}, status = 200) =>
      post(
        list + "/" + pc.id + "/recovery",
        { section: "details", option: "rested", bonuses: [], lastReport: "", requestId: crypto.randomUUID(), ...extra },
        status,
        player
      );
    save("no eligible pools", await rest(blocked, {}, 400));
    save("bonus needs pool", await rest(injured, { bonuses: ["Spark"] }, 400));
    const healed = (await rest(injured)).character.sheet;
    assert.equal(healed.hpCurrent, 2);
    assert.equal(healed.nerveCurrent, 0);
    assert.equal(healed.rested, true);
    assert.equal(healed.criticalDamage, true);
  }
);
