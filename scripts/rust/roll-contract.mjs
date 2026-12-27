// Test ordinary /rolls and pushes with an in-memory variation of Toybox.
// Use the real installer. Do not modify the fixture or rely on a private book.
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
  bases: [{ id: "home", label: "Home", modules: ["toybox/home"] }],
  modules: [{ id: "toybox/home", label: "Home", kind: "base", requires: [], contentModules: [] }]
};
Object.assign(s.dice.save, {
  poolLabels: { favorable: "Help", unfavorable: "Harm" },
  opposedBest: "lower",
  push: { module: "toybox/home", conditions: ["criticalDamage", "deprived"], excludedUses: { muscleCurrent: ["Lift"] } }
});
s.dice.skillCheck = { dice: "2d6", success: "equal-or-over", defaultDifficulty: 7, label: "Skill" };
s.characterSheet.sections.flatMap((s) => s.fields).find((f) => f.key === "muscleCurrent").roll.unfavorableWhen =
  "deprived";
files["system.json"] = strToU8(JSON.stringify(s));

async function run(native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
  else delete process.env.DEVILS_TEST_GAME_BIN;
  const results = [];
  await runSmoke(
    (native ? "Rust" : "Node") + " checks, attacks, private pushes and concurrent retries",
    async ({ base, setup, redeem, connect, waitFor, sleep, dataDir }) => {
      const gm = await setup("Keeper", "synthetic-test-password");
      const form = new FormData();
      form.append("bundle", new Blob([zipSync(files)]), "toybox.devilsystem.zip");
      const install = await fetch(base + "/api/admin/systems", {
        method: "POST",
        headers: { cookie: gm.cookie },
        body: form
      });
      assert.equal(install.status, 200, await install.text());
      const request = async (path, data, user = gm, method = data === undefined ? "GET" : "POST") => {
        const res = await fetch(base + path, { headers: user.headers, method, body: JSON.stringify(data) });
        return { status: res.status, ...(res.status === 204 ? {} : await res.json()) };
      };
      const test = async (status, ...args) => {
        let out = await request(...args);
        assert.equal(out.status, status, JSON.stringify([args[0], args[1], out]).slice(0, 600));
        return out;
      };
      const room = (await test(201, "/api/rooms", { name: "Rolls", system: "toybox" })).room.id;
      const prefix = "/api/rooms/" + room,
        roll = prefix + "/rolls";
      const member = async (name) =>
        redeem(
          (await test(201, prefix + "/invitations", { username: name })).invitation.token,
          "synthetic-player-password"
        );
      const player = await member("Thrower"),
        viewer = await member("Reader");
      const logs = await Promise.all([gm, player, viewer].map(async (u) => (await connect(u.cookie, room)).events));
      const save = { label: "MUSCLE", position: "normal", target: 1 };
      const actor = (
        await test(
          201,
          prefix + "/characters",
          { name: "Ash", sheet: { muscleCurrent: 1, criticalDamage: false, deprived: false } },
          player
        )
      ).character.id;
      const source = { characterId: actor, field: "muscleCurrent" };
      const action = { expression: "1d20", save: { ...save, source } };
      const check = { label: "Sneak", difficulty: 7 };
      const attack = { label: "Blade", damage: "d6 + d6" };
      const opposed = { mode: "open", netDice: -2, label: "Guard", target: 8 };
      for (const [status, body] of [
        [400, {}],
        [400, { expression: "" }],
        [400, { expression: "2d6", count: 21 }],
        [400, { customDie: "invalid" }],
        [400, { customDie: "fate", save }],
        [400, { expression: "d6", customDie: "hazard" }],
        [403, { expression: "d6", invisible: true }],
        [400, { expression: "2d6", private: "yes" }],
        [400, { expression: "3d6", resultMode: "junk" }],
        [400, { attack: { ...attack, damage: "d4+d6" } }],
        [400, { ...action, save: { ...save, pool: { favorable: 21, unfavorable: 0 } } }],
        [400, { ...action, save: { ...save, source: { ...source, use: "No" } } }],
        [409, { ...action, save: { ...save, source, target: 2 } }],
        [400, { ...action, check }],
        [400, { ...action, resultMode: "separate" }],
        [400, { check, attack }],
        [400, { expression: "2d6", resultMode: "kh1" }],
        [400, { expression: "2d6", resultMode: "dl1" }],
        [400, { ...action, save: { ...save, opposition: opposed }, attack }]
      ])
        results.push(await test(status, roll, body, player));
      results.push(await test(404, roll, action, viewer));
      for (const physics of [true, false]) {
        await test(204, prefix, { dice3dEnabled: physics }, gm, "PATCH");
        for (const body of [
          { expression: "3d6+2", resultMode: "separate" },
          { customDie: "fate", count: 3, resultMode: "kl1" },
          { customDie: "hazard", count: 2, resultMode: "dh1" },
          { attack },
          { expression: "2d6", check },
          {
            ...action,
            save: { ...save, position: "advantage", pool: { favorable: 3, unfavorable: 1 }, opposition: opposed }
          },
          { ...action, save: { ...save, source: { ...source, use: "Lift" } } }
        ]) {
          const response = await test(201, roll, body, player);
          const { roll: v, message: m, diceAnimations } = response;
          assert.equal(diceAnimations.length, Number(physics));
          if (physics) {
            assert.equal(diceAnimations[0].total, v.total);
            assert.equal(diceAnimations[0].physics.frames.at(-1).length, 7 * diceAnimations[0].dice.length);
          }
          assert.equal(v.detail, m.detail);
          if (body.attack) assert.equal(v.expression, "2d6kh1");
          if (body.resultMode === "separate")
            assert.deepEqual(
              v.separateValues,
              v.rolls.map((n) => n + 2)
            );
          if (body.check) assert.equal(v.outcome.passed, v.total >= 7);
          if (body.save?.opposition) {
            assert.equal(v.expression, "3d20kl1");
            assert.equal(v.opposition.roll.expression, "3d20kh1");
            assert.ok(m.body.includes(v.opposition.label));
          }
          assert(!JSON.stringify(v).includes('"physics"'));
          results.push([
            Object.keys(response).sort(),
            Object.keys(m).sort(),
            Object.keys(v).sort(),
            v.expression,
            v.dice.map((d) => [d.shape, d.definition])
          ]);
        }
      }
      const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
      try {
        for (const visibility of ["private", "public"]) {
          const hidden = visibility === "private";
          const body = { ...action, private: hidden };
          let receipt = null;
          for (let i = 0; i < 25 && !receipt; i++) {
            const { message } = await test(201, roll, body, player);
            if (message.pushReview) receipt = message;
          }
          assert(receipt, "expected a non-critical failed saving throw");
          const url = roll + "/" + visibility + "/" + receipt.id + "/push";
          const allowed = await test(200, url, undefined, player);
          const condition = allowed.options[0].conditions[0].key;
          const payload = { side: "first", condition, reason: "Second chance" };
          results.push(allowed, await test(400, url, { ...payload, extra: true }, player));
          if (hidden) results.push(await test(404, url, undefined, viewer));
          else assert.deepEqual((await test(200, url, undefined, viewer)).options, []);
          await sleep(50);
          logs.forEach((log) => (log.length = 0));
          const pair = await Promise.all([request(url, payload, player), request(url, payload, player)]);
          assert.deepEqual(pair.map((p) => p.status).sort(), [201, 409]);
          const pushed = pair.find((p) => p.status === 201);
          assert.equal(pushed.message.pushSourceId, receipt.id);
          assert(pushed.message.detail.includes("Second chance"));
          await waitFor(logs[0], (e) => e.message?.pushSourceId === receipt.id);
          await sleep(60);
          const counts = logs.map((log) => log.filter((e) => e.message?.pushSourceId === receipt.id).length);
          assert.deepEqual(counts, hidden ? [1, 1, 0] : [1, 1, 1]);
          results.push(counts);
          assert.deepEqual((await test(200, url, undefined, player)).options, []);
          const sheet = JSON.parse(db.prepare("SELECT sheet_json FROM characters WHERE id=?").get(actor).sheet_json);
          assert.equal(sheet[condition], true);
          assert.equal(Object.values(sheet).filter((x) => x === true).length >= 1, true);
          const count = hidden
            ? "SELECT count(*) AS n FROM private_rolls WHERE json_extract(result,'$.pushSourceId')=?"
            : "SELECT count(*) AS n FROM messages WHERE push_source_id=?";
          assert.equal(db.prepare(count).get(receipt.id).n, 1);
        }
      } finally {
        db.close();
      }
    }
  );
  return results;
}
const node = await run(false);
assert.deepEqual(await run(true), node);
console.log("Matched " + node.length + " checks, receipts and retry outcomes.");
