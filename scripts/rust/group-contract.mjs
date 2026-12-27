// Install an in-memory two-book variation of Toybox. A profile, an item and a
// Director section are tied to a removable module.
import { runSmoke, bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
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
async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = [];
  await runSmoke(
    (native ? "Rust" : "Node") + " roster privacy, group documents and items",
    async ({ setup, redeem, base, dataDir }) => {
      const gm = await setup("Keeper", "long-enough-password");
      const form = new FormData();
      form.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
      const res = await fetch(base + "/api/admin/systems", {
        method: "POST",
        body: form,
        headers: { cookie: gm.cookie }
      });
      assert.equal(res.status, 200, await res.text());
      const call = async (method, url, body, status = 200, u = gm) => {
        const response = await fetch(base + url, { method, body: JSON.stringify(body), headers: u.headers });
        const text = await response.text();
        assert.equal(response.status, status, url + ": " + text.slice(0, 290));
        return response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
      };
      const configuration = (...modules) => ({ base: "home", modules, resolutions: {} });
      const room = (await call("POST", "/api/rooms", { system: "toybox", name: "Bench" }, 201)).room.id;
      const prefix = "/api/rooms/" + room;
      const player = await redeem(
        (await call("POST", prefix + "/invitations", { username: "Traveller" }, 201)).invitation.token,
        "other-long-password"
      );
      const books = prefix + "/system-configuration";
      const get = (url, user = gm) => call("GET", url, undefined, 200, user);
      const change = (data, status = 200, user = gm) => call("PATCH", books, data, status, user);

      const group = prefix + "/group",
        panel = prefix + "/items";
      const post = (path, body, status = 201, u = gm) => call("POST", path, body, status, u);
      const patch = (path, body, status = 200, u = gm) => call("PATCH", path, body, status, u);
      const remove = (path, status = 200) => call("DELETE", path, undefined, status);
      const read = (u = gm) => get(group, u);
      const add = (key, v, status, u) => post(group + "/" + key, v, status, u);
      const one = await read();
      const again = await read(player);
      results.push(
        one,
        again,
        await get(panel),
        await patch(group, { state: {} }, 403, player),
        await patch(group, {}, 400),
        await patch(group, { updatedAt: null, state: {} }, 409)
      );
      const hire = (await post(group + "/hirelings/roll", {}, 200, player)).hireling;
      assert.equal(hire.muscleMax, hire.muscleCurrent);
      assert(hire.hpMax >= 1 && hire.hpMax <= 6);
      assert.deepEqual(hire.inventory, ["A stick"]);
      assert(hire.name && hire.details);
      results.push(Object.keys(hire).sort());
      const cart = await add("assets", { name: " Cart ", kind: "cart", sheet: { cargo: ["rope"] } });
      assert.equal(cart.asset.sheet.speed, 2);
      const pathOf = group + "/assets/" + cart.asset.id;
      results.push(
        cart,
        await add("assets", { kind: "cart", sheet: { $profile: "fast" } }, 400),
        await add("assets", {}, 404),
        await patch(pathOf, { sheet: { $profile: "fast" } }, 400),
        await patch(pathOf, { name: "Renamed", revision: cart.asset.revision }),
        await patch(pathOf, { name: "Lost", revision: cart.asset.revision }, 409)
      );
      const saved = await patch(group, {
        state: { "$director.secret": "Private", plain: "public", "$director.core.heat-state": "fake" },
        revision: one.revision
      });
      assert(!("$director.core.heat-state" in saved.state));
      results.push(
        saved,
        await patch(group, { state: {}, revision: one.revision }, 409),
        await patch(group, { state: { ok: true }, revision: saved.revision })
      );
      const first = await read(player);
      assert(!JSON.stringify(first).includes("Private"));
      assert.equal((await read()).state["$director.secret"], "Private");
      results.push(first);
      for (const key of ["hirelings", "obligations"]) {
        const singular = key.slice(0, -1);
        const body = { name: "First", sheet: { hpCurrent: 2 }, owedTo: " Patron ", details: " dues ", amount: " 5 " };
        results.push(await add(key, body, 403, player), await add(key, { name: 123 }, 400));
        const a = (await add(key, body))[singular];
        const b = (await add(key, { name: "Second" }))[singular];
        const uri = group + "/" + key + "/" + a.id;
        results.push(
          a,
          b,
          await patch(uri, { name: "Changed", revision: a.revision }),
          await patch(uri, { revision: a.revision }, 409),
          await patch(group + "/order", { kind: key, ids: [b.id, 9999] }),
          await read(),
          await remove(uri),
          await remove(uri, 404)
        );
      }
      results.push(await patch(group + "/order", { kind: "bad", ids: [1] }, 400));
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        const hidden = Number(
          db
            .prepare("INSERT INTO group_assets(room_id,name,kind,sheet_json,sort_order) VALUES(?,'Hidden','cart',?,84)")
            .run(room, JSON.stringify({ $profile: "fast" })).lastInsertRowid
        );
        assert(!(await read()).assets.some((v) => v.id === hidden));
        results.push(
          await patch(group + "/assets/" + hidden, { name: "Overwrite" }, 404),
          await remove(group + "/assets/" + hidden, 404),
          await patch(group + "/order", { kind: "assets", ids: [hidden, 999, cart.asset.id] })
        );
        assert.equal(db.prepare("SELECT sort_order FROM group_assets WHERE id=?").get(hidden).sort_order, 84);
      } finally {
        db.close();
      }
      const twin = (await post("/api/rooms", { system: "toybox", name: "Twin" })).room;
      const club = panel + "/" + encodeURIComponent(restricted.id);
      const enable = { configuration: configuration("toybox/extra"), revision: 0 };
      results.push(await post(club + "/customise", {}, 404), await change(enable));
      const after = await read(player);
      assert(!JSON.stringify(after).includes("Private"));
      assert(after.assets.some((v) => v.name === "Hidden"));
      results.push(after, await read(), await add("assets", { name: "Ship", sheet: { holds: ["crate", ""] } }));
      const copy = await post(club + "/customise", {});
      assert.deepEqual(copy.item.requires, ["toybox/extra"]);
      const send = { roomId: twin.id, itemIds: [copy.item.id] };
      const item = {
        listKey: "inventory",
        name: "  Fishing spear ",
        spec: "d8, bulky",
        detail: "Wood",
        category: "Weapons"
      };
      const fresh = await post(panel, item);
      const target = panel + "/" + encodeURIComponent(fresh.item.id);
      results.push(
        copy,
        fresh,
        await post(panel, { ...item, name: "fishing SPEAR" }, 409),
        await post(panel, { ...item, listKey: "bad" }, 400),
        await patch(target, { ...item, name: "Bone knife", spec: "d4" }),
        await get(panel),
        await post(panel + "/copy-to", send, 409),
        await post(panel + "/copy-to", { ...send, itemIds: ["wrong"] }, 404)
      );
      await patch("/api/rooms/" + twin.id + "/system-configuration", enable);
      results.push(
        await post(panel + "/copy-to", send),
        await get("/api/rooms/" + twin.id + "/items"),
        await post(club + "/restore", {}, 204),
        await post(club + "/retire", {}, 204),
        await remove(pathOf),
        await read()
      );
      const revision = (await read()).revision;
      const codes = await Promise.all(
        ["one", "two"].map(
          async (label) =>
            (
              await fetch(base + group, {
                method: "PATCH",
                headers: gm.headers,
                body: JSON.stringify({ revision, state: { label } })
              })
            ).status
        )
      );
      assert.deepEqual(codes.sort(), [200, 409]);
      assert.equal((await read()).state["$director.secret"], "Private");
    }
  );
  return JSON.parse(JSON.stringify(results, (k, v) => (["updatedAt", "createdAt"].includes(k) ? undefined : v)));
}
const before = await run(false);
const after = await run(true);
assert.equal(after.length, before.length);
for (const [i, reference] of before.entries()) assert.deepEqual(after[i], reference, "case " + i);
console.log("Matched " + before.length + " group and room catalog cases and concurrent revision checks.");
