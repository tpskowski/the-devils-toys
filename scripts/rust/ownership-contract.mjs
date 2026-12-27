import { runSmoke, bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
const s = JSON.parse(strFromU8(files["system.json"]));
s.composition = {
  defaultBase: "home",
  offerSupplements: true,
  bases: [{ id: "home", label: "Home", modules: ["toybox/home"] }],
  modules: [
    { id: "toybox/home", label: "Home", kind: "base", requires: [], contentModules: ["toybox/core"] },
    { id: "toybox/extra", label: "Extra", kind: "crossover", requires: [], contentModules: ["toybox/gm"] }
  ],
  modes: [
    {
      id: "mirror",
      label: "Mirror",
      moduleId: "toybox/extra",
      default: "alone",
      choices: [
        { id: "alone", label: "Solo" },
        { id: "both", label: "Both", characterLink: { label: "Reflection", sharedFields: ["knacks", "trade"] } }
      ]
    }
  ]
};
const details = s.characterSheet.sections.find((section) => section.id === "details");
details.fields.find((f) => f.key === "coin").spendOptions = [{ label: "Meal", cost: 2 }];
details.fields.find((f) => f.key === "knacks").entryMarking = {
  action: "Choose",
  label: "Active",
  categories: ["Gift"],
  field: "coin",
  ladder: [{ atLeast: 1, value: 1 }]
};
details.fields.push(
  { key: "coinMarked", label: "Mark", kind: "checkbox" },
  { key: "rested", label: "Rested", kind: "checkbox" },
  { key: "report", label: "Report", kind: "textarea" }
);
details.advancement = {
  label: "Advance",
  sides: 6,
  maximum: 5,
  ratings: ["coin"],
  markSuffix: "Marked",
  reportField: "report",
  rewardField: "hpMax"
};
details.recovery = {
  label: "Rest",
  pools: [{ current: "hpCurrent", maximum: "hpMax" }],
  clear: ["deprived"],
  partial: {
    reportField: "report",
    options: [
      {
        label: "Camp",
        usedField: "rested",
        clearOne: true,
        rolls: [{ current: "hpCurrent", sides: 6, bonusDice: ["Fire"] }]
      }
    ]
  }
};
files["system.json"] = strToU8(JSON.stringify(s));
async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = [];
  await runSmoke(
    (native ? "Rust" : "Node") + " ownership, shared fields and cross-user races",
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

      const room = (await call("POST", "/api/rooms", { system: "toybox", name: "Bench" }, 201)).room.id;
      const prefix = "/api/rooms/" + room;
      const player = await redeem(
        (await call("POST", prefix + "/invitations", { username: "Traveller" }, 201)).invitation.token,
        "other-long-password"
      );
      const other = await redeem(
        (await call("POST", prefix + "/invitations", { username: "Rival" }, 201)).invitation.token,
        "another-long-password"
      );
      const list = prefix + "/characters";
      const get = (u = gm) => call("GET", list, undefined, 200, u);
      const post = (url, data, status = 201, u = gm) => call("POST", url, data, status, u);
      const link = { name: "Mirror", modeId: "mirror", sheet: { trade: "Avatar", notes: "secret" } };
      const hero = { name: "  Hero  ", sheet: { knacks: [{ id: "one", text: "Gift" }], trade: "Cook" } };
      results.push(
        await get(player),
        await post(list, {}, 400),
        await post(list, { ...hero, unassigned: true }, 403, player)
      );
      const real = await post(list, hero, 201, player);
      const baseId = list + "/" + real.character.id;
      results.push(
        real,
        await post(baseId + "/linked-character", link, 409, player),
        await post(baseId + "/linked-character", link, 404, other)
      );
      const config = { base: "home", modules: ["toybox/extra"], resolutions: {}, modes: { mirror: "both" } };
      await call("PATCH", prefix + "/system-configuration", { configuration: config, revision: 0 });
      results.push(await get(), await post(baseId + "/linked-character", { ...link, extra: 1 }, 400, player));
      const pair = await post(baseId + "/linked-character", link, 201, player);
      const avatar = list + "/" + pair.linkedCharacter.id;
      assert.equal(pair.linkedCharacter.sheet.trade, "Cook");
      results.push(pair, await post(avatar + "/linked-character", link, 409), await get(), await get(other));
      const edit = (url, body, status = 200, u = player) => call("PATCH", url, body, status, u);
      const change = {
        sheet: { ...pair.character.sheet, trade: "Clerk" },
        expectedSharedFields: { trade: "Cook", knacks: hero.sheet.knacks }
      };
      results.push(
        await edit(baseId, change),
        await edit(avatar, { ...change, sheet: { ...pair.linkedCharacter.sheet, trade: "Doctor" } }, 409),
        await edit(baseId, { name: "Attack" }, 404, other),
        await get()
      );
      results.push(
        await post(avatar + "/unassign", {}, 403, player),
        await post(baseId + "/unassign", {}, 200),
        await post(avatar + "/claim", {}, 403)
      );
      const claimed = await post(avatar + "/claim", {}, 200, other);
      results.push(claimed, await post(avatar + "/claim", {}, 409, player), await get(other));
      assert.ok((await get()).characters.every((c) => c.ownerAccountId === other.account.id));
      results.push(
        await call("DELETE", baseId, { confirmation: "DELETE" }, 403, other),
        await call("DELETE", baseId, {}, 400)
      );
      await call("DELETE", baseId, { confirmation: "DELETE" }, 204);
      const survivor = await get();
      assert.equal(survivor.characters.length, 1);
      assert.equal(survivor.characters[0].sheet.trade, "Clerk");
      assert(!survivor.characters[0].link);
      results.push(survivor, await get(other));
      const initial = {
        coin: 5,
        coinMarked: true,
        hpCurrent: 1,
        hpMax: 2,
        deprived: true,
        knacks: [
          { title: "First", text: "Gift\r\nline" },
          { title: "Other", text: "Gift" }
        ]
      };
      const pc = (await post(list, { name: "Spend", sheet: initial }, 201, player)).character;
      const url = list + "/" + pc.id;
      const action = (name, body, status = 200) => post(url + "/" + name, body, status, player);
      const spend = { field: "coin", option: "Meal", expected: 5, requestId: crypto.randomUUID() };
      const [first, second] = await Promise.all([action("spend", spend), action("spend", spend)]);
      assert.equal(first.character.sheet.coin, 3);
      assert.equal(second.character.sheet.coin, 3);
      const stale = await edit(url, { sheet: { ...pc.sheet, notes: "typing" }, expectedEncounterValues: { coin: 5 } });
      assert.equal(stale.character.sheet.coin, 3);
      results.push(
        first,
        second,
        stale,
        await edit(url, { sheet: { ...pc.sheet, coin: 4 }, expectedEncounterValues: { coin: 5 } }, 409),
        await action("spend", { ...spend, expected: 3 }, 409),
        await action("spend", { ...spend, requestId: crypto.randomUUID() }, 409),
        await action("spend", { ...spend, option: "Attack", requestId: crypto.randomUUID() }, 400)
      );
      const marking = { field: "knacks", expected: initial.knacks, marked: [0] };
      results.push(
        await action("entry-marks", { ...marking, marked: [0, 1] }, 400),
        await action("entry-marks", marking),
        await action("entry-marks", marking, 409)
      );
      const rest = {
        section: "details",
        option: "rested",
        bonuses: ["Fire"],
        condition: "deprived",
        lastReport: "",
        requestId: crypto.randomUUID()
      };
      results.push(
        await action("recovery", { ...rest, bonuses: ["Fire", "Fire"] }, 400),
        await action("recovery", { ...rest, condition: "other" }, 400)
      );
      const healed = (await action("recovery", rest)).character.sheet;
      assert.equal(healed.hpCurrent, 2);
      assert.equal(healed.deprived, false);
      assert(healed.rested);
      assert.match(healed.report, /^Camp\nFire\n.+: [1-6] \+ [1-6] · 1 → 2\n.+$/);
      assert.deepEqual((await action("recovery", rest)).character.sheet, healed);
      results.push(await action("recovery", { ...rest, requestId: crypto.randomUUID() }, 409));
      const advancement = { section: "details", ratings: { coin: 3 }, lastReport: healed.report };
      results.push(await action("advancement", { ...advancement, lastReport: "stale" }, 409));
      const raised = (await action("advancement", advancement)).character.sheet;
      assert.equal(raised.coinMarked, false);
      const die = Number(/^Coin: ([1-6])/.exec(raised.report)?.[1]);
      assert(die > 0);
      assert.equal(raised.coin, die > 3 ? 4 : 3);
      results.push(await action("advancement", advancement, 409));
      const pool = await post(list, { ...hero, unassigned: true });
      const paired = await post(list + "/" + pool.character.id + "/linked-character", link);
      const race = await Promise.all(
        [player, other].map((u, i) =>
          fetch(base + list + "/" + (i ? paired.linkedCharacter.id : pool.character.id) + "/claim", {
            method: "POST",
            headers: u.headers,
            body: "{}"
          })
        )
      );
      assert.deepEqual(race.map((v) => v.status).sort(), [200, 409]);
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        const owners = db
          .prepare("SELECT DISTINCT owner_account_id FROM characters WHERE id IN (?,?)")
          .all(pool.character.id, paired.linkedCharacter.id);
        assert.equal(owners.length, 1);
        assert(owners[0].owner_account_id);
      } finally {
        db.close();
      }
    }
  );
  return JSON.parse(JSON.stringify(results, (k, v) => (k === "updatedAt" ? undefined : v)));
}
const reference = await run(false);

const actual = await run(true);
assert.equal(actual.length, reference.length);
for (const [index, r] of reference.entries()) assert.deepEqual(actual[index], r, "case " + index);
console.log("Matched " + reference.length + " character and ownership cases and concurrent claims.");
