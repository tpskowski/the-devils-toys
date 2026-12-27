// Optional cross-repository test. Run after building the game server and Rust CLI:
// node scripts/cli-integration.mjs ../the-devils-cli/target/debug/tdt
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { runSmoke } from "./harness.mjs";
const exe = process.argv[2];
assert.ok(exe, "Pass the path to tdt as the first argument.");

await runSmoke("Rust CLI integration", async ({ base, setup, request, login, dataDir, redeem }) => {
  const admin = await setup("TestAdmin", "cli-admin-password");
  await request(
    "/api/accounts",
    {
      method: "POST",
      headers: admin.headers,
      body: JSON.stringify({ username: "MorningGM", role: "gm", password: "test-gm-password" })
    },
    201
  );
  const gm = await login("MorningGM", "test-gm-password");
  async function issue(actor) {
    return (
      await request(
        "/api/account/cli-keys",
        {
          method: "POST",
          headers: { ...actor.headers, "X-TDT-Keys": "1", "X-TDT-Account": String(actor.account.id) },
          body: JSON.stringify({ label: "Integration", days: 1 })
        },
        201
      )
    ).key;
  }
  const key = await issue(gm);
  const adminKey = await issue(admin);
  function tdt(args, credential = key, expected = 0, input) {
    const env = { ...process.env, TDT_HOST: base, TDT_CONFIG_DIR: path.join(dataDir, "cli") };
    if (credential) env.TDT_KEY = credential;
    else delete env.TDT_KEY;
    const out = spawnSync(exe, [...args, "--json"], { encoding: "utf8", env, input, timeout: 30000 });
    if (out.error) throw out.error;
    assert.equal(out.status, expected, args.join(" ") + " " + out.stderr);
    return JSON.parse(expected ? out.stderr : out.stdout);
  }
  assert.equal(tdt(["status"]).cli.version, 1);
  assert.equal(tdt(["auth", "status"]).account.role, "gm");
  assert.ok(tdt(["docs", "gm/campaigns", "--text"]).markdown);
  const room = tdt(["room", "create", "Morning Table", "--system", "toybox"]).room;
  const id = String(room.id);
  const target = ["--room", id];
  assert.equal(tdt(["room", "list", "--configurable"]).rooms[0].id, room.id);
  assert.equal(tdt(["room", "show", ...target]).room.role, "gm");
  tdt(["room", "set", ...target, "--wiki", "off", "--music", "on"]);
  assert.equal(tdt(["room", "config", ...target]).room.wikiEnabled, false);
  tdt(["room", "config", ...target], adminKey, 4);
  assert.equal(tdt(["room", "config", ...target, "--view-private"], adminKey).room.access, "admin");
  tdt(["admin", "system", "list"], key, 4);
  assert.ok(tdt(["admin", "system", "list"], adminKey).systems.length);
  tdt(["admin", "system", "retire", "plainbox", "--yes"], adminKey);
  tdt(["admin", "system", "restore", "plainbox"], adminKey);
  const invite = await request(
    "/api/rooms/" + id + "/invitations",
    { method: "POST", headers: gm.headers, body: JSON.stringify({ username: "Guest" }) },
    201
  );
  const player = await redeem(invite.invitation.token, "guest-test-password");
  const playerKey = await issue(player);
  tdt(["room", "list", "--configurable"], playerKey, 4);
  const picture = path.join(dataDir, "tiny map.png");
  await writeFile(
    picture,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sL9sAAAAASUVORK5CYII=",
      "base64"
    )
  );
  const asset = String(tdt(["library", "upload", picture, "--kind", "map", ...target]).media.id);
  const library = ["library", "list", ...target];
  assert.equal(tdt(library, playerKey).library.length, 0);
  tdt(["map", "show", asset, ...target], playerKey, 4);
  tdt(["map", "show", asset, ...target]);
  assert.equal(String(tdt(library, playerKey).map.id), asset);
  tdt(["map", "clear", ...target]);
  assert.equal(tdt(library, playerKey).library.length, 1);
  tdt(["library", "hide", asset, ...target]);
  assert.equal(tdt(library, playerKey).library.length, 0);
  const zip = path.join(dataDir, "Friday.devilcampaign.zip");
  tdt(["campaign", "export", ...target, "--out", zip]);
  const dest = String(tdt(["room", "create", "Friday Night", "--system", "toybox"]).room.id);
  const preview = ["campaign", "import", zip, "--room", dest, "--preview"];
  const { stage } = tdt(preview);
  assert.equal(tdt(["library", "list", "--room", dest]).library.length, 0);
  tdt(["campaign", "apply", stage, "--room", id, "--yes"], key, 4);
  assert.equal(tdt(["campaign", "apply", stage, "--room", dest, "--yes"]).media.added, 1);
  const next = tdt(preview);
  tdt(["campaign", "discard", next.stage, "--room", dest]);
  assert.ok(tdt(["room", "create", "--from-campaign", zip, "--yes"]).room.id);
  if (process.env.TDT_TEST_KEYRING === "1") {
    // The temporary loopback port keeps this credential separate from saved profiles.
    const stored = await issue(gm);
    tdt(["auth", "login", "--key-stdin"], null, 0, stored + "\n");
    try {
      assert.equal(tdt(["auth", "status"], null).account.role, "gm");
    } finally {
      tdt(["auth", "logout"], null);
    }
    tdt(["auth", "status"], stored, 3);
  }
});
