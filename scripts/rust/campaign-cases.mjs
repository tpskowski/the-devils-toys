// Material generated entirely for Toybox. Both hosts expand the exact same bytes.
import { zipSync, strToU8, unzipSync } from "fflate";
import assert from "node:assert/strict";
export function png(n) {
  const data = Buffer.alloc(96, n);
  Buffer.from("89504e470d0a1a0a", "hex").copy(data);
  return data;
}
export function sample() {
  const track = Buffer.alloc(110, 0);
  track.write("ID3");
  return {
    "manifest.json": {
      app: "devils-toys-campaign",
      bundleVersion: 3,
      campaignId: "example",
      name: "Islands",
      system: "toybox",
      version: "1.0"
    },
    "room.json": { name: "Islands ✨", theme: "grim", musicEnabled: true, wikiEnabled: true, groupState: { coins: 4 } },
    "calendar.json": {
      year: 222,
      month: 1,
      day: 1,
      daysPerWeek: 7,
      daysPerMonth: 30,
      dayNames: ["One", "Two"],
      monthNames: ["Sun", "Shadow"],
      segmentsPerDay: 2,
      segment: 0,
      segmentNames: ["Light", "Dark"],
      events: [{ id: "fair", name: "Fair", cadence: "holiday", day: 3, month: 1 }]
    },
    "maps/index.json": {
      files: [
        { file: "shore.png", name: "Shore" },
        { file: "shore-2.png", name: "Shore" }
      ]
    },
    "maps/shore.png": png(1),
    "maps/shore-2.png": png(2),
    "scenes/night.png": png(3),
    "references/secret.md": "# Letter\n\nWait here.\n",
    "audio/index.json": { files: [{ file: "wave.mp3", name: "Wave", artist: "Foley", album: "Water" }] },
    "audio/wave.mp3": track,
    "playlists/storm.json": { name: "Storm", tracks: ["audio/wave.mp3"] },
    "npcs/bird.json": { name: "Bird", notes: "Familiar", statblock: { hp: 5, armor: 1, attacks: "Claws" } },
    "npcs/bluff.json": { name: "Captain", notes: "", statblock: { hp: 7 } },
    "hirelings/guide.json": { name: "Explorer", sheet: { trade: "Guide" }, portrait: "hirelings/guide.png" },
    "hirelings/guide.png": png(4),
    "assets/boat.json": { name: "Skiff", kind: "starship", sheet: { size: "Small" }, portrait: "assets/boat.png" },
    "assets/boat.png": png(5),
    "obligations/debt.json": { name: "Debt", owedTo: "Crew", amount: "100", details: "Food" },
    "items/index.json": { added: [{ listKey: "inventory", key: "glass", name: "Spyglass", spec: "Brass", cost: "8" }] },
    "encounters/bluff.json": {
      name: "At the cliffs",
      map: "maps/shore.png",
      zones: ["Base", "Top"],
      sides: [{ side: "enemies", initiative: 4 }, { side: "party" }],
      combatants: [
        { npc: "npcs/bird.json", side: "enemies", zone: "Top" },
        { hireling: "hirelings/guide.json", side: "party", zone: "Base", sortOrder: 1 }
      ]
    },
    "wiki/index.json": {
      files: [
        { file: "A & B/Fall.md", visible: true, title: "Fall", map: "maps/shore.png", sortOrder: 2 },
        { file: "Top.md", title: "Top" }
      ],
      folders: [{ path: "Empty/Deep", sortOrder: 4 }]
    },
    "wiki/A & B/Fall.md":
      "# 🏝️\n\n:npc[Bird]{path=npcs/bird.json} :asset[Map]{path=maps/shore.png} :item[Glass]{path=items/index.json#glass} :follower[Scout]{path=hirelings/guide.json} :page[Other]{path=wiki/Top.md}",
    "wiki/Top.md": '🌙 :page[One \\] two]{path="wiki/A &amp; B/Fall.md"}\n\n\x60:npc[Code]{id=1}\x60'
  };
}
export function archive(files) {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([key, value]) => [
        key,
        value instanceof Uint8Array ? value : strToU8(typeof value === "string" ? value : JSON.stringify(value))
      ])
    )
  );
}
export async function submit(
  ctx,
  endpoint,
  bytes,
  expected = 201,
  actor = ctx.gm,
  name = "example.devilcampaign.zip",
  fields = {}
) {
  const body = new FormData();
  body.set("campaign", new Blob([bytes], { type: "application/zip" }), name);
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  const r = await fetch(ctx.base + endpoint, { method: "POST", headers: { cookie: actor.cookie }, body });
  const result = await r.json();
  assert.equal(r.status, expected, endpoint + " " + JSON.stringify(result.error));
  return result;
}
export function stage(ctx, files, expected = 201, ...args) {
  return submit(
    ctx,
    ctx.prefix + "/campaign/stage",
    files instanceof Uint8Array ? files : archive(files),
    expected,
    ...args
  );
}
export async function download({ base, prefix, gm, save }, key) {
  const r = await fetch(base + prefix + "/campaign/export", { headers: gm.headers });
  assert.equal(r.status, 200);
  save(key + " header", r.headers.get("content-disposition"));
  const bytes = new Uint8Array(await r.arrayBuffer());
  const files = unzipSync(bytes);
  const paths = Object.keys(files).sort();
  save(key + " paths", paths);
  for (const path of paths) {
    const file = Buffer.from(files[path]);
    save(
      key + " " + path,
      path.endsWith(".json") || path.endsWith(".md")
        ? file.toString().replace(/"exportedAt": "[^"]+"/, '"exportedAt": "fixed"')
        : file
    );
  }
  return { files, bytes };
}
