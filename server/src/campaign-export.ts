import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { zipSync, strToU8, type Zippable } from "fflate";
import { config } from "./config.js";
import { all, one } from "./db.js";
import { CAMPAIGN_BUNDLE_APP, type MediaFolder } from "./campaign-bundles.js";
import { isRoomItemId, roomItemRows, retiredIds } from "./room-items.js";
import { DIRECTOR_GROUP_PREFIX, parseRollTables } from "@devils-toys/shared";
import { rewriteCampaignWikiDirectives, withCampaignWikiDirectiveTarget } from "./campaign-wiki-mentions.js";
import { assertSafeWikiFolderName } from "./wiki-paths.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { hasSystem, systemOrThrow } from "./systems.js";
import { editableEncounterNpcTextFields } from "./npc-statblocks.js";
import { CORE_CHASE_STATE } from "./core-chase.js";

/**
 * A room, written back out as a campaign.
 *
 * This is the format's documentation and its acceptance test at once: a room
 * exported and imported into an empty one produces the same room, which is the
 * only check that keeps the reader and the writer describing the same thing. An
 * author opens an export to learn the layout, the way a system's author opens
 * `npm run systems:export`.
 *
 * What leaves is what a campaign is — prepared material. Characters, chat, the
 * active encounter, and what is on screen stay behind, per the exclusion the
 * whole design rests on.
 */

const uploadsDir = () => path.join(config.dataDir, "uploads");

/** Already-compressed bytes go in stored; text is worth deflating. */
const STORE = { level: 0 } as const;
const DEFLATE = { level: 6 } as const;

/**
 * A filename from a display name, deduplicated.
 *
 * Two maps called "The Keep" export as `the-keep.png` and `the-keep-2.png`
 * rather than one overwriting the other — the same arrangement `table-bundles.ts`
 * uses, for the same reason.
 */
function slugger() {
  const taken = new Set<string>();
  return (name: string, extension = "") => {
    const base =
      name
        .toLocaleLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "untitled";
    let slug = base;
    for (let suffix = 2; taken.has(slug + extension); suffix += 1) slug = `${base}-${suffix}`;
    taken.add(slug + extension);
    return slug + extension;
  };
}

export type ExportSource = { text: string } | { upload: string; stored: boolean };
const json = (value: unknown): ExportSource => ({ text: `${JSON.stringify(value, null, 2)}\n` });

/** A set's stored tags, which are an array rather than an object. */
function parseTags(value: string | null | undefined): string[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

function parseJson(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

interface MediaRow {
  id: number;
  kind: string;
  filename: string;
  display_name: string | null;
  stored_name: string;
  mime_type: string;
  artist: string | null;
  title: string | null;
  album: string | null;
}

const FOLDER: Record<string, MediaFolder> = {
  map: "maps",
  scene: "scenes",
  reference: "references",
  audio: "audio"
};

/** A room's own portrait columns, in the shape both group tables carry them. */
interface PortraitColumns {
  portrait_filename: string | null;
  portrait_stored_name: string | null;
  portrait_mime_type: string | null;
}

export interface ExportedCampaign {
  archive: Uint8Array;
  /** What the file should be called, from the room's name. */
  filename: string;
  warnings: string[];
}

export function planRoomCampaign(roomId: number) {
  const room = one<{
    name: string;
    system: string;
    theme: string;
    calendar_enabled: number;
    calendar_json: string | null;
    music_enabled: number;
    map_notation_enabled: number;
    wiki_enabled: number;
    character_wizard_on_entry: number | null;
    dice_3d_enabled: number;
    dice_3d_theme: string;
  }>(
    `SELECT name, system, theme, calendar_enabled, calendar_json, music_enabled, map_notation_enabled, wiki_enabled, character_wizard_on_entry, dice_3d_enabled, dice_3d_theme
     FROM rooms WHERE id = ?`,
    roomId
  );
  if (!room) throw new Error("Room not found.");

  const files: Record<string, ExportSource> = Object.create(null);
  const warnings: string[] = [];
  const campaignId =
    room.name
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "campaign";

  const groupState = parseJson(
    one<{ group_json: string }>("SELECT group_json FROM room_state WHERE room_id = ?", roomId)?.group_json
  );
  delete groupState[CORE_CHASE_STATE];
  files["manifest.json"] = json({
    app: CAMPAIGN_BUNDLE_APP,
    bundleVersion: Object.keys(groupState).some((key) => key.startsWith(DIRECTOR_GROUP_PREFIX)) ? 4 : 3,
    campaignId,
    name: room.name,
    version: "",
    system: room.system,
    exportedAt: new Date().toISOString(),
    licenses: []
  });

  files["room.json"] = json({
    name: room.name,
    theme: room.theme,
    calendarEnabled: Boolean(room.calendar_enabled),
    musicEnabled: Boolean(room.music_enabled),
    mapNotationEnabled: Boolean(room.map_notation_enabled),
    wikiEnabled: Boolean(room.wiki_enabled),
    characterWizardOnEntry:
      room.character_wizard_on_entry == null ? undefined : Boolean(room.character_wizard_on_entry),
    dice3dEnabled: Boolean(room.dice_3d_enabled),
    dice3dTheme: room.dice_3d_theme,
    systemConfiguration: roomSystemConfiguration(roomId)?.resolved.configuration,
    ...(Object.keys(groupState).length ? { groupState } : {})
  });

  // Through the same forgiving reader as every other stored blob: a calendar
  // somebody hand-edited into nonsense should cost the calendar, not the export.
  if (room.calendar_json) files["calendar.json"] = json(parseJson(room.calendar_json));

  /* ---- the library ------------------------------------------------------- */

  const mediaPaths = new Map<number, string>();
  const indexes: Record<string, { file: string; name?: string; artist?: string; title?: string; album?: string }[]> =
    {};
  const slugFor = slugger();

  for (const row of all<MediaRow>(
    `SELECT id, COALESCE(category, kind) AS kind, filename, display_name, stored_name, mime_type, artist, title, album
     FROM media WHERE room_id = ? ORDER BY id`,
    roomId
  )) {
    const folder = FOLDER[row.kind];
    const stored = path.join(uploadsDir(), row.stored_name);
    // A row whose file has gone is left out rather than exported as a name with
    // nothing behind it, which the reader would refuse on the way back in.
    if (!folder || path.basename(row.stored_name) !== row.stored_name || !fs.existsSync(stored)) continue;

    const name = (row.display_name ?? "").trim() || row.filename.replace(/\.[^.]+$/, "");
    const file = slugFor(name, path.extname(row.filename).toLowerCase() || path.extname(row.stored_name));
    const relative = `${folder}/${file}`;
    // Stored rather than deflated: a PNG or an MP3 is already compressed, and
    // spending the whole export's CPU to save nothing is the wrong trade.
    files[relative] = { upload: row.stored_name, stored: row.mime_type !== "text/markdown" };
    mediaPaths.set(row.id, relative);

    (indexes[folder] ??= []).push({
      file,
      name,
      ...(row.artist ? { artist: row.artist } : {}),
      ...(row.title ? { title: row.title } : {}),
      ...(row.album ? { album: row.album } : {})
    });
  }
  for (const [folder, entries] of Object.entries(indexes)) files[`${folder}/index.json`] = json({ files: entries });

  /* ---- playlists --------------------------------------------------------- */

  const playlistSlug = slugger();
  for (const playlist of all<{ id: number; name: string; sort_order: number }>(
    "SELECT id, name, sort_order FROM room_playlists WHERE room_id = ? ORDER BY sort_order, id",
    roomId
  )) {
    const tracks = all<{ media_id: number }>(
      "SELECT media_id FROM room_playlist_tracks WHERE playlist_id = ? ORDER BY sort_order",
      playlist.id
    )
      .map((track) => mediaPaths.get(track.media_id))
      .filter((track): track is string => Boolean(track));
    files[`playlists/${playlistSlug(playlist.name, ".json")}`] = json({
      name: playlist.name,
      sortOrder: playlist.sort_order,
      tracks
    });
  }

  /* ---- the cast ---------------------------------------------------------- */

  const npcSources = new Map<number, { path: string; statblock: Record<string, unknown> }>();
  const npcSlug = slugger();
  for (const npc of all<{
    id: number;
    name: string;
    notes: string;
    statblock_json: string;
    spawned: number;
    catalog_key: string | null;
    source_catalog_key: string | null;
  }>(
    "SELECT id, name, notes, statblock_json, spawned, catalog_key, source_catalog_key FROM custom_npcs WHERE room_id = ? ORDER BY id",
    roomId
  )) {
    const relative = `npcs/${npcSlug(npc.name, ".json")}`;
    const statblock = parseJson(npc.statblock_json);
    files[relative] = json({
      name: npc.name,
      notes: npc.notes,
      statblock,
      spawned: npc.spawned ? true : undefined,
      catalogKey: npc.catalog_key ?? undefined,
      sourceCatalogKey: npc.source_catalog_key ?? undefined
    });
    npcSources.set(npc.id, { path: relative, statblock });
  }

  /* ---- the party --------------------------------------------------------- */

  const hirelingPaths = new Map<number, string>();
  const portrait = (folder: string, row: PortraitColumns, base: string) => {
    if (!row.portrait_stored_name || path.basename(row.portrait_stored_name) !== row.portrait_stored_name) return;
    const stored = path.join(uploadsDir(), row.portrait_stored_name);
    if (!fs.existsSync(stored)) return;
    const relative = `${folder}/${base}${path.extname(row.portrait_filename ?? row.portrait_stored_name) || ".png"}`;
    files[relative] = { upload: row.portrait_stored_name, stored: true };
    return relative;
  };

  const hirelingSlug = slugger();
  for (const row of all<{ id: number; name: string; sort_order: number; sheet_json: string } & PortraitColumns>(
    `SELECT id, name, sort_order, sheet_json, portrait_filename, portrait_stored_name, portrait_mime_type
     FROM group_hirelings WHERE room_id = ? ORDER BY sort_order, id`,
    roomId
  )) {
    const base = hirelingSlug(row.name || "hireling");
    const relative = `hirelings/${base}.json`;
    const picture = portrait("hirelings", row, base);
    files[relative] = json({
      name: row.name,
      sortOrder: row.sort_order,
      sheet: parseJson(row.sheet_json),
      ...(picture ? { portrait: picture } : {})
    });
    hirelingPaths.set(row.id, relative);
  }

  const assetSlug = slugger();
  for (const row of all<
    { id: number; kind: string; name: string; sort_order: number; sheet_json: string } & PortraitColumns
  >(
    `SELECT id, kind, name, sort_order, sheet_json, portrait_filename, portrait_stored_name, portrait_mime_type
     FROM group_assets WHERE room_id = ? ORDER BY sort_order, id`,
    roomId
  )) {
    const base = assetSlug(row.name || row.kind);
    const picture = portrait("assets", row, base);
    files[`assets/${base}.json`] = json({
      kind: row.kind,
      name: row.name,
      sortOrder: row.sort_order,
      sheet: parseJson(row.sheet_json),
      ...(picture ? { portrait: picture } : {})
    });
  }

  const obligationSlug = slugger();
  for (const row of all<{
    name: string;
    owed_to: string;
    amount: string;
    details: string;
    sort_order: number;
  }>(
    "SELECT name, owed_to, amount, details, sort_order FROM group_obligations WHERE room_id = ? ORDER BY sort_order, id",
    roomId
  ))
    files[`obligations/${obligationSlug(row.name || "obligation", ".json")}`] = json({
      name: row.name,
      owedTo: row.owed_to,
      amount: row.amount,
      details: row.details,
      sortOrder: row.sort_order
    });

  /* ---- encounters -------------------------------------------------------- */

  const encounterSlug = slugger();
  const editableNpcFields = hasSystem(room.system)
    ? editableEncounterNpcTextFields(systemOrThrow(room.system).npcStatblock)
    : [];
  const outgunnedNpcFields =
    room.system === "outgunned" && hasSystem(room.system) ? systemOrThrow(room.system).npcStatblock.fields : [];
  for (const encounter of all<{
    id: number;
    name: string;
    notes: string;
    media_id: number | null;
    individual_initiative: number;
  }>("SELECT id, name, notes, media_id, individual_initiative FROM encounters WHERE room_id = ? ORDER BY id", roomId)) {
    const zones = all<{ id: number; name: string }>(
      "SELECT id, name FROM encounter_zones WHERE encounter_id = ? ORDER BY sort_order, id",
      encounter.id
    );
    const zoneNames = new Map(zones.map((zone) => [zone.id, zone.name]));

    const combatants = all<{
      kind: string;
      npc_id: number | null;
      hireling_id: number | null;
      name: string;
      side: string;
      sort_order: number;
      zone_id: number | null;
      statblock_json: string;
    }>(
      `SELECT kind, npc_id, hireling_id, name, side, sort_order, zone_id, statblock_json
       FROM encounter_combatants WHERE encounter_id = ? ORDER BY sort_order, id`,
      encounter.id
    )
      // A character is a person, and people do not travel. The rest of the fight
      // exports intact rather than the encounter being dropped over one of them.
      .filter((combatant) => combatant.kind !== "character")
      .map((combatant) => {
        const npc = combatant.npc_id ? npcSources.get(combatant.npc_id) : undefined;
        const source = combatant.npc_id ? npc?.path : hirelingPaths.get(combatant.hireling_id!);
        if (!source) return undefined;
        const snapshot = npc ? parseJson(combatant.statblock_json) : {};
        const statblockText = Object.fromEntries(
          (outgunnedNpcFields.length ? [] : editableNpcFields).flatMap((key) => {
            const value = snapshot[key];
            return typeof value === "string" && value !== npc?.statblock[key] ? [[key, value]] : [];
          })
        );
        const statblockOverrides: Record<string, string | number | null> = {};
        if (npc) {
          for (const { key } of outgunnedNpcFields) {
            const value = snapshot[key];
            if (value === npc.statblock[key]) continue;
            if (value === undefined) statblockOverrides[key] = null;
            else if (typeof value === "string" || typeof value === "number") statblockOverrides[key] = value;
          }
        }
        return {
          ...(combatant.npc_id ? { npc: source } : { hireling: source }),
          ...(Object.keys(statblockText).length ? { statblockText } : {}),
          ...(Object.keys(statblockOverrides).length ? { statblockOverrides } : {}),
          name: combatant.name,
          side: combatant.side,
          ...(combatant.zone_id && zoneNames.has(combatant.zone_id) ? { zone: zoneNames.get(combatant.zone_id) } : {}),
          sortOrder: combatant.sort_order
        };
      })
      .filter((combatant): combatant is NonNullable<typeof combatant> => Boolean(combatant));

    files[`encounters/${encounterSlug(encounter.name, ".json")}`] = json({
      name: encounter.name,
      notes: encounter.notes,
      individualInitiative: Boolean(encounter.individual_initiative),
      ...(encounter.media_id && mediaPaths.has(encounter.media_id) ? { map: mediaPaths.get(encounter.media_id) } : {}),
      zones: zones.map((zone) => zone.name),
      sides: all<{ side: string; initiative: number | null }>(
        "SELECT side, initiative FROM encounter_sides WHERE encounter_id = ? ORDER BY rowid",
        encounter.id
      ).map((side) => ({ side: side.side, initiative: side.initiative })),
      combatants
    });
  }

  /* ---- gear -------------------------------------------------------------- */

  const roomItemPaths = new Map<string, string>();
  const itemKey = (itemId: string) => `item-${crypto.createHash("sha256").update(itemId).digest("hex").slice(0, 20)}`;
  const added = roomItemRows(roomId)
    // A room row's identity, not the order it happened to be read in, becomes
    // the bundle key. Mentions keep their target when another row is added or
    // reordered before the next export.
    .map((row) => ({
      key: itemKey(row.item_id),
      id: row.item_id,
      listKey: row.list_key,
      item: parseJson(row.item_json) as Partial<import("@devils-toys/shared").CharacterItem>
    }))
    .filter((entry) => typeof entry.item.name === "string")
    .map(({ key, id, listKey, item }) => {
      roomItemPaths.set(id, `items/index.json#${key}`);
      return {
        key,
        listKey,
        name: item.name,
        spec: item.spec ?? "",
        detail: item.detail ?? "",
        cost: item.cost ?? "",
        requires: item.requires,
        category: item.category ?? ""
      };
    });
  // Only the system's own ids: a room item id names this room, and retiring one
  // elsewhere would be meaningless.
  const retired = retiredIds(roomId).filter((id) => !isRoomItemId(id));
  if (added.length || retired.length) files["items/index.json"] = json({ added, retired });

  /* ---- tables ------------------------------------------------------------ */

  /**
   * Only the sets this room imported, which the ledger is the record of.
   * `table_sets` is server-wide, and exporting a server's whole catalogue because
   * one room was exported would be a surprise nobody asked for.
   */
  const setIds = all<{ row_id: number }>(
    `SELECT DISTINCT e.row_id FROM room_import_entries e
       JOIN room_imports i ON i.id = e.import_id
     WHERE i.room_id = ? AND e.kind = 'tables'`,
    roomId
  ).map((row) => row.row_id);
  if (setIds.length) {
    const tableSlug = slugger();
    for (const id of setIds) {
      const set = one<{ name: string; markdown: string; tags_json: string }>(
        "SELECT name, markdown, tags_json FROM table_sets WHERE id = ?",
        id
      );
      if (!set) continue;
      const tables = parseRollTables(set.markdown).map((table) => ({
        id: table.id,
        name: table.name,
        section: table.section,
        category: table.category,
        dice: table.dice,
        columns: [...table.columns],
        tags: [...table.tags],
        rows: table.rows.map((row) => ({
          label: row.label,
          min: row.min,
          max: row.max,
          cells: [...row.cells],
          ...(row.nextTableId ? { nextTableId: row.nextTableId } : {})
        }))
      }));
      // A set whose Markdown holds no rollable table would be refused on the way
      // back in, so it is left out rather than exported as something unreadable.
      if (!tables.length) continue;
      files[`tables/${tableSlug(set.name, ".json")}`] = json({
        formatVersion: 1,
        setName: set.name,
        tags: parseTags(set.tags_json),
        tables
      });
    }
  }

  /* ---- wiki ------------------------------------------------------------- */

  const wikiPages = all<{
    id: number;
    folder_id: number | null;
    slug: string;
    title: string;
    markdown: string;
    visible: number;
    map_media_id: number | null;
    sort_order: number;
  }>(
    `SELECT id, folder_id, slug, title, markdown, visible, map_media_id, sort_order
       FROM wiki_pages WHERE room_id = ? ORDER BY id`,
    roomId
  );
  if (wikiPages.length || one<{ id: number }>("SELECT id FROM wiki_folders WHERE room_id = ? LIMIT 1", roomId)) {
    const folderRows = all<{ id: number; parent_id: number | null; name: string; sort_order: number }>(
      "SELECT id, parent_id, name, sort_order FROM wiki_folders WHERE room_id = ? ORDER BY id",
      roomId
    );
    const folderPath = (id: number | null): string => {
      if (!id) return "";
      const folder = folderRows.find((row) => row.id === id);
      if (!folder) return "";
      assertSafeWikiFolderName(folder.name);
      return `${folderPath(folder.parent_id)}${folder.name}/`;
    };
    const wikiSlug = slugger();
    const wikiPaths = new Map<number, string>();
    for (const page of wikiPages)
      wikiPaths.set(page.id, `wiki/${folderPath(page.folder_id)}${wikiSlug(page.slug || page.title, ".md")}`);
    const hirelingById = hirelingPaths;
    const portable = (markdown: string, source: string) =>
      rewriteCampaignWikiDirectives(markdown, "id", (directive) => {
        const { kind, label, target } = directive;
        if (kind === "pc") {
          warnings.push(`${source}: PC mention "${label}" was exported as plain text.`);
          return label;
        }
        const pathFor =
          kind === "npc"
            ? npcSources.get(Number(target))?.path
            : kind === "follower"
              ? hirelingById.get(Number(target))
              : kind === "asset"
                ? mediaPaths.get(Number(target))
                : kind === "page"
                  ? (() => {
                      const page = wikiPages.find((candidate) => candidate.slug === target);
                      return page ? wikiPaths.get(page.id) : undefined;
                    })()
                  : undefined;
        if (pathFor) return withCampaignWikiDirectiveTarget(directive, "path", pathFor);
        if (kind === "item" && roomItemPaths.has(target))
          return withCampaignWikiDirectiveTarget(directive, "path", roomItemPaths.get(target)!);
        if (kind === "item" && !String(target).startsWith("room:")) return directive.source;
        warnings.push(`${source}: ${kind} mention "${label}" could not be exported and is plain text.`);
        return label;
      });
    const portablePage = (markdown: string, source: string) =>
      rewriteCampaignWikiDirectives(portable(markdown, source), "slug", (directive) => {
        const page = wikiPages.find((candidate) => candidate.slug === directive.target);
        const pathFor = page ? wikiPaths.get(page.id) : undefined;
        if (pathFor) return withCampaignWikiDirectiveTarget(directive, "path", pathFor);
        warnings.push(`${source}: page mention "${directive.label}" could not be exported and is plain text.`);
        return directive.label;
      });
    const index = {
      files: [] as unknown[],
      folders: folderRows.map((folder) => ({
        path: folderPath(folder.id).replace(/\/$/, ""),
        sortOrder: folder.sort_order
      }))
    };
    for (const page of wikiPages) {
      const relative = wikiPaths.get(page.id)!;
      files[relative] = { text: portablePage(page.markdown, relative) };
      index.files.push({
        file: relative.slice("wiki/".length),
        title: page.title,
        sortOrder: page.sort_order,
        visible: Boolean(page.visible),
        ...(page.map_media_id && mediaPaths.has(page.map_media_id) ? { map: mediaPaths.get(page.map_media_id) } : {})
      });
    }
    files["wiki/index.json"] = json(index);
  }

  return {
    files,
    filename: `${campaignId}.devilcampaign.zip`,
    warnings
  };
}

/** Retain the reference encoder for the default Node service and compatibility tests. */
export function exportRoomCampaign(roomId: number): ExportedCampaign {
  const { files, ...info } = planRoomCampaign(roomId);
  const archive: Zippable = Object.create(null);
  for (const [name, src] of Object.entries(files)) {
    archive[name] =
      "text" in src
        ? [strToU8(src.text), DEFLATE]
        : [new Uint8Array(fs.readFileSync(path.join(uploadsDir(), src.upload))), src.stored ? STORE : DEFLATE];
  }
  // Sample once for the whole ZIP. Otherwise fflate can cross a DOS
  // clock tick between writing the local and central copies of a header.
  return { ...info, archive: zipSync(archive, { mtime: new Date() }) };
}
