import assert from "node:assert/strict";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { runSmoke } from "./harness.mjs";

// Legacy three-tier presets still apply to checks, free rolls and chat.
await runSmoke("Legacy dice tiers", async ({ setup, bytes, request, restartServers }) => {
  const gm = await setup("CastGM", "temporary-cast-password");
  const id = "test-legacy-tiers";
  const exported = await bytes("/api/admin/systems/toybox/export?as=" + id + "&name=Cast", { headers: gm.headers });
  const files = unzipSync(exported.bytes);
  const system = JSON.parse(strFromU8(files["system.json"]));
  system.defaultTheme = "jacaranda";
  system.dice.skillCheck = {
    dice: "2d6",
    success: "equal-or-over",
    defaultDifficulty: 7,
    label: "Scene",
    tiers: {
      miss: "Miss",
      weakHit: "Partial",
      strongHit: "Strong",
      strongHitAt: 10,
      modifierLimits: { min: -2, max: 3 }
    }
  };
  files["system.json"] = strToU8(JSON.stringify(system));
  const form = new FormData();
  form.append("bundle", new Blob([zipSync(files)]), id + ".devilsystem.zip");
  await request("/api/admin/systems", { method: "POST", headers: { cookie: gm.cookie }, body: form }, 201);
  const send = (path, body, method = "POST", status = 200) =>
    request(path, { method, headers: gm.headers, body: JSON.stringify(body) }, status);
  const { room } = await send("/api/rooms", { system: id, name: "Cast" }, "POST", 201);
  const prefix = "/api/rooms/" + room.id;
  const check = { difficulty: 7, label: "Scene" };
  await send(prefix + "/rolls", { expression: "1d6", check }, "POST", 400);
  await send(prefix + "/rolls", { expression: "2d6", check: { ...check, difficulty: 8 } }, "POST", 400);
  const result = await send(prefix + "/rolls", { expression: "2D6 + 99", check }, "POST", 201);
  assert.equal(result.roll.expression, "2d6+3");
  const total = result.roll.total;
  const label = total < 7 ? "Miss" : total < 10 ? "Partial" : "Strong";
  assert.equal(result.roll.outcome.label, label);
  assert.equal(result.diceAnimations[0].outcomeLabel, label);
  assert.deepEqual(result.message.dicePair.values, result.roll.rolls);
  assert.equal(result.message.dicePair.check, true);
  assert.equal(result.message.dicePair.appearance.texture, "ciruela-v1");
  const chat = await send(prefix + "/messages", { body: "/roll 2d6-30" }, "POST", 201);
  assert.match(chat.message.body, /^2d6-2 → .* · (Miss|Partial|Strong)$/);
  assert.equal(chat.message.dicePair.check, false);
  const hidden = await send(prefix + "/rolls", { expression: "2d6", invisible: true }, "POST", 201);
  assert.equal(hidden.message.dicePair, undefined);
  assert.ok(hidden.message.body.endsWith(" · " + hidden.roll.outcome.label));
  const separate = await send(prefix + "/rolls", { expression: "2d6", resultMode: "separate" }, "POST", 201);
  assert.equal(separate.message.dicePair, undefined);
  assert.equal(separate.roll.outcome, undefined);
  await restartServers();
  const { messages } = await request(prefix + "/messages", { headers: gm.headers });
  for (const { message } of [result, chat, hidden]) {
    const saved = messages.find((m) => m.id === message.id && m.private === message.private);
    assert.deepEqual(saved.dicePair, message.dicePair);
    assert.equal(saved.body, message.body);
  }
});
