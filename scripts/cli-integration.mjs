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
  const invite = tdt(["player", "invite", "Guest", ...target]);
  assert.equal(invite.url, base + "/invite/" + invite.invitation.token);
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
  await exerciseGm({ tdt, id, dest, asset, playerKey, dataDir, picture });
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

async function exerciseGm({ tdt, id, dest, asset, playerKey, dataDir, picture }) {
  function run(args, input, expected = 0) {
    return tdt(
      [...args.map(String), "--room", id],
      undefined,
      expected,
      typeof input === "string" ? input : JSON.stringify(input)
    );
  }
  assert.equal(tdt(["status"]).cli.gm, true);
  tdt(["npc", "list", "--room", id], playerKey, 4);
  tdt(["roll", "d6", "--room", id], playerKey, 4);
  tdt(["npc", "--room", id, "list", "--room", dest], undefined, 2);
  const guest = run(["player", "list"]).members.find((m) => m.username === "Guest").accountId;
  assert.equal(run(["player", "invitations"]).invitations[0].status, "redeemed");
  run(["player", "remove", guest, "--yes"]);
  assert.ok(run(["player", "candidates"]).accounts.some((a) => a.id === guest));
  run(["player", "add", guest]);
  const pending = run(["player", "invite", "SecondGuest"]).invitation;
  run(["player", "revoke", pending.id, "--yes"]);

  run(["room", "set", "--wiki", "on", "--calendar", "on", "--map-notation", "on", "--rule", "tags=on"]);
  const hero = run(["character", "create", "-"], {
    name: "Hero",
    sheet: {
      hpCurrent: 5,
      hpMax: 5,
      inventory: ["Cudgel", "Dagger", "Sling"],
      inventoryWeapons: [{ weapon: true, damage: "d8" }, { weapon: true, damage: "d4" }, true]
    }
  }).character;
  assert.equal(hero.ownerAccountId, null);
  run(["character", "portrait", hero.id, picture]);
  run(["character", "clear-portrait", hero.id, "--yes"]);
  tdt(["character", "assign", String(hero.id), String(guest), "--room", dest], undefined, 4);
  assert.equal(run(["character", "assign", hero.id, guest]).character.ownerAccountId, guest);
  run(["character", "update", hero.id, "-"], { name: "Renamed" });
  const edited = run(["character", "fields", hero.id, "-"], { hpCurrent: 3 }).character;
  assert.equal(edited.sheet.hpCurrent, 3);
  assert.equal(edited.sheet.hpMax, 5);
  const gear = run(["character", "fields", hero.id, "-"], { inventory: ["Lantern", "Dagger"] }).character.sheet;
  assert.deepEqual(gear.inventoryWeapons, [null, { weapon: true, damage: "d4" }]);
  const cleared = run(["character", "fields", hero.id, "-"], { inventory: [] }).character.sheet;
  assert.equal(cleared.inventoryWeapons, undefined);
  run(["character", "fields", hero.id, "-"], { typo: 3 }, 5);
  assert.equal(run(["character", "show", hero.id]).character.name, "Renamed");
  run(["character", "unassign", hero.id]);
  run(["character", "delete", hero.id], undefined, 2);
  run(["character", "delete", hero.id, "--yes"]);

  assert.ok(run(["npc", "catalog"]).catalog.some((n) => n.name === "Tin Rat"));
  const rat = run(["npc", "from-catalog", "Tin Rat"]).npc;
  const npc = run(["npc", "create", "-"], { name: "Watchman", statblock: { hp: 6 } }).npc;
  run(["npc", "update", npc.id, "-"], { name: "Scout", notes: "Hidden" });
  run(["npc", "reveal", npc.id]);
  assert.equal(run(["npc", "show", npc.id]).npc.revealed, true);
  run(["npc", "hide", npc.id]);
  assert.equal(run(["npc", "copy-to", npc.id, "--to-room", dest]).npc.roomId, Number(dest));
  assert.deepEqual(run(["tag", "set", "npc", npc.id, "guards"]).tags, ["guards"]);
  const fight = run(["encounter", "create", "At the gate"]).encounter;
  run(["encounter", "add-zone", fight.id, "Gate"]);
  const added = run(["encounter", "add", fight.id, "-"], { kind: "npc", npcId: rat.id });
  const combatant = added.encounter.combatants[0];
  run(["encounter", "activate", fight.id]);
  run(["encounter", "combatant", fight.id, combatant.id, "-"], { hpCurrent: 2, conditions: "Dazed" });
  assert.equal(run(["encounter", "show", fight.id]).encounter.combatants[0].hpCurrent, 2);
  run(["encounter", "deactivate", fight.id]);
  run(["encounter", "delete", fight.id, "--yes"]);
  run(["npc", "delete", npc.id, "--yes"]);

  const time = run(["calendar", "show"]).calendar;
  const advanced = run(["calendar", "advance", "3d"]).calendar;
  assert.equal(advanced.day, time.day + 3);
  assert.equal(advanced.revision, time.revision + 1);
  run(["calendar", "update", "-"], time, 5);
  run(["calendar", "event", "-"], { name: "Solstice", year: 1, month: 0, day: 4, hidden: true });
  const folder = run(["wiki", "folder-create", "Places"]).folder;
  const note = run(["wiki", "push", "-", "--title", "The gate", "--folder", folder.id], "A & B").page;
  assert.equal(run(["wiki", "search", "A & B"]).pages[0].slug, note.slug);
  const push = ["wiki", "push", "-", "--slug", note.slug, "--revision", note.revision];
  run(push, "Revised");
  run(push, "Stale", 5);
  assert.equal(run(["wiki", "show", note.slug]).page.markdown, "Revised");
  run(["wiki", "legend", asset, note.slug]);
  run(["wiki", "share", note.slug]);
  run(["wiki", "unshare", note.slug]);
  run(["wiki", "legend", asset, "--clear"]);
  run(["wiki", "delete", note.slug, "--yes"]);
  run(["wiki", "folder-delete", folder.id, "--yes"]);

  run(["library", "rename", asset, "North gate"]);
  run(["library", "set", asset, "--visible", "on"]);
  run(["notation", "add", asset, "-"], { kind: "box", x: 0, y: 0, width: 0.3, height: 0.4, color: "#e53935" });
  assert.equal(run(["notation", "list", asset]).notations.length, 1);
  run(["notation", "clear", asset, "--yes"]);
  run(["library", "delete", asset, "--yes"]);

  const listKey = run(["item", "list"]).lists[0].key;
  const lantern = run(["item", "create", "-"], { listKey: "inventory", name: "Lantern", cost: "77" }).item;
  run(["item", "customise", "toybox/lantern"], undefined, 5);
  const items = run(["item", "list"]).lists.flatMap((list) => list.items);
  assert.equal(items.find((item) => item.id === lantern.id).cost, "77");
  assert.ok(items.some((item) => item.id === "toybox/lantern"));
  run(["item", "delete", lantern.id, "--yes"]);
  const item = run(["item", "create", "-"], { listKey, name: "Knife", spec: "D6" }).item;
  assert.equal(run(["item", "copy-to", item.id, "--to-room", dest]).copied, 1);
  const extra = run(["item", "create", "-"], { listKey, name: "Spare lantern" }).item;
  const destinationCount = () => tdt(["item", "list", "--room", dest]).counts.added;
  const beforeCopy = destinationCount();
  run(["item", "copy-to", extra.id, item.id, "--to-room", dest], undefined, 5);
  assert.equal(destinationCount(), beforeCopy);
  run(["item", "delete", extra.id, "--yes"]);
  assert.equal(run(["item", "copy-to", item.id, "--to-room", dest, "--replace"]).copied, 1);
  run(["item", "delete", item.id, "--yes"]);
  run(["group", "update", "-"], { state: { creed: "Old", treasury: 77 } });
  const revision = run(["group", "show"]).revision;
  run(["group", "update", "-"], { revision, state: { creed: "Owe nothing" } });
  run(["group", "update", "-"], { revision, state: { treasury: 0 } }, 5);
  assert.equal(run(["group", "show"]).state.treasury, 77);
  assert.equal(run(["group", "show"]).state.creed, "Owe nothing");
  for (const kind of ["hireling", "asset", "obligation"]) {
    const entry = run([kind, "create", "-"], { name: "Example" })[kind];
    run([kind, "update", entry.id, "-"], { revision: entry.revision, name: "Changed" });
    assert.equal(run([kind, "show", entry.id])[kind].name, "Changed");
    if (kind !== "obligation") {
      run([kind, "portrait", entry.id, picture]);
      run([kind, "clear-portrait", entry.id, "--yes"]);
    }
    run([kind, "delete", entry.id, "--yes"]);
  }

  const mp3 = path.join(dataDir, "track.mp3");
  // Empty MPEG frames with a known duration for server-driven playback.
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0]);
  await writeFile(mp3, Buffer.concat(Array(80).fill(frame)));
  const track = run(["music", "upload", mp3]).track;
  const second = run(["music", "upload", mp3]).track;
  const playlist = run(["playlist", "create", "Boss Fight"]).playlist;
  run(["playlist", "update", playlist.id, "-"], { trackIds: [track.id, second.id] });
  run(["playlist", "update", playlist.id, "-"], { name: "Invalid", trackIds: [track.id, 999999] }, 5);
  const preserved = run(["playlist", "list"]).playlists.find((p) => p.id === playlist.id);
  assert.equal(preserved.name, "Boss Fight");
  assert.deepEqual(preserved.trackIds, [track.id, second.id]);
  assert.equal(run(["music", "play", "Boss Fight"]).playback.trackId, track.id);
  assert.equal(run(["music", "pause"]).playback.playing, false);
  assert.equal(run(["music", "resume"]).playback.playing, true);
  const deadline = Date.now() + 8000;
  while (run(["music", "list"]).playback.trackId !== second.id) {
    assert.ok(Date.now() < deadline, "Playlist did not advance without a GM browser");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  run(["music", "stop"]);
  run(["music", "delete", second.id, "--yes"]);
  run(["playlist", "delete", playlist.id, "--yes"]);
  run(["music", "delete", track.id, "--yes"]);
  assert.equal(run(["roll", "2d6+3", "--private"]).private, true);
  run(["roll", "--file", "-", "--private"], { matchingFollowUp: {} }, 2);
  run(["roll", "--file", "-", "--invisible"], { matchingFollowUp: {} }, 2);
  run(["roll", "--history"]);
  const tables = run(["table", "list"]);
  const set = tables.sets.find((s) => s.id === tables.roomSetId);
  const table = set.tables.find((t) => t.name === "Weather (d6)");
  assert.equal(run(["table", "show", set.id, table.id]).table.id, table.id);
  assert.ok(run(["table", "roll", set.id, table.id, "--visibility", "invisible"]).roll);
  run(["room", "archive", "--yes"]);
  assert.equal(run(["room", "show"]).room.archived, true);
  run(["room", "restore"]);
}
