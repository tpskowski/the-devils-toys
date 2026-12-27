import { runSmoke, bundleSystemRepo, FIXTURE_SYSTEM } from "../harness.mjs";
import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
const files = unzipSync((await bundleSystemRepo(FIXTURE_SYSTEM)).zip);
const s = JSON.parse(strFromU8(files["system.json"]));
s.characterCreation.guidedFinish = true;
files["system.json"] = strToU8(JSON.stringify(s));
async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = [];
  await runSmoke(
    (native ? "Rust" : "Node") + " guided character creation",
    async ({ setup, redeem, base, dataDir, sleep }) => {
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
      const create = async () => (await post(list, { name: "Placeholder", sheet: {} }, 201, player)).character;
      let c = await create();
      const route = () => list + "/" + c.id + "/creation";
      const change = async (stepId, values, status = 200, u = player) => {
        const r = await call("PATCH", route(), { stepId, revision: c.creationRevision, ...values }, status, u);
        if (r.character) c = r.character;
        return r;
      };
      const roll = async (stepId, values = {}, status = 200, u = player) => {
        const r = await post(route() + "/roll", { stepId, revision: c.creationRevision, ...values }, status, u);
        if (r.character) c = r.character;
        return r;
      };
      const finish = (values, status = 200, u = player) =>
        post(route() + "/finish", { revision: c.creationRevision, ...values }, status, u);
      results.push(
        c,
        await get(player),
        await change("none", {}, 400),
        await roll("none", {}, 400),
        await change("name", { text: "Other" }, 404, other),
        await roll("name", {}, 404, other),
        await finish({ manual: true }, 404, other),
        await finish({}, 400),
        await finish({ revision: "stale" }, 409),
        await change("abilities", { array: [1, 2, 3] }, 400),
        await change("abilities", { text: "abc" }, 400),
        await change("name", { bad: true }, 400),
        await roll("name", { selectedEntries: [] }, 400),
        await roll("name", { selectedRatings: [] }, 409),
        await roll("name", { selectedRatings: [], expectedRuns: 0 }, 400)
      );
      const stale = c.creationRevision;
      results.push(
        await change("abilities", { array: [14, 8, 11] }),
        await change("name", { text: "  Arlie  " }),
        await change("anything-else", { text: "First line\nLast line" }),
        await change("abilities", { revision: stale }, 409),
        await roll("abilities", { revision: stale }, 409),
        await finish({ revision: stale }, 409),
        await finish({}, 400),
        await finish({ manual: true })
      );
      c = await create();
      results.push(
        await change("abilities", { array: [8, 11, 14] }),
        await change("name", { text: "Arlie" }),
        await roll("trade", { choice: "bogus" }, 400),
        await roll("knack", { choice: "bogus" }, 400)
      );
      await roll("hit-protection");
      assert(c.sheet.hpMax >= 1 && c.sheet.hpMax <= 6);
      await roll("trade", { choice: "Cooper" });
      assert.equal(c.sheet.trade, "Cooper");
      const offered = (step) => c.creation.steps[step].candidates[0];
      const cand = offered("trade");
      await change("trade", { take: [cand.text] });
      assert(c.sheet.inventory.includes(cand.label ?? cand.text));
      await roll("trade", { choice: "Fletcher" });
      assert.equal(c.sheet.trade, "Fletcher");
      assert(!c.sheet.inventory.includes(cand.label ?? cand.text));
      await roll("knack", { choice: "Road Knacks (d6)" });
      await change("knack", { entry: [offered("knack").text] });
      assert.equal(c.sheet.knacks.length, 1);
      await roll("knack", { choice: "Guild Knacks (d6)" });
      assert.equal(c.sheet.knacks.length, 0);
      await roll("odds-and-ends");
      results.push(await change("odds-and-ends", { take: ["Unlisted"] }, 400));
      const item = offered("odds-and-ends");
      await change("odds-and-ends", { take: [item.text] });
      assert(c.sheet.inventory.includes(item.label ?? item.text));
      await roll("kit");
      const size = c.sheet.inventory.length;
      await roll("kit");
      assert.equal(c.sheet.inventory.length, size);
      assert.equal(c.creation.steps.kit.runs, 2);
      await roll("vice");
      assert.equal(typeof c.creation.steps.vice.save.matched, "boolean");
      if (c.creation.steps.vice.save.matched) {
        assert.equal(c.creationIssues["vice-roll"], "Complete this step.");
        await roll("vice-roll");
        assert.equal(c.sheet.vices.length, 1);
      } else {
        await roll("vice-roll", {}, 400);
      }
      assert.deepEqual(c.creationIssues, {});
      const done = (await finish({})).character;
      assert.equal(done.creation, null);
      assert.equal(done.sheet.hpCurrent, done.sheet.hpMax);
      assert.equal(done.sheet.armor, 0);
      results.push(done.name, done.sheet.trade, done.sheet.muscleCurrent, done.sheet.inventory.length);
      c = await create();
      const multiple = await roll("abilities");
      assert.equal(multiple.diceAnimations.length, 3);
      const scores = c.creation.steps.abilities.scores;
      assert.equal(scores.length, 3);
      await change("abilities", { assign: scores.map((s) => s.total).reverse() });
      assert.equal(c.sheet.muscleCurrent, scores[2].total);
      const randomName = await roll("name");
      assert.equal(randomName.diceAnimations.length, 2);
      assert.notEqual(c.name, "Placeholder");
      // A competing autosave while a throw is prepared must not lose the new name.
      if (native) {
        const request = fetch(base + route() + "/roll", {
          method: "POST",
          headers: player.headers,
          body: JSON.stringify({ stepId: "abilities", revision: c.creationRevision })
        });
        await sleep(20);
        const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
        try {
          db.prepare("UPDATE characters SET name='Latest' WHERE id=?").run(c.id);
        } finally {
          db.close();
        }
        const response = await request;
        assert.equal(response.status, 409);
        assert.equal((await get(player)).characters.find((v) => v.id === c.id).name, "Latest");
      }
    },
    { env: { DEVILS_TOYS_DICE_ENGINE: "cannon" } }
  );
  return JSON.parse(JSON.stringify(results, (k, v) => (["updatedAt", "creationRevision"].includes(k) ? undefined : v)));
}
const reference = await run(false);
const actual = await run(true);
assert.equal(actual.length, reference.length);
for (const [index, r] of reference.entries()) assert.deepEqual(actual[index], r, "case " + index);
console.log("Matched " + reference.length + " guided builder cases, rerolls, reviews and conflicting updates.");
