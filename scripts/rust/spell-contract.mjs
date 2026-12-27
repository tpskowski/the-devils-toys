// No game text or identifiers are logged. These rooms, saved characters and
// chat messages live only in the test harness's temporary data directory.
import { runSmoke } from "../harness.mjs";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const [binary, ...roots] = process.argv.slice(2);
if (!binary || !roots.length) throw new Error("Provide a binary and at least one system directory.");
let requests = 0,
  matches = 0;
async function run(root, d, native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
  else delete process.env.DEVILS_TEST_GAME_BIN;
  let stage = "setup";
  const results = {};
  const save = (k, v) => {
    results[k] = createHash("sha256")
      .update(
        JSON.stringify(v, (k, v) => {
          if (["createdAt", "updatedAt"].includes(k)) return;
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
  };
  await runSmoke(
    (native ? "Rust" : "Node") + " casting",
    async ({ base, dataDir, setup, installSystem, redeem, connect, waitFor }) => {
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
        const room = (await send("/api/rooms", { system, name: "Casting" }, 201)).room.id;
        const prefix = "/api/rooms/" + room;
        const invite = (await send(prefix + "/invitations", { username: "Scout" }, 201)).invitation;
        const player = await redeem(invite.token, "example-visitor-password");
        const stream = (await connect(player.cookie, room)).events;
        db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
        db.exec("PRAGMA busy_timeout=5000");
        const enable = (v) => db.prepare("UPDATE rooms SET dice_3d_enabled=? WHERE id=?").run(+v, room);
        enable(false);
        const pc = (await send(prefix + "/characters", { name: "Sage" }, 201)).character;
        const route = prefix + "/characters/" + pc.id,
          cast = route + "/cast-spell",
          cleric = route + "/cleric-spell",
          effect = route + "/mercurial-effect";
        const current = () =>
          JSON.parse(db.prepare("SELECT sheet_json FROM characters WHERE id=?").get(pc.id).sheet_json);
        const set = (v) => db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify(v), pc.id);
        const count = () => db.prepare("SELECT COUNT(*) AS n FROM messages").get().n;
        const magic = d.play.spells;
        const arcane = Object.keys(d.classes).find((k) => d.classes[k].rows[0].spellCapacity != null);
        const priest = Object.keys(d.classes).find((k) => d.classes[k].rows[0].divineSpells);
        const spell = "Homebrew";
        const burn = { strength: 12, stamina: 4, agility: 4 };
        const sheet = {
          level: 3,
          class: arcane,
          intelligence: 16,
          personality: 14,
          strength: 16,
          agility: 15,
          stamina: 17,
          luck: 10,
          baseSpellCheck: 3,
          spells: [{ title: spell, text: "" }]
        };
        const b = { spell, sides: 20, adjustment: 0 };
        const withScore = (score, extra = {}) => ({
          ...sheet,
          spells: [{ title: spell, text: "1st-level, Mercurial magic: " + score, ...extra }]
        });
        const draftId = "deadbeef".repeat(4);
        stage = "permissions";
        set(sheet);
        save("locked", await send(cast, b, 404, player));
        save("locked effect", await send(effect, {}, 404, player));
        save("bad spell", await send(cast, { ...b, spell: "none" }, 400));
        save("bad die", await send(cleric, { ...b, sides: 13 }, 400));
        save("bad option", await send(effect, { spell, index: 0, option: 0 }, 400));
        save("bad reverse", await send(cast, { ...b, reverse: true }, 400));
        save("bad burn", await send(cast, { ...b, burn: { ...burn, strength: 17 } }, 400));
        save("bad shape", await send(cast, { ...b, foo: 1 }, 400));
        stage = "automatic critical";
        save("automatic", await send(cast, { ...b, burn }));
        save("spent", current());
        assert.equal(current().strength, 4);
        set({ ...sheet, spells: [{ title: spell, lostForDay: true, text: "3rd-level spell" }] });
        save("cost", await send(cleric, b, 409));
        stage = "draft effects";
        const duration = Object.keys(magic.actions).find(
          (k) => magic.actions[k][0].steps.length === 1 && magic.actions[k][0].steps[0].op === "roll"
        );
        assert(duration);
        set(withScore(duration));
        const args = { spell, index: 0, option: 0, draftId };
        save("changed", await send(effect, { ...args, expectedEffect: "Other effect" }, 409));
        const before = count();
        const rolls = await Promise.all([send(effect, args), send(effect, args)]);
        assert.equal(count(), before + 1);
        assert.equal(rolls.filter((v) => v.completed).length, 1);
        assert.deepEqual(rolls[0].result, rolls[1].result);
        const { message } = await send(cast, { ...b, burn, draftId });
        save("draft", message);
        assert.deepEqual(message.dccCast.rolledSteps, ["0:0"]);
        const source = { spell, option: 0, index: 0, sourceId: message.id };
        save("source replay", await send(effect, source));
        assert.equal(count(), before + 2);
        assert.equal(
          db.prepare("SELECT mercurial_message_id AS id FROM messages WHERE mercurial_draft IS NOT NULL").get().id,
          message.id
        );
        set(withScore(magic.karma));
        save("other source", await send(effect, source, 409));
        stage = "karma";
        save("karmic", await send(cast, { ...b, burn, karmic: { 0: 3 } }));
        save("due", current());
        save("wrong sign", await send(cast, { ...b, karmic: { 0: 2 } }, 400));
        save("wrong option", await send(effect, { spell, index: 0, option: 0 }, 400));
        stage = "creature";
        const scoped = Object.keys(magic.actions).find((k) => magic.actions[k].some((a) => a.target));
        set(withScore(scoped));
        const targets = { ...args, draftId: "abcdeffe".repeat(4) };
        save("target required", await send(effect, targets, 400));
        await send(effect, { ...targets, creature: "Scout" });
        assert((await send(effect, { ...targets, creature: " SCOUT " })).completed);
        assert(!(await send(effect, { ...targets, creature: "Friend" })).completed);
        stage = "loss";
        set(withScore(magic.loss));
        save("ineligible", await send(effect, { ...args, option: 1, lacksSpell: true, draftId: "1".repeat(32) }, 409));
        stage = "printed";
        const sample = d.arcaneSpells[0].find((n) => magic.minimumBurn[n.toLowerCase()] == null);
        set({ ...sheet, spells: [{ title: sample, text: "1st-level spell" }] });
        save("printed", await send(cast, { ...b, spell: sample, burn }));
        stage = "divine";
        const divine = d.clericSpells[0];
        const prayer = { ...sheet, class: priest, spells: [divine] };
        set({ ...prayer, disapprovalRange: "n/a" });
        save("range", await send(cast, { ...b, spell: divine }, 409));
        set({ ...prayer, disapprovalRange: "1–20" });
        save("forbidden burn", await send(cast, { ...b, spell: divine, burn }, 400));
        const response = await send(cleric, { ...b, spell: divine, sides: 4 });
        assert(response.message.body.endsWith("Divine disapproval"));
        assert(response.message.detail.includes("Disapproval: "));
        assert.equal(current().disapprovalRange, "1–20");
        stage = "physics";
        set(withScore(magic.splitDie));
        stream.length = 0;
        enable(true);
        const c = await send(cast, { ...b, sides: 4 });
        const event = await waitFor(
          stream,
          (e) => e.type === "dice-roll" && e.animation.label.includes("casts"),
          "casting",
          { timeoutMs: 10000 }
        );
        const dice = event.animation.dice;
        assert.equal(dice.length, 2);
        const natural = dice.reduce((n, x) => n + Math.ceil(x.value / 2), 0);
        assert(c.message.detail.startsWith("2d2 (" + natural + ")"));
        if (native) {
          if (process.env.DEVILS_TOYS_DICE_ENGINE === "cannon") {
            stage = "edited during physical cast";
            const initial = count();
            let revision = 0;
            const active = withScore(magic.splitDie);
            const ticker = setInterval(() => set({ ...active, revision: ++revision }), 12);
            try {
              const stale = await send(cast, { ...b, sides: 30, burn: { strength: 1, agility: 0, stamina: 0 } }, 409);
              assert.match(stale.error, /caster changed/i);
            } finally {
              clearInterval(ticker);
            }
            assert.equal(count(), initial);
            assert(revision > 0);
            assert.equal(current().strength, active.strength);
          }
          stage = "write rollback";
          enable(false);
          set(sheet);
          const before = count();
          db.exec("CREATE TRIGGER fail_spell BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'test rollback'); END");
          await send(cast, { ...b, burn }, 500);
          db.exec("DROP TRIGGER fail_spell");
          assert.equal(count(), before);
          assert.equal(current().strength, sheet.strength);
        }
      } catch (err) {
        if (process.env.DEVILS_TEST_VERBOSE === "1") console.error(err);
        throw new Error("Failed during " + stage);
      } finally {
        db?.close();
      }
    }
  );
  return results;
}
for (const root of roots) {
  const d = JSON.parse(await readFile(path.join(root, "system.json"), "utf8")).dccAdvancement;
  if (!d?.play?.spells) continue;
  const first = await run(root, d, false),
    second = await run(root, d, true);
  assert.deepEqual(Object.keys(first), Object.keys(second));
  for (const k of Object.keys(first)) {
    assert.equal(first[k], second[k], "Result changed at " + k);
    matches++;
  }
}
console.log("Passed", requests, "spell requests with", matches, "stable comparisons");
