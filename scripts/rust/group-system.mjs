// Install an in-memory two-book variation of Toybox. A profile, an item and a
// Director section are tied to a removable module.
import { bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import assert from "node:assert/strict";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
const s = JSON.parse(strFromU8(files["system.json"]));
const { starshipSheet } = s.groupPage;
delete s.groupPage.starshipSheet;
s.composition = {
  defaultBase: "home",
  offerSupplements: true,
  bases: [{ id: "home", label: "Home", modules: ["toybox/home"] }],
  modules: [
    { id: "toybox/home", label: "Home", kind: "base", requires: [], contentModules: ["toybox/core"] },
    {
      id: "toybox/extra",
      label: "Extra",
      kind: "book",
      requires: [],
      contentModules: ["toybox/gm"],
      groupPage: {
        groupAssets: [{ kind: "starship", label: "Starships", singularLabel: "Starship", sheet: starshipSheet }],
        sections: [
          {
            id: "notes",
            label: "Notes",
            visibility: "gm",
            fields: [{ key: "$director.secret", label: "Secret", kind: "text" }]
          }
        ]
      }
    }
  ]
};
const basic = {
  sections: [
    { id: "moving", label: "Stats", fields: [{ key: "speed", label: "Speed", kind: "number", defaultValue: 2 }] }
  ],
  lists: []
};
s.groupPage.groupAssets = [
  {
    kind: "cart",
    label: "Carts",
    singularLabel: "Cart",
    sheet: basic,
    defaultProfile: "basic",
    profiles: [
      { id: "basic", label: "Basic", requires: ["toybox/home"], sheet: basic },
      { id: "fast", label: "Fast", requires: ["toybox/extra"], sheet: basic }
    ]
  }
];
s.groupPage.hirelings.creationRoll = {
  abilities: [{ currentKey: "muscleCurrent", maximumKey: "muscleMax", dice: "3d6" }],
  hitProtection: { currentKey: "hpCurrent", maximumKey: "hpMax", dice: "1d6" },
  weapon: "A stick",
  finishingTouches: {
    section: "Character Creation",
    firstNames: ["Names (d6)"],
    lastName: "Names (d6)",
    details: ["Road Knacks (d6)"]
  }
};
const items = JSON.parse(strFromU8(files["items.json"]));
const restricted = items.lists.inventory[0];
restricted.requires = ["toybox/extra"];
files["items.json"] = strToU8(JSON.stringify(items));
files["system.json"] = strToU8(JSON.stringify(s));

export async function installBooks(base, gm) {
  const form = new FormData();
  form.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
  const res = await fetch(base + "/api/admin/systems", {
    method: "POST",
    body: form,
    headers: { cookie: gm.cookie }
  });
  assert.equal(res.status, 200, await res.text());
}
export { restricted };
