import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { applyCampaign } from "./campaign-apply.js";
import { campaignPreview } from "./campaign-routes.js";
import { selectCampaign } from "./campaign-selection.js";
import { stageCampaignArchive, type StagedCampaign } from "./campaign-staging.js";
import { config } from "./config.js";
import { db } from "./db.js";
import { installToybox } from "./test-fixture.js";

installToybox();

let roomId = 0;
const ACCOUNT = 1;

beforeEach(() => {
  db.exec("DELETE FROM room_playlists; DELETE FROM media; DELETE FROM memberships; DELETE FROM rooms;");
  db.exec("DELETE FROM accounts;");
  db.prepare(
    "INSERT INTO accounts (id, username, password_hash, is_admin, account_role) VALUES (?, ?, '', 1, 'admin')"
  ).run(ACCOUNT, "Admin");
  roomId = Number(
    db
      .prepare("INSERT INTO rooms (name, system, theme, created_by) VALUES ('The Tomb', 'toybox', 'grim', ?)")
      .run(ACCOUNT).lastInsertRowid
  );
});

/** Puts a file in the room's library, in the shape the media route writes one. */
function hold(category: "map" | "scene" | "reference" | "audio", filename: string, size = 10) {
  db.prepare(
    `INSERT INTO media (room_id, uploaded_by, kind, category, filename, stored_name, mime_type, size)
     VALUES (?, ?, ?, ?, ?, ?, 'image/png', ?)`
  ).run(roomId, ACCOUNT, category === "map" ? "scene" : category, category, filename, `${filename}-stored`, size);
}

function stage(files: Record<string, string>): StagedCampaign {
  const archive = path.join(config.dataDir, `${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(
    archive,
    zipSync(Object.fromEntries(Object.entries(files).map(([entry, body]) => [entry, strToU8(body)])), { level: 6 })
  );
  return stageCampaignArchive(archive, { roomId, accountId: ACCOUNT, archiveName: "tomb.devilcampaign.zip" });
}

const preview = (files: Record<string, string>) => {
  const staged = stage(files);
  return campaignPreview(staged.campaign, staged.record.token, roomId);
};

describe("what a preview says would happen", () => {
  it("follows only the selected playlist and encounter references, including portraits", () => {
    const { campaign } = stage({
      "maps/home.png": "xx",
      "maps/other.png": "x",
      "audio/song.mp3": "abc",
      "audio/unused.mp3": "unused",
      "playlists/rest.json": JSON.stringify({ name: "Rest", tracks: ["audio/song.mp3"] }),
      "npcs/finn.json": JSON.stringify({ name: "Finn" }),
      "npcs/other.json": JSON.stringify({ name: "Other" }),
      "hirelings/kit.json": JSON.stringify({ name: "Kit", portrait: "hirelings/kit.png" }),
      "hirelings/kit.png": "kit",
      "encounters/home.json": JSON.stringify({
        name: "Home",
        map: "maps/home.png",
        combatants: [{ npc: "npcs/finn.json" }, { hireling: "hirelings/kit.json" }]
      })
    });
    const plan = selectCampaign(campaign, ["playlists/rest.json", "encounters/home.json"]);
    expect(plan.required.map((part) => part.id).sort()).toEqual([
      "audio/song.mp3",
      "hirelings/kit.json",
      "maps/home.png",
      "npcs/finn.json"
    ]);
    expect(campaignPreview(plan.campaign, "test", roomId).bytes.incoming).toBe(8);
    expect(plan.campaign.npcs).toHaveLength(1);
    expect(selectCampaign(campaign, ["maps/home.png"]).campaign.encounters).toEqual([]);
  });

  it("keeps Wiki targets without opting into unrelated settings or item retirements", () => {
    const { campaign } = stage({
      "manifest.json": JSON.stringify({
        app: "devils-toys-campaign",
        bundleVersion: 3,
        campaignId: "keep",
        name: "Keep",
        system: "toybox"
      }),
      "room.json": JSON.stringify({ name: "New", groupState: { notes: "Shared" } }),
      "wiki/entry.md":
        ':npc[Finn]{path="npcs/finn.json"} :item[Kit]{path="items/index.json#kit"} :asset[Bad]{path="room"}',
      "npcs/finn.json": JSON.stringify({ name: "Finn" }),
      "items/index.json": JSON.stringify({ added: [{ name: "Kit", key: "kit", listKey: "gear" }], retired: ["other"] })
    });
    const plan = selectCampaign(campaign, ["wiki"]);
    expect(plan.required.map((part) => part.id).sort()).toEqual(["add:0", "npcs/finn.json"]);
    expect(plan.campaign.items.retired).toEqual([]);
    expect(plan.takeRoomSettings).toBe(false);
    expect(selectCampaign(campaign, ["group"]).campaign.room).toEqual({ groupState: { notes: "Shared" } });
    expect(selectCampaign(campaign, ["room"]).campaign.room).toEqual({ name: "New" });
  });

  it("counts each kind against what the room already holds", () => {
    hold("map", "the-keep.png");
    hold("scene", "the-keep.png");

    const result = preview({
      "maps/the-keep.png": "x",
      "maps/under-halls.png": "y",
      "scenes/gate.png": "z",
      "references/letter.md": "# A letter"
    });

    expect(result.kinds).toEqual([
      // Same filename and same category as one the room holds.
      { kind: "maps", new: 1, conflict: 1 },
      // Same filename as a map the room holds, but a scene: a different thing.
      { kind: "scenes", new: 1, conflict: 0 },
      { kind: "references", new: 1, conflict: 0 }
    ]);
  });

  it("separates preserved PCs from new PCs and actionable conflicts", () => {
    const files = { "characters/vale.json": JSON.stringify({ name: "Vale" }) };
    const first = stage(files);
    applyCampaign(first.directory, first.campaign, roomId, ACCOUNT, { policy: "skip", takeRoomSettings: false });
    expect(preview(files).kinds).toEqual([{ kind: "characters", new: 0, conflict: 0, preserved: 1 }]);
    hold("map", "keep.png");
    expect(
      preview({ ...files, "characters/alix.json": JSON.stringify({ name: "Alix" }), "maps/keep.png": "x" }).kinds
    ).toEqual(
      expect.arrayContaining([
        { kind: "characters", new: 1, conflict: 0, preserved: 1 },
        { kind: "maps", new: 0, conflict: 1 }
      ])
    );
  });

  it("counts a playlist as a conflict by name, whatever its case", () => {
    db.prepare("INSERT INTO room_playlists (room_id, name) VALUES (?, 'Combat')").run(roomId);

    const result = preview({
      "audio/march.mp3": "x",
      "playlists/combat.json": JSON.stringify({ name: "combat", tracks: ["audio/march.mp3"] }),
      "playlists/rest.json": JSON.stringify({ name: "Rest", tracks: [] })
    });

    expect(result.kinds.find((kind) => kind.kind === "playlists")).toEqual({
      kind: "playlists",
      new: 1,
      conflict: 1
    });
  });

  /**
   * The arithmetic a GM needs before they commit, not after. `remaining` is what
   * the instance's whole allowance has left, which is the limit an import is
   * actually held to.
   */
  it("weighs the campaign against the allowance the instance has left", () => {
    hold("map", "already-here.png", 400);
    const result = preview({ "maps/a.png": "x".repeat(1000), "audio/b.mp3": "y".repeat(500) });

    expect(result.bytes.incoming).toBe(1500);
    expect(result.bytes.remaining).toBe(config.uploadLimitMb * 1024 * 1024 - 400);
  });

  it("carries the overview, the guesses, and the warnings through", () => {
    const result = preview({
      "campaign.md": "# Tomb of the Serpent Kings",
      "room.json": JSON.stringify({ theme: "ember" }),
      "maps/a.png": "x",
      "tables/rumours.json": JSON.stringify({
        formatVersion: 1,
        tables: [
          {
            name: "Rumours",
            dice: "d6",
            columns: ["Roll", "Rumour"],
            rows: [{ label: "1", min: 1, max: 6, cells: ["A lie"] }]
          }
        ]
      })
    });

    expect(result.overview).toBe("# Tomb of the Serpent Kings");
    expect(result.guessed[0]).toMatch(/carries no manifest\.json/);
    expect(result.warnings).toEqual([
      expect.stringMatching(/theme "ember", which this server does not have/),
      // Tables reach past the room a GM was configuring, so the preview says so.
      expect.stringMatching(/1 table set would be added to this server's table catalogue/)
    ]);
    expect(result.kinds.find((kind) => kind.kind === "tables")).toEqual({ kind: "tables", new: 1, conflict: 0 });
  });

  it("reports a bundle that names no system as one that needs none", () => {
    const result = preview({ "maps/a.png": "x" });
    expect(result.campaign.system).toBe("*");
    expect(result.systemMatch).toBe("agnostic");
  });

  it("reports a bundle written for this room's system as an exact match", () => {
    const manifest = JSON.stringify({
      app: "devils-toys-campaign",
      bundleVersion: 1,
      campaignId: "tomb",
      name: "Tomb",
      system: "toybox"
    });
    const result = preview({ "manifest.json": manifest, "maps/a.png": "x" });

    expect(result.systemMatch).toBe("exact");
    expect(result.campaign.name).toBe("Tomb");
  });

  it("includes incoming wiki pages and explicitly indexed empty folders in the preview", () => {
    const result = preview({
      "wiki/notes.md": "# Notes",
      "wiki/index.json": JSON.stringify({ folders: [{ path: "empty", sortOrder: 0 }] })
    });
    expect(result.wiki).toEqual({ pages: 1, folders: 1 });
    expect(result.kinds).toEqual([]);
  });
});
