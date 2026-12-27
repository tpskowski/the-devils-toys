// Prove both hosts can resume each other's browser cookies and personal
// credentials. Test only loopback and never send keys to the test log.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { runSmoke } from "../harness.mjs";
import { host } from "./restart.mjs";

const exe = path.resolve(process.argv[2]);
const cwd = path.resolve(process.env.DEVILS_TEST_REFERENCE_ROOT || ".");
delete process.env.DEVILS_TEST_GAME_BIN;
await runSmoke("CLI key cross-open", async (h) => {
  const gm = await h.setup("KeyTester", "example-test-credentials");
  const keys = "/api/account/cli-keys";
  const headers = { ...gm.headers, "X-TDT-Account": String(gm.account.id), "X-TDT-Keys": "1" };
  const secrets = [];
  const issue = async (label) => {
    const { body, response } = await h.json(
      keys,
      { method: "POST", headers, body: JSON.stringify({ label, days: 1 }) },
      201
    );
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert(typeof body.key === "string");
    secrets.push(body.key);
    return { authorization: "Bearer " + body.key };
  };
  async function check(credential, expected = 200) {
    const { response, body } = await h.json("/api/me", { headers: credential }, expected);
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (expected === 200) assert.deepEqual(body.account, gm.account);
  }
  const revoke = (credential) => h.json("/api/cli-keys/current", { method: "DELETE", headers: credential }, 204);
  const node = await issue(" Node ");
  await h.stopGameServer();
  async function visit(binary, run) {
    const server = await host(h, binary, { cwd });
    try {
      await run();
    } finally {
      await server.stop();
    }
    for (const secret of secrets) assert(!server.output().includes(secret), "Key in diagnostic log");
  }
  let rust;
  await visit(exe, async () => {
    await check(node);
    const before = await h.request(keys, { headers });
    assert.equal(before.keys[0].label, "Node");
    assert(!JSON.stringify(before).includes(secrets[0]));
    rust = await issue(" Rust ");
    await check(rust);
    await check({ ...rust, cookie: gm.cookie }, 401);
    await check({ ...rust, cookie: "devils_session=" }, 401);
    await h.json(
      "/api/rooms",
      {
        headers: { ...rust, "content-type": "application/json" },
        method: "POST",
        body: JSON.stringify({ name: "Key room", system: "toybox" })
      },
      201
    );
    await h.json("/api/rooms/1/messages", { headers: rust }, 403);
    await h.json(keys, { headers: rust }, 403);
    await h.json(
      keys,
      { headers, method: "POST", body: JSON.stringify({ label: "Denied", days: 1, accountId: 123 }) },
      400
    );
    await h.json(keys, { headers: { ...headers, "X-TDT-Account": "0" + gm.account.id } }, 409);
    await revoke(node);
    await check(node, 401);
  });
  await visit(null, async () => {
    await check(node, 401);
    await check(rust);
    const list = await h.request(keys, { headers });
    assert.deepEqual(
      list.keys.map((k) => k.label),
      ["Rust"]
    );
    assert(list.keys[0].lastUsedAt);
    await revoke(rust);
  });
  await visit(exe, async () => {
    await check(node, 401);
    await check(rust, 401);
    assert.deepEqual((await h.request(keys, { headers })).keys, []);
  });
  for (const entry of await readdir(path.join(h.dataDir, "logs"), { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const data = await readFile(path.join(h.dataDir, "logs", entry.name), "utf8");
    for (const secret of secrets) assert(!data.includes(secret), "Key in persisted log");
  }
});
