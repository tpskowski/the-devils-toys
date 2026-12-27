// A slow reader owns its temporary ZIP until the HTTP body is dropped.
// Keep this isolated from timings and ordinary Node/Rust behavior comparisons.
import assert from "node:assert/strict";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { open, readdir, stat } from "node:fs/promises";
import { runSmoke } from "../harness.mjs";

process.env.DEVILS_TEST_GAME_BIN = path.resolve(process.argv[2]);
await runSmoke("Native export disk limits and disconnects", async ({ dataDir, base, setup, request, sleep }) => {
  const gm = await setup("Exporter", "export-test-password");
  const { room } = await request(
    "/api/rooms",
    { method: "POST", headers: gm.headers, body: JSON.stringify({ system: "toybox", name: "Export test" }) },
    201
  );
  const jobs = path.join(dataDir, "exports");
  const name = "large.png";
  const source = path.join(dataDir, "uploads", name);
  const size = 16 * 1024 ** 2;
  const file = await open(source, "wx");
  try {
    await file.write(Buffer.from("89504e470d0a1a0a", "hex"));
    await file.truncate(size);
  } finally {
    await file.close();
  }
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  try {
    db.prepare(
      "INSERT INTO media(room_id,uploaded_by,kind,category,filename,display_name,stored_name,mime_type,size) VALUES(?,?,'scene','map',?,?,?,'image/png',?)"
    ).run(room.id, gm.account.id, name, "Large", name, size);
  } finally {
    db.close();
  }
  const count = async () => (await readdir(jobs)).filter((v) => v.startsWith("job-")).length;
  const settle = async (expected) => {
    for (let i = 0; i < 200; i++) {
      if ((await count()) === expected && (await stat(source)).nlink === expected + 1) return;
      await sleep(25);
    }
    throw Error("Staged files or media links outlived their response.");
  };
  const get = async (headers = {}) =>
    fetch(base + "/api/rooms/" + room.id + "/campaign/export", {
      headers: { ...gm.headers, ...headers },
      signal: AbortSignal.timeout(30000)
    });
  const downloads = [];
  try {
    for (let i = 0; i < 2; i++) {
      const response = await get();
      downloads.push(response);
      assert.equal(response.status, 200);
      assert(+response.headers.get("content-length") > size);
    }
    await settle(2);
    const refused = await get();
    assert.equal(refused.status, 503);
    assert.match((await refused.json()).error, /busy/);
    await downloads.pop().body.cancel();
    await settle(1);
    const resumed = await get({ range: "bytes=0-3" });
    assert.equal(resumed.status, 206);
    assert.equal(Buffer.from(await resumed.arrayBuffer()).toString("hex"), "504b0304");
    await settle(1);
  } finally {
    await Promise.all(downloads.map((r) => r.body?.cancel()));
  }
  await settle(0);
  assert.equal((await stat(source)).size, size);
});
