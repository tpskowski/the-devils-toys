// Exercise a declarative system in disposable rooms on both hosts. Compare
// digests so CI diagnostics never contain the supplied book or its assets.
import { runSmoke } from "../harness.mjs";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
const [binary, ...roots] = process.argv.slice(2);
if (!binary || !roots.length) throw new Error("Provide a Rust binary and one or more Core system sources.");
export const digest = (v) =>
  createHash("sha256")
    .update(
      JSON.stringify(v, (k, v) => {
        if (["createdAt", "updatedAt", "installedAt", "expiresAt", "dccGearRevision"].includes(k)) return;
        if (v && typeof v === "object" && !Array.isArray(v))
          return Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]])
          );
        return v;
      }) ?? "undefined"
    )
    .digest("hex");
export async function compare(scenario, exercise) {
  let requests = 0,
    results = 0;
  async function run(root, def, native) {
    if (native) process.env.DEVILS_TEST_GAME_BIN = path.resolve(binary);
    else delete process.env.DEVILS_TEST_GAME_BIN;
    let stage = "setup";
    const values = {};
    const save = (k, v) => {
      assert(!Object.hasOwn(values, k), "Duplicate test " + k);
      values[k] = digest(v);
    };
    await runSmoke((native ? "Rust" : "Node") + " " + scenario, async (harness) => {
      let db;
      try {
        const { base, setup, redeem, installSystem, dataDir } = harness;
        const gm = await setup("Director", "example-keeper-password");
        const system = await installSystem(gm.cookie, root);
        const action = async (method, route, body, status = 200, user = gm) => {
          requests++;
          const r = await fetch(base + route, { method, headers: user.headers, body: JSON.stringify(body) });
          const v = await r.json();
          if (process.env.DEVILS_TEST_VERBOSE === "1" && status !== r.status)
            console.error("Unexpected", route, r.status, v.error);
          assert.equal(r.status, status, "HTTP status during " + stage);
          return v;
        };
        const post = (route, ...args) => action("POST", route, ...args);
        const get = (route, user = gm, status = 200) => action("GET", route, undefined, status, user);
        const room = (await post("/api/rooms", { system, name: "Casebook" }, 201)).room.id;
        const prefix = "/api/rooms/" + room;
        const invite = async (username) =>
          redeem((await post(prefix + "/invitations", { username }, 201)).invitation.token, "example-player-password");
        const player = await invite("Scout"),
          ally = await invite("Agent");
        db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
        db.exec("PRAGMA busy_timeout=5000");
        const enable = (v) => db.prepare("UPDATE rooms SET dice_3d_enabled=? WHERE id=?").run(+v, room);
        enable(false);
        const characters = prefix + "/characters";
        const pc = async (user, name, sheet = {}) => (await post(characters, { name, sheet }, 201, user)).character.id;
        const sheet = (id) => JSON.parse(db.prepare("SELECT sheet_json FROM characters WHERE id=?").get(id).sheet_json);
        const patch = (id, extra) =>
          db
            .prepare("UPDATE characters SET sheet_json=? WHERE id=?")
            .run(JSON.stringify({ ...sheet(id), ...extra }), id);
        const group = prefix + "/group";
        const mission = () =>
          JSON.parse(db.prepare("SELECT group_json FROM room_state WHERE room_id=?").get(room)?.group_json ?? "{}");
        const state = (extra) =>
          db
            .prepare(
              "INSERT INTO room_state(room_id,group_json) VALUES(?,?) ON CONFLICT(room_id) DO UPDATE SET group_json=excluded.group_json"
            )
            .run(room, JSON.stringify({ ...mission(), ...extra }));
        let id = 0;
        const token = () => "00000000-0000-4000-8000-" + String(++id).padStart(12, "0");
        await exercise({
          ...harness,
          step: (value) => (stage = value),
          save,
          action,
          get,
          post,
          gm,
          player,
          ally,
          db,
          room,
          prefix,
          native,
          def,
          enable,
          characters,
          pc,
          sheet,
          patch,
          group,
          mission,
          state,
          token
        });
      } catch (e) {
        if (process.env.DEVILS_TEST_VERBOSE === "1") console.error(e);
        throw new Error("Failed during " + stage);
      } finally {
        db?.close();
      }
    });
    return values;
  }
  for (const root of roots) {
    const def = JSON.parse(await readFile(path.join(root, "system.json"), "utf8"));
    if (!def.coreHeroCreation) continue;
    const first = await run(root, def, false),
      second = await run(root, def, true);
    assert.deepEqual(Object.keys(first), Object.keys(second));
    for (const k of Object.keys(first)) {
      assert.equal(first[k], second[k], "Result changed at " + k);
      results++;
    }
  }
  assert(results, "No comparable Core system exercised");
  console.log("Passed", requests, scenario, "requests with", results, "stable comparisons");
}
