import { runSmoke } from "../harness.mjs";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
const binary = path.resolve(process.argv[2]);
export async function compare(scenario, exercise) {
  async function run(native) {
    if (native) process.env.DEVILS_TEST_GAME_BIN = binary;
    else delete process.env.DEVILS_TEST_GAME_BIN;
    const results = {};
    const save = (key, value) => {
      if (Buffer.isBuffer(value)) value = createHash("sha256").update(value).digest("hex");
      if (value === undefined) value = null;
      assert(!Object.hasOwn(results, key), "Duplicate case " + key);
      results[key] = JSON.parse(
        JSON.stringify(value, (k, v) => {
          if (k === "createdAt" || k === "updatedAt" || k === "installedAt" || k === "expiresAt") return;
          if (k === "id" && typeof v === "string" && /^[0-9a-f-]{36}$/.test(v)) return "generated";
          return v;
        })
      );
    };
    await runSmoke((native ? "Rust" : "Node") + " " + scenario, async (harness) => {
      const { json, setup, redeem } = harness;
      const gm = await setup("Keeper", "example-strong-password");
      const action = async (method, url, value, status = 200, user = gm) =>
        (await json(url, { method, headers: user.headers, body: JSON.stringify(value) }, status)).body;
      const post = (path, body, status = 201, user = gm) => action("POST", path, body, status, user);
      const get = async (url, user = gm, expected = 200) => (await json(url, { headers: user.headers }, expected)).body;
      const first = await post("/api/rooms", { system: "toybox", name: "L'Île éclair ⚔" });
      const second = await post("/api/rooms", { system: "plainbox", name: "L'Île éclair ⚔" });
      save("first", first);
      save("next", second);
      const room = first.room.id;
      const prefix = "/api/rooms/" + room;
      const invitation = (await post(prefix + "/invitations", { username: "Observer" })).invitation;
      const player = await redeem(invitation.token, "example-player-password");
      await exercise({ ...harness, save, action, post, get, room, player, gm, prefix, other: second.room.id, native });
    });
    return results;
  }
  const reference = await run(false);
  const actual = await run(true);
  assert.deepEqual(Object.keys(actual), Object.keys(reference));
  for (const [key, value] of Object.entries(reference)) assert.deepEqual(actual[key], value, "Difference at " + key);
  console.log("Matched", Object.keys(reference).length, scenario, "cases.");
}
