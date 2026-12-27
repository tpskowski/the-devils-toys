// Review and apply real promotions. Stable previews must agree across
// servers. Random choices are asserted against the exact committed sheet.
import { runSmoke } from "../harness.mjs";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
const [binary, ...roots] = process.argv.slice(2);
if (!binary || !roots.length) throw new Error("Provide a binary and one or more installed-system sources.");
let requests = 0,
  results = 0;
const digest = (v) =>
  createHash("sha256")
    .update(
      JSON.stringify(v, (k, v) => {
        if (["createdAt", "updatedAt", "fingerprint", "dccGearRevision"].includes(k)) return;
        if (typeof v === "object" && v && !Array.isArray(v))
          return Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]])
          );
        return v;
      })
    )
    .digest("hex");
async function run(root, d, native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
  else delete process.env.DEVILS_TEST_GAME_BIN;
  let stage = "setup";
  const values = {};
  const save = (k, v) => {
    values[k] = digest(v);
  };
  await runSmoke(
    (native ? "Rust" : "Node") + " advancement",
    async ({ base, dataDir, setup, installSystem, redeem, request }) => {
      let db;
      try {
        const gm = await setup("Keeper", "example-host-password");
        const system = await installSystem(gm.cookie, root);
        const send = async (route, body, status = 200, user = gm) => {
          requests++;
          const r = await fetch(base + route, { method: "POST", headers: user.headers, body: JSON.stringify(body) });
          const v = await r.json();
          if (status !== r.status && process.env.DEVILS_TEST_VERBOSE === "1")
            console.error("Unexpected", r.status, v.error);
          assert.equal(r.status, status);
          return v;
        };
        const room = (await send("/api/rooms", { system, name: "Advancement" }, 201)).room.id;
        const prefix = "/api/rooms/" + room;
        const invite = (await send(prefix + "/invitations", { username: "Scout" }, 201)).invitation;
        const player = await redeem(invite.token, "example-visitor-password");
        db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
        db.exec("PRAGMA busy_timeout=5000");
        const enable = (v) => db.prepare("UPDATE rooms SET dice_3d_enabled=? WHERE id=?").run(+v, room);
        enable(false);
        const manual = prefix + "/manual-build-preview";
        const answers = (fields) => Object.fromEntries(fields.map((f) => [f.key, f.value]));
        const chars = prefix + "/characters";
        stage = "manual";
        await send(manual, { level: 4, answers: {} }, 400);
        for (const level of [0, 1, 2]) {
          const preview = await send(manual, { level, answers: {} });
          save("preview " + level, preview);
          const dccManual = answers(preview.fields);
          const resp = await send(chars, { name: "Built " + level, dccBuildLevel: level, dccManual }, 201);
          save("built " + level, resp);
          assert.equal(Number(resp.character.sheet.level), level);
          save("stale " + level, await send(chars, { name: "Out of date", dccBuildLevel: level, dccManual: {} }, 400));
        }
        const m = await send(manual, { level: 1, answers: {} });
        const mClass = m.fields.find((f) => f.label === "Class");
        const caster = mClass.options.find((k) => d.classes[k].rows[0].spellCapacity != null);
        if (caster) {
          stage = "manual mercurial";
          const a = Object.fromEntries(m.fields.filter((f) => f.level === 0).map((f) => [f.key, f.max ?? f.value]));
          a[mClass.key] = caster;
          const result = await send(manual, { level: 1, answers: a, rollMercurialAt: 1 });
          assert(Object.keys(result.rolled).length > 0);
          const reviewed = await send(manual, { level: 1, answers: { ...a, ...result.rolled } });
          assert.deepEqual(reviewed.fields, result.fields);
          assert.deepEqual(reviewed.mercurial, result.mercurial);
        }
        const pc = (await send(chars, { name: "Review" }, 201)).character;
        const route = chars + "/" + pc.id + "/level-up",
          hp = route + "/hp-roll";
        const current = () =>
          JSON.parse(db.prepare("SELECT sheet_json FROM characters WHERE id=?").get(pc.id).sheet_json);
        const set = (sheet) =>
          db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify(sheet), pc.id);
        const alignment = Object.keys(d.creation.alignmentDescriptions)[0];
        const sheet = {
          level: 0,
          class: "zero",
          xp: d.xp[0],
          hpCurrent: 6,
          hpMax: 7,
          alignment,
          startingLuck: 14,
          ...Object.fromEntries(d.creation.abilityOrder.map((k) => [k, 16]))
        };
        set(sheet);
        stage = "permission and validation";
        save("locked", await send(hp, {}, 404, player));
        save("invalid", await send(hp, { class: "missing" }, 400));
        save("bogus", await send(route, {}, 400));
        const options = Object.keys(d.classes);
        const cls =
          options.find(
            (k) =>
              !d.classes[k].promotion.luckyWeapon &&
              !d.classes[k].promotion.castingAbility &&
              !d.classes[k].promotion.languageRolls
          ) ?? options[0];
        const pick = (cls, hpRoll) => ({
          class: cls,
          alignment,
          ancestry: d.classes[cls].promotion.ancestry,
          seed: "deadbeef".repeat(4),
          hpRoll,
          deity: d.deities[alignment].names[0],
          luckyWeapon: m.fields.find((f) => f.label === "Lucky weapon")?.value
        });
        const simple = pick(cls, 2);
        save("before", await send(route, { choices: simple }));
        save("fingerprint", await send(route, { choices: simple, confirm: "0".repeat(64) }, 409));
        stage = "hp roll";
        save("empty hp", await request(hp, { headers: gm.headers }));
        enable(true);
        const rolls = await Promise.all([send(hp, { class: cls }), send(hp, { class: cls })]);
        assert.equal(rolls[0].hpRoll, rolls[1].hpRoll);
        assert.equal(rolls.flatMap((v) => v.diceAnimations).length, 1);
        assert.equal(rolls.flatMap((v) => v.diceAnimations)[0].overlapGroup, "promotion-hp:" + pc.id);
        enable(false);
        const hpRoll = rolls[0].hpRoll;
        assert.equal((await request(hp, { headers: gm.headers }))[0].result, hpRoll);
        await send(route, { choices: pick(cls, hpRoll === 1 ? 2 : 1) }, 400);
        stage = "first review";
        const choices = pick(cls, hpRoll);
        const review = await send(route, { choices });
        assert.equal(review.hpRoll, hpRoll);
        assert.equal(review.fingerprint.length, 64);
        assert.deepEqual(await send(route, { choices }), review);
        set({ ...sheet, notes: "edited" });
        save("stale edit", await send(route, { choices, confirm: review.fingerprint }, 409));
        set(sheet);
        const promoted = await send(route, { choices, confirm: review.fingerprint });
        assert.equal(promoted.character.sheet.level, 1);
        assert.equal(current().hpMax, sheet.hpMax + review.hpGain);
        assert.equal(current().dccLastAdvancement.hpRoll, hpRoll);
        save("repeated advancement", await send(route, { choices, confirm: review.fingerprint }, 409));
        if (caster) {
          stage = "wizard";
          // The room-level language roll is intentionally process-secret. Check the
          // random review for repeatability before fixing all known languages to
          // compare every field of the remaining keyed spell rolls across hosts.
          set(sheet);
          const known = (await request(hp, { headers: gm.headers })).find((v) => v.sides === d.classes[caster].hitDie);
          const random = { choices: pick(caster, known?.result ?? 3) };
          assert.deepEqual(await send(route, random), await send(route, random));
          if (known)
            db.prepare("UPDATE dcc_hp_rolls SET result=3 WHERE character_id=? AND current_level=0 AND sides=?").run(
              pc.id,
              known.sides
            );
          set({
            ...sheet,
            languages: [...Object.keys(d.languages[caster] ?? {}), d.creation.tongues[alignment]].join(", ")
          });
          const options = pick(caster, 3);
          const first = await send(route, { choices: options });
          save("wizard", first);
          assert(first.wizard.starting.length > 0);
          const withDice = await send(route, { choices: options, rollMercurial: true });
          assert(withDice.mercurial.length);
          const replay = await send(route, { choices: options });
          assert.deepEqual(withDice, replay);
          await send(route, { choices: options, confirm: first.fingerprint }, 409);
          if (!replay.wizard.unresolvedPatron) {
            const built = (await send(route, { choices: options, confirm: replay.fingerprint })).character.sheet;
            assert.equal(built.spells.length, replay.spells.length);
          }
          stage = "wizard study";
          set({ ...sheet, level: 1, class: caster, spells: [], xp: d.xp[1] });
          const next = await send(route, { choices: options });
          const rank = next.wizard.options.findIndex((v) => v.length) + 1;
          if (rank && next.wizard.remaining) {
            const studySpell = { name: next.wizard.options[rank - 1][0], rank };
            const learned = await send(route, { choices: options, studySpell });
            assert.equal(learned.checks.length, 1);
            const repeat = await send(route, { choices: options, studySpell });
            assert.deepEqual(learned.checks, repeat.checks);
            await send(route, { choices: options, confirm: next.fingerprint }, 409);
          }
        }
      } catch (err) {
        if (process.env.DEVILS_TEST_VERBOSE === "1") console.error(err);
        throw new Error("Failed during " + stage);
      } finally {
        db?.close();
      }
    }
  );
  return values;
}
for (const root of roots) {
  const d = JSON.parse(await readFile(path.join(root, "system.json"), "utf8")).dccAdvancement;
  if (!d?.classes) continue;
  const first = await run(root, d, false),
    second = await run(root, d, true);
  for (const k of Object.keys(first)) {
    assert.equal(first[k], second[k], "Result changed at " + k);
    results++;
  }
}
console.log("Passed", requests, "advancement requests with", results, "stable comparisons");
