// Unix integration check. SIGKILL only a child we started in the harness.
import { runSmoke } from "../harness.mjs";
import { host } from "./restart.mjs";
import { archive, sample, stage, png } from "./campaign-cases.mjs";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readdirSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setImmediate as tick } from "node:timers/promises";
import path from "node:path";
import assert from "node:assert/strict";
const bin = path.resolve(process.argv[2]);
process.env.DEVILS_TEST_GAME_BIN = bin;
const N = 600;
const file = (i) => "maps/pic-" + i + ".png";
const files = { "manifest.json": sample()["manifest.json"] };
for (let i = 0; i < N; i++) files[file(i)] = png(i % 256);
const bytes = archive(files);

await runSmoke("Recover interrupted campaign stages, commits and file publication", async (h) => {
  const { dataDir, request } = h;
  const password = "strong-example-password";
  const gm = await h.setup("Keeper", password);
  const prefix =
    "/api/rooms/" +
    (
      await request(
        "/api/rooms",
        { method: "POST", headers: gm.headers, body: JSON.stringify({ name: "Home", system: "toybox" }) },
        201
      )
    ).room.id;
  const ctx = { ...h, gm, prefix };
  await h.stopGameServer();
  const db = new DatabaseSync(path.join(dataDir, "devils-toys.sqlite"));
  db.exec("PRAGMA busy_timeout=5000");
  const media = db.prepare("SELECT count(*) AS n FROM media");
  const imports = path.join(dataDir, "imports");
  const uploads = path.join(dataDir, "uploads");
  const journal = path.join(uploads, ".pending");
  const pending = () => (existsSync(journal) ? readdirSync(journal).length : 0);
  const listed = () => readdirSync(uploads).filter((n) => !n.startsWith("."));
  const url = (token) => prefix + "/campaign/" + token;
  const apply = async (token, status = 200) =>
    request(
      url(token) + "/apply",
      { method: "POST", headers: gm.headers, body: JSON.stringify({ policy: "add" }) },
      status
    );
  const wait = async (predicate) => {
    const end = Date.now() + 15000;
    while (!predicate()) {
      assert(Date.now() < end, "Missed the intended interruption point");
      await tick();
    }
  };
  const check = () => {
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.equal(pending(), 0);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='rust_campaign_receipts'").get(), undefined);
    assert.equal(readFileSync(path.join(uploads, "local.txt"), "utf8"), "local");
    assert.equal(readFileSync(path.join(imports, "manual", "notes"), "utf8"), "unrelated");
  };
  let server;
  const restart = async (env = {}) => {
    server = await host(h, bin, { env });
  };
  try {
    await restart({ DEVILS_TOYS_CAMPAIGN_STAGE_TTL_HOURS: "0", DEVILS_TOYS_CAMPAIGN_TEXT_LIMIT_MB: "1" });
    mkdirSync(path.join(imports, "manual"), { recursive: true });
    writeFileSync(path.join(imports, "manual", "notes"), "unrelated");
    writeFileSync(path.join(uploads, "local.txt"), "local");
    const old = await stage(ctx, { "campaign.md": "old" });
    const large = await stage(ctx, { "campaign.md": "a".repeat(1024 * 1024 + 1) }, 400);
    assert.match(large.error, /combined/);
    await request(url(old.token), { headers: gm.headers }, 404);
    const expanding = () => readdirSync(imports).some((n) => n.startsWith(".campaign-"));
    // Revoke the session after authentication but before publication.
    const promise = stage(ctx, bytes, 401);
    await wait(expanding);
    db.exec("DELETE FROM sessions");
    await promise;
    assert.equal(expanding(), false);
    ctx.gm = await h.login("Keeper", password);
    Object.assign(gm, ctx.gm);
    const interrupted = stage(ctx, bytes).catch(() => null);
    await wait(expanding);
    await server.stop("SIGKILL");
    assert.equal(await interrupted, null);
    assert(expanding());
    await restart({ DEVILS_TOYS_CAMPAIGN_STAGE_TTL_HOURS: "0" });
    const { token } = await stage(ctx, bytes);
    assert(!expanding());
    check();
    // First shutdown with uncommitted rows and public links.
    const beforeCommit = apply(token).catch(() => null);
    await wait(() => pending() > 5);
    await server.stop("SIGKILL");
    assert.equal(await beforeCommit, null);
    assert(pending() > 0);
    assert.equal(media.get().n, 0);
    await restart();
    check();
    assert.deepEqual(listed(), ["local.txt"]);
    await request(url(token), { headers: gm.headers });
    // Repeat the same request. Kill as soon as another connection can see
    // the new rows, before the post-commit sweep finishes.
    const afterCommit = apply(token).catch(() => null);
    await wait(() => media.get().n === N);
    await server.stop("SIGKILL");
    assert.equal(await afterCommit, null);
    assert(pending() > 0);
    assert(existsSync(path.join(imports, ".applying-" + token)));
    await restart();
    check();
    await apply(token, 404);
    assert.equal(listed().length, N + 1);
    assert.equal(media.get().n, N);
    for (const row of db.prepare("SELECT filename,stored_name FROM media").all())
      assert.deepEqual(readFileSync(path.join(uploads, row.stored_name)), Buffer.from(files["maps/" + row.filename]));
    assert.equal(
      readdirSync(imports).some((n) => n.includes(token)),
      false
    );
    await server.stop();
    await restart();
    check();
    assert.equal(media.get().n, N);
  } finally {
    db.close();
    await server?.stop();
  }
});
