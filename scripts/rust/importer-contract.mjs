// Run the offline importer and the host in all four combinations.
import { compare } from "./room-cases.mjs";
import { sample, stage, download } from "./campaign-cases.mjs";
import { unzipSync } from "fflate";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import path from "node:path";
const [exe, kit, ...systems] = process.argv.slice(2);
const bin = path.resolve(exe);
const cwd = path.resolve(kit);
const temp = mkdtempSync(path.join(tmpdir(), "devils-kit-"));
const env = { ...process.env };
delete env.DEVILS_TOYS_CAMPAIGN_BIN;
function call(native, command, args, code = 0, sensitive = false) {
  const out = spawnSync(
    native ? bin : process.execPath,
    native ? ["campaign", command, ...args] : ["tools/" + command + ".mjs", ...args],
    { cwd, env, encoding: "utf8" }
  );
  assert.equal(out.status, code, sensitive ? "System check failed" : out.stderr);
  return out;
}
function write(folder, name, value) {
  const p = path.join(folder, name);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, value instanceof Uint8Array || typeof value === "string" ? value : JSON.stringify(value));
}
try {
  const packs = [];
  for (let v = 1; v <= 4; v++) {
    const source =
      v <= 2
        ? path.join(cwd, "campaigns", v === 1 ? "sample-harbour-map-pack" : "sample-vaults-under-vane")
        : path.join(temp, "source-" + v);
    if (v > 2) {
      const files = sample();
      files["manifest.json"].bundleVersion = v;
      if (v === 4) files["room.json"].groupState["$director.secret"] = "do-not-reveal";
      for (const [k, data] of Object.entries(files)) write(source, k, data);
    }
    const { campaignId } = JSON.parse(readFileSync(path.join(source, "manifest.json")));
    const archives = [false, true].map((native) => {
      const dir = path.join(temp, v + "-" + native);
      const dest = path.join(dir, campaignId + ".devilcampaign.zip");
      const build = () => {
        call(native, "build", [source, "--out", dir]);
        return readFileSync(dest);
      };
      call(native, "check", [source]);
      const first = build();
      assert.deepEqual(build(), first, "Repeated build is deterministic");
      return first;
    });
    assert.deepEqual(unzipSync(archives[1]), unzipSync(archives[0]));
    packs.push(archives);
  }
  console.log("Matched repeated builds and all extracted files for campaign versions 1–4.");
  const scratch = path.join(temp, "individual");
  const out = path.join(temp, "dist");
  write(scratch, "campaign.md", "# Traveller");
  const file = path.join(out, "individual.devilcampaign.zip");
  call(true, "build", [scratch, "--out", out]);
  const before = readFileSync(file);
  write(scratch, "room.json", { unknown: true });
  call(true, "build", [scratch, "--out", out], 1);
  assert.deepEqual(readFileSync(file), before);
  write(scratch, "room.json", {});
  call(true, "build", [scratch, "--out", path.join(scratch, "output")], 1);
  assert(!existsSync(path.join(scratch, "output")));
  if (process.platform !== "win32") {
    symlinkSync(file, path.join(scratch, "maps"));
    call(true, "check", [scratch], 1);
    rmSync(path.join(scratch, "maps"));
  }
  for (const native of [false, true]) {
    call(native, "check", [], 2);
    call(native, "build", [], 2);
    call(native, "check", [scratch, "--system"], 2);
  }
  // Authoring happens before the room chooses its books. Accept any
  // declared representation, preserve builder data, and check each PC once.
  const options = [{ value: "east" }, { value: "west" }];
  const profile = path.join(temp, "profiles");
  const pc = path.join(temp, "pregenerated");
  write(profile, "devilsystem.json", { app: "devils-toys-system", systemId: "profiles" });
  write(profile, "items.json", { lists: {} });
  write(profile, "system.json", {
    id: "profiles",
    name: "Profiles",
    characterSheet: {
      sections: [
        {
          fields: [
            { key: "hp", kind: "number" },
            { key: "side", kind: "text", options },
            { key: "talents", kind: "entries" }
          ]
        }
      ],
      lists: [{ key: "pack" }]
    },
    composition: {
      bases: [{ characterSheet: { sections: [{ fields: [{ key: "hp", kind: "checkbox" }] }] } }],
      modules: [{ characterSheet: { fields: [{ field: { key: "crew", kind: "text" } }] } }],
      mechanicVariants: [
        {
          characterSheet: {
            sections: [
              {
                fields: [
                  { key: "notes", kind: "textarea" },
                  { key: "habits", kind: "vices" }
                ]
              }
            ]
          }
        }
      ]
    }
  });
  write(pc, "manifest.json", { ...sample()["manifest.json"], system: "profiles" });
  write(pc, "room.json", { characterWizardOnEntry: false, theme: "paper", dice3dTheme: "paper" });
  const cases = [
    [
      {
        hp: false,
        side: "west",
        builder: { rank: 2 },
        pack: [null, "Rope"],
        talents: [{ title: "Gold", creationGrant: "gift" }]
      },
      0
    ],
    [{ hp: 3, side: "", notes: "", habits: [{ name: "Tea" }] }, 0],
    [{ hp: "" }, 0],
    ...[
      { hp: null },
      { notes: false },
      { crew: 1 },
      { side: "up" },
      { pack: "Rope" },
      { habits: [{}] },
      { talents: [{ title: "Gold", creationGrant: 4 }] }
    ].map((sheet) => [sheet, 1])
  ];
  for (const [sheet, code] of cases) {
    write(pc, "characters/hero.json", { name: "Hero", sheet });
    for (const native of [false, true]) {
      const result = call(native, "check", [pc, "--system", profile], code);
      if (code) assert.match(result.stderr + result.stdout, /sheet\./);
    }
  }
  console.log("Validated", cases.length, "PC sheet variations across optional system profiles.");
  for (const root of systems) {
    const { id, initiative, npcStatblock, characterSheet } = JSON.parse(
      readFileSync(path.resolve(root, "system.json"))
    );
    const hp = npcStatblock.hitPointsKey;
    const row = { npc: "npcs/example.json" };
    if (initiative.sides?.length) row.side = initiative.sides[0].id;
    write(scratch, "manifest.json", { ...sample()["manifest.json"], system: id });
    write(scratch, "npcs/example.json", { name: "Test", statblock: { [hp]: 6 } });
    write(scratch, "encounters/example.json", { name: "Test", combatants: [row] });
    write(
      scratch,
      "items/index.json",
      characterSheet.lists.length ? { added: [{ name: "Test", listKey: characterSheet.lists[0].key }] } : {}
    );
    const args = [scratch, "--system", path.resolve(root)];
    for (const native of [false, true]) {
      call(native, "check", args, 0, true);
      call(native, "build", [...args, "--out", out], 0, true);
    }
    write(scratch, "npcs/example.json", { name: "Test", statblock: { doesNotExist: 1 } });
    for (const native of [false, true]) call(native, "check", args, 1, true);
  }
  console.log("Checked", systems.length, "local system vocabularies, CLI exit codes and failed builds.");
  for (const [index, kind] of ["Node", "Rust"].entries())
    await compare(kind + " importer ZIPs", async (ctx) => {
      for (const [i, archives] of packs.entries()) {
        const label = "version " + (i + 1);
        const room = (await ctx.post("/api/rooms", { name: label, system: "toybox" })).room.id;
        const prefix = "/api/rooms/" + room;
        const scope = { ...ctx, prefix };
        const preview = await stage(scope, archives[index]);
        const { token, ...body } = preview;
        ctx.save(label + " preview", body);
        const result = await ctx.post(prefix + "/campaign/" + token + "/apply", { takeRoomSettings: true }, 200);
        assert(result.media.added > 0);
        ctx.save(label + " applied", result);
        await download(scope, label);
      }
    });
} finally {
  rmSync(temp, { recursive: true, force: true });
}
