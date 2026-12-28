// Exercise real installed systems without adding their data to the repository.
// Replay the actual Node faces through Rust and compare every field of each
// record. The HTTP API never accepts a client-supplied throw.
import { runSmoke } from "../harness.mjs";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { isDeepStrictEqual } from "node:util";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import assert from "node:assert/strict";
const [binary, ...roots] = process.argv.slice(2);
if (!binary || !roots.length) throw new Error("Provide a binary and one or more installed-system sources.");
let assertions = 0,
  replays = 0;
const child = spawn(binary, ["rules"], { stdio: ["pipe", "pipe", "inherit"] });
const closed = once(child, "close");
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
async function replay(args, observed) {
  child.stdin.write(JSON.stringify(["dcc.combat", args]) + "\n");
  const response = JSON.parse((await lines.next()).value);
  if (!isDeepStrictEqual(response.value?.records, observed)) throw new Error("Attack mismatch at " + replays);
  replays++;
}
async function test(root, d, native) {
  if (native) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
  else delete process.env.DEVILS_TEST_GAME_BIN;
  let stage = "server";
  await runSmoke(
    (native ? "Rust" : "Node") + " combat",
    async ({ dataDir, setup, installSystem, redeem, request, base }) => {
      let db;
      try {
        const gm = await setup("Keeper", "example-host-password");
        const system = await installSystem(gm.cookie, root);
        const send = async (route, body, status = 200, user = gm) => {
          const response = await request(
            route,
            { method: "POST", headers: user.headers, body: JSON.stringify(body) },
            status
          );
          assertions++;
          return response;
        };
        const room = (await send("/api/rooms", { system, name: "Field test" }, 201)).room.id;
        const prefix = "/api/rooms/" + room;
        const invite = (await send(prefix + "/invitations", { username: "Scout" }, 201)).invitation;
        const player = await redeem(invite.token, "example-visitor-password");
        if (d.creation.instafunnel) {
          stage = "instafunnel";
          const funnel = prefix + "/instafunnel";
          await send(funnel, { level: 3 }, 400);
          for (const [input, user] of [
            [{}, gm],
            [{ level: 1 }, player],
            [{ level: 2 }, gm]
          ]) {
            const level = input.level ?? 1;
            const enabled = Object.values(d.classes).every(
              (c) => c.startingGold && (level === 1 || c.startingGold.levelTwoBonus !== undefined)
            );
            const result = await send(funnel, input, enabled ? 200 : 400, user);
            if (!enabled) continue;
            assert.equal(result.candidates.length, 4);
            for (const sheet of result.candidates) {
              assert.equal(sheet.dccBuildLevel, level);
              assert.equal(sheet.level, 0);
              assert.equal(sheet.xp, d.xp[0]);
              assert(Object.hasOwn(d.creation.alignmentDescriptions, sheet.alignment));
              assert.equal(sheet.hpCurrent, sheet.hpMax);
              assert(sheet.occupation);
            }
          }
        }
        const pc = (await send(prefix + "/characters", { name: "Test Hero" }, 201)).character;
        const c = prefix + "/characters/" + pc.id;
        const check = c + "/check",
          attack = c + "/weapon-attack";
        const follow = (id, key) => prefix + "/dcc-attacks/" + id + "/" + key;
        db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
        db.exec("PRAGMA busy_timeout=5000");
        const setDice = (v) => db.prepare("UPDATE rooms SET dice_3d_enabled=? WHERE id=?").run(+v, room);
        const setSheet = (sheet) =>
          db.prepare("UPDATE characters SET sheet_json=? WHERE id=?").run(JSON.stringify(sheet), pc.id);
        const current = () =>
          JSON.parse(db.prepare("SELECT sheet_json FROM characters WHERE id=?").get(pc.id).sheet_json);
        setDice(false);
        const w = "Blade (1d6)",
          w2 = "Knife (1d4)";
        const sheet = {
          strength: 14,
          luck: 14,
          startingLuck: 13,
          initiative: 3,
          agility: 16,
          weapons: w + "\n" + w2,
          level: 1,
          meleeAttack: "+2",
          meleeDamage: 2,
          criticalThreatRange: "18–20",
          fixedLuck: 2,
          luckyWeapon: "Blade",
          fumbleDie: "1d6",
          criticalDie: "1d6",
          criticalTable: d.creation.baseCombat.criticalTable
        };
        const hand = { weapon: w, sides: d.combat.baseDie, damage: "1d6", mode: "melee", adjustment: -1 };
        stage = "permissions";
        setSheet(sheet);
        await send(attack, hand, 404, player);
        await send(check, { key: "initiative" }, 404, player);
        await send(check, { key: "bad" }, 400);
        await send(attack, { ...hand, sides: 999 }, 400);
        await send(attack, { ...hand, weapon: "Missing" }, 409);
        await send(attack, { ...hand, backstab: true }, 400);
        await send(attack, { ...hand, sameRound: true }, 400);
        await send(attack, { ...hand, offhand: { ...hand } }, 400);
        await send(attack, { ...hand, mightyDeed: { name: "Custom", description: "Extra" } }, 400);
        await send(follow(-1, "miss"), {}, 404);
        for (const key of ["initiative", "strength", "luck"]) {
          const { message } = await send(check, { key, dc: 11, adjustment: 1 });
          assert.equal(message.kind, "roll");
          assert(message.body.includes(" → "));
        }
        stage = "thief";
        const thief =
          d.play?.checks?.skillClasses[0] ??
          Object.keys(d.classes).find((k) => d.classes[k].rows.some((r) => r.luckDie));
        if (thief && d.creation.thiefChecks?.pickLock) {
          setSheet({ ...sheet, class: thief, pickLock: 4, luckDie: "1d4" });
          const { message: m } = await send(check, { key: "pickLock", dc: 10, applyArmor: false, adjustment: 2 });
          assert.equal(m.dccSkill.luckDie, "d4");
          const luck = prefix + "/thief-checks/" + m.id + "/luck";
          await send(luck, { points: 0 }, 400);
          await send(luck, { points: 2 }, 404, player);
          await send(luck, { points: 15 }, 400);
          const { message: burn } = await send(luck, { points: 2 });
          assert.equal(current().luck, 12);
          assert.equal(burn.dccSkill.sourceId, m.id);
          assert.equal(burn.dccSkill.spent, 2);
          assert(burn.dccSkill.total >= m.dccSkill.total + 2);
          await send(luck, { points: 2 }, 409);
          await send(prefix + "/thief-checks/" + burn.id + "/luck", { points: 1 }, 409);
          if (native) {
            stage = "luck rollback";
            const id = (await send(check, { key: "pickLock" })).message.id;
            db.exec(
              "CREATE TRIGGER no_message BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'test rollback'); END"
            );
            const url = prefix + "/thief-checks/" + id + "/luck";
            await send(url, { points: 1 }, 500);
            db.exec("DROP TRIGGER no_message");
            assert.equal(current().luck, 12);
            await send(url, { points: 1 });
            assert.equal(current().luck, 11);
            stage = "concurrent Luck";
            const fresh = (await send(check, { key: "pickLock" })).message.id;
            setDice(true);
            const spend = () =>
              fetch(base + prefix + "/thief-checks/" + fresh + "/luck", {
                method: "POST",
                headers: gm.headers,
                body: JSON.stringify({ points: 2 })
              }).then((r) => r.status);
            assert.deepEqual((await Promise.all([spend(), spend()])).sort(), [200, 409]);
            assert.equal(current().luck, 9);
            setDice(false);
          }
        }
        async function compare(sheet, b, round) {
          setSheet(sheet);
          // Reading a legacy inventory initializes armor and its fumble die.
          // Replay against the same effective sheet the attack receives.
          if (sheet.dccInventory) {
            const { characters } = await request(prefix + "/characters", { headers: gm.headers }, 200);
            assertions++;
            const visible = characters.find(({ id }) => id === pc.id);
            const armor = sheet.dccInventory.find((item) => item.kind === "armor" && item.equipped);
            assert.equal(visible.sheet.fumbleDie, armor.fumble);
            sheet = visible.sheet;
          }
          const { messages, diceAnimations } = await send(attack, b);
          const faces = messages.map((m) => Number(/\[(\d+)\]/.exec(m.detail)?.[1]));
          assert(faces.every((x) => x >= 1));
          const deed = messages[0].dccAttack.deed;
          await replay(
            [sheet, d, b, { faces, name: pc.name, id: pc.id, bonus: deed?.total ?? 0, reused: !!deed?.reused, round }],
            messages.map((m) => ({ body: m.body, detail: m.detail, record: m.dccAttack }))
          );
          return { messages, diceAnimations };
        }
        stage = "regular attacks";
        for (const sides of d.combat.dice)
          for (const ac of [undefined, 12, 28]) {
            await compare(sheet, { ...hand, sides, ac });
          }
        const paired = Object.keys(d.combat.pairedAttacks ?? {})[0];
        if (paired) {
          stage = "paired";
          const p = { ...hand, offhand: { weapon: w2, sides: d.combat.baseDie, damage: "1d4" } };
          for (const agility of [7, 18])
            for (let i = 0; i < 6; i++) await compare({ ...sheet, agility, class: paired }, p);
        }
        if (thief && d.combat.backstabClasses.includes(thief)) {
          stage = "backstab";
          for (let i = 0; i < 5; i++)
            await compare({ ...sheet, class: thief, backstab: 2 }, { ...hand, backstab: true });
        }
        const cls = d.combat.reuseDeedClasses?.[0];
        if (cls) {
          stage = "bonus die";
          const fighter = { ...sheet, class: cls, deedDie: "+d6+1" };
          const choices = d.combat.maneuver?.dialog?.choices;
          const name = d.combat.mightyDeeds?.[0]?.name;
          const choice = choices?.find((c) => c.value === name);
          const b = {
            ...hand,
            mightyDeed: name ? { name, ...(choice?.input?.required && { description: "Test" }) } : undefined
          };
          if (choices) {
            setSheet(fighter);
            if (choice?.input?.required) await send(attack, { ...hand, mightyDeed: { name } }, 400);
            const custom = choices.find((c) => c.value === "Custom");
            if (custom && !custom.input) {
              await send(attack, { ...hand, mightyDeed: { name: "Custom", description: "Unexpected" } }, 400);
              await compare(fighter, { ...hand, mightyDeed: { name: "Custom" } });
            }
          }
          for (let i = 0; i < 6; i++) {
            const first = (await compare(fighter, b)).messages[0];
            const next = (await compare(fighter, { ...b, sameRound: true })).messages[0];
            assert.equal(first.dccAttack.deed.total, next.dccAttack.deed.total);
          }
          stage = "physical bonus";
          setDice(true);
          const result = await compare(fighter, b);
          assert.equal(result.diceAnimations.length, 1);
          assert.equal(result.diceAnimations[0].dice.length, 2);
          assert(result.diceAnimations[0].physics.frames.length > 0);
          setDice(false);
        }
        stage = "typed weapons";
        if (d.inventory) {
          const blade = {
            id: "blade",
            kind: "weapon",
            name: "Blade",
            quantity: 1,
            notes: "",
            damage: "1d6",
            attack: 2,
            extraDamage: -1,
            training: "auto",
            mode: "melee",
            twoHanded: false,
            backstab: "",
            closeStrength: false
          };
          const shield = {
            id: "a",
            kind: "armor",
            name: "Guard",
            quantity: 1,
            notes: "",
            ac: 1,
            penalty: 0,
            speed: 0,
            fumble: "1d4",
            shield: true,
            equipped: true
          };
          await compare({ ...sheet, dccInventory: [blade, shield] }, { ...hand, itemId: blade.id });
          await send(attack, { ...hand, itemId: "gone" }, 409);
          setSheet({ ...sheet, dccInventory: [{ ...blade, twoHanded: true }, shield] });
          await send(attack, { ...hand, itemId: blade.id }, 400);
          const granted = Object.entries(d.combat.equipmentAttacks ?? {}).find(
            ([, rule]) => rule.requires === "shield" && rule.oncePerRound
          );
          if (granted && cls) {
            stage = "round bonuses";
            const [cl, rule] = granted;
            const fighter = { ...sheet, dccInventory: [blade, shield], class: cl, deedDie: "1d4" };
            setSheet(fighter);
            const path = prefix + "/encounters";
            const id = (await send(path, { name: "In the trees" }, 201)).encounter.id;
            const route = path + "/" + id;
            await send(route + "/combatants", { kind: "character", characterId: pc.id }, 201);
            await send(route + "/activate", {});
            const input = {
              ...hand,
              itemId: shield.id,
              weapon: rule.name + " (" + rule.damage + ")",
              damage: rule.damage,
              sides: rule.sides
            };
            const first = (await compare(fighter, input, 1)).messages[0].dccAttack;
            await send(attack, input, 409);
            if (d.combat.reuseDeedClasses.includes(cl)) {
              const second = (await compare(fighter, { ...hand, itemId: blade.id }, 1)).messages[0].dccAttack;
              assert.equal(second.deed.reused, true);
              assert.equal(second.deed.total, first.deed.total);
            }
            await send(route + "/dcc-next-round", { expectedRound: 1 }, 403, player);
            await send(route + "/dcc-next-round", {}, 400);
            await send(route + "/dcc-next-round", { expectedRound: 1 }, 204);
            await send(route + "/dcc-next-round", { expectedRound: 1 }, 409);
            await compare(fighter, input, 2);
            if (native) {
              stage = "round rollback";
              await send(route + "/dcc-next-round", { expectedRound: 2 }, 204);
              db.exec(
                "CREATE TRIGGER fail_attack BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'test rollback'); END"
              );
              await send(attack, input, 500);
              db.exec("DROP TRIGGER fail_attack");
              await compare(fighter, input, 3);
            }
          }
        }
        stage = "seeded follow-ups";
        const insert = (data, detail = "", body = "Test") =>
          Number(
            db
              .prepare(
                "INSERT INTO messages(room_id,account_id,kind,body,detail,dcc_attack_json) VALUES(?,?,'roll',?,?,?)"
              )
              .run(room, gm.account.id, body, detail, JSON.stringify({ label: "Blade", ...data })).lastInsertRowid
          );
        const damage = { expression: "4", modifier: -8 };
        const id = insert({ actions: { damage }, targetAc: null, outcome: "" });
        await send(follow(id, "miss"), {}, 404, player);
        await send(follow(id, "miss"), {});
        await send(follow(id, "miss"), {}, 409);
        await send(follow(id, "damage"), {}, 400);
        const old = insert({ actions: { damage } }, "roll · AC 0");
        await send(follow(old, "miss"), {}, 409);
        const hit = await send(follow(old, "damage"), {});
        assert(hit.message.body.endsWith(" → 1"));
        await send(follow(old, "damage"), {}, 400);
        const missing = insert({ actions: { critical: { expression: "1d6", modifier: 0, table: "missing" } } });
        await send(follow(missing, "critical"), {}, 409);
        stage = "critical and damage";
        const table = d.creation.baseCombat.criticalTable;
        const critical = insert({
          actions: { critical: { expression: "1d6", modifier: 1, table }, damage: { expression: "4", modifier: 5 } },
          deed: { total: 3, label: "focus" }
        });
        const response = await send(follow(critical, "critical"), {});
        assert(response.message.body.includes("weapon damage"));
        assert.equal(response.message.dccAttack.damageFor, critical);
        await send(follow(critical, "damage"), {}, 400);
        stage = "simultaneous damage";
        const race = insert({ actions: { damage: { expression: "2d6", modifier: 1 } } });
        setDice(true);
        const raceRoll = async () =>
          fetch(base + follow(race, "damage"), { method: "POST", headers: gm.headers, body: "{}" }).then(
            (r) => r.status
          );
        const statuses = await Promise.all([raceRoll(), raceRoll()]);
        assert.equal(statuses.filter((v) => v === 200).length, 1);
        assert(statuses.every((v) => [200, 400, 409].includes(v)));
        assert.equal(
          db.prepare("SELECT COUNT(*) AS n FROM messages WHERE json_extract(dcc_attack_json,'$.damageFor')=?").get(race)
            .n,
          1
        );
      } catch (error) {
        if (process.env.DEVILS_TEST_VERBOSE === "1") console.error(error);
        throw new Error("Failed during " + stage);
      } finally {
        db?.close();
      }
    }
  );
}
try {
  for (const root of roots) {
    const d = JSON.parse(await readFile(path.join(root, "system.json"), "utf8")).dccAdvancement;
    if (!d?.combat) continue;
    for (const native of [false, true]) await test(root, d, native);
  }
} finally {
  child.stdin.end();
  await closed;
}
console.log("Passed", assertions, "combat requests and", replays, "attack replays");
