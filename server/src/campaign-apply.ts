import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  initializeDccInventory,
  groupAssetDefinitions,
  groupPageForConfiguration,
  type CharacterSheetDefinition
} from "@devils-toys/shared";
import { characterRules, newRoomCharacterRules } from "./character-context.js";
import { initialChoiceConflict } from "./class-reservations.js";
import { characterSheetDefaults, refuseImportedSheet } from "./sheet-choices.js";
import { readCalendar } from "./calendar.js";
import { config } from "./config.js";
import { db, all, one } from "./db.js";
import { isMp3File } from "./audio.js";
import { imageSignatureMatches, isUtf8Markdown, removeCachedThumbnails } from "./media.js";
import { catalogKey as npcKey, roomNpcCatalog, npcStatblockIssues, spawnedNpcId } from "./npcs.js";
import { editableEncounterNpcTextFields } from "./npc-statblocks.js";
import { groupStateSchema, nextSortOrder } from "./group-rows.js";
import { readRoomItem, roomItemId, writeRoomItem, retireForRoom } from "./room-items.js";
import { readItemCatalog } from "./item-catalog.js";
import { roomSystemConfiguration, systemForRoom } from "./system-composition.js";
import { CampaignLedger, digestOf, digestOfFile } from "./campaign-ledger.js";
import { bundleSetMarkdown } from "./table-bundles.js";
import { parseCustomSet } from "./table-json.js";
import { knownTags, tagVocabulary } from "./table-tags.js";
import { storedUploadBytes } from "./upload-usage.js";
import type { Campaign, CampaignMedia } from "./campaign-bundles.js";
import { wikiMentions } from "@devils-toys/shared";
import { replaceWikiMentions, type ResolvedWikiMention } from "./wiki-mentions.js";
import { rewriteCampaignWikiDirectives, withCampaignWikiDirectiveTarget } from "./campaign-wiki-mentions.js";
import {
  planCampaignConfiguration,
  applyCampaignConfiguration,
  validateCampaignAssetProfiles
} from "./campaign-configuration.js";

/**
 * Landing a staged campaign in a room.
 *
 * Everything slow already happened. The archive was expanded at staging, so this
 * is renames and inserts: a gigabyte of maps costs the same number of syscalls as
 * a megabyte of them, because the bytes are already on the same filesystem and
 * only their directory entry changes. That is what makes the commit instant and
 * its rollback cheap, and it is why nothing here needs to report progress.
 *
 * The order is the one `media.ts` already trusts, for the same reason: files
 * first, then the rows that point at them, in one transaction. A stray file is
 * recoverable and a row pointing at a missing one is not, so a failure walks the
 * renames back and leaves the stage exactly as it found it — able to be tried
 * again rather than gone.
 */

/** What to do about something the room already holds. One choice for the import. */
export type ConflictPolicy = "skip" | "replace" | "add";

export interface ApplyOptions {
  policy: ConflictPolicy;
  /** Whether `room.json`'s name, theme, and switches are taken. Off unless asked for. */
  takeRoomSettings: boolean;
  /** Only the selected paths are authoritative for the import ledger. */
  partial?: boolean;
}

export interface ApplyTally {
  added: number;
  replaced: number;
  skipped: number;
  /** Already here from a previous import of this campaign, and unchanged since. */
  unchanged: number;
}

export interface ApplyResult {
  media: ApplyTally;
  playlists: ApplyTally;
  characters: ApplyTally;
  npcs: ApplyTally;
  encounters: ApplyTally;
  tables: ApplyTally;
  items: ApplyTally;
  group: ApplyTally;
  wiki: ApplyTally;
  wikiFoldersAdded: number;
  /** Which room settings were taken, for the confirmation to name them. */
  room: string[];
  bytes: number;
  /** Said out loud rather than swallowed: what was in the bundle and could not land. */
  skipped: string[];
}

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".md": "text/markdown",
  ".mp3": "audio/mpeg"
};

const uploadsDir = () => path.join(config.dataDir, "uploads");

/** Compute the ledger decision once, before applying the GM's conflict policy.
 * During preview we only need file digests for paths already in the ledger. */
function planMedia(campaign: Campaign, roomId: number, directory: string, ledger: CampaignLedger, preview: boolean) {
  const existing = all<ExistingMedia>(
    "SELECT id, COALESCE(category, kind) AS kind, filename, stored_name, display_name FROM media WHERE room_id = ?",
    roomId
  );
  const held = new Map(existing.map((row) => [`${row.kind}/${row.filename}`, row]));

  /**
   * Decide everything before touching anything, so a refusal costs nothing.
   *
   * The ledger is asked first, because it knows something a name comparison
   * cannot: whether this exact file came from this campaign last time, and
   * whether the room has touched it since. Only when it has nothing to say does
   * the conflict policy get a vote.
   */
  const byId = new Map(existing.map((row) => [row.id, row]));

  return campaign.media.map((entry) => {
    const source =
      !preview || ledger.has("media", entry.path)
        ? digestOf(digestOfFile(path.join(directory, entry.path)), entry.displayName)
        : "";
    const verdict = ledger.verdict("media", entry.path, source, (rowId) => {
      const row = byId.get(rowId);
      return row && mediaState(row);
    });
    const match = verdict.state === "fresh" ? held.get(`${entry.category}/${entry.filename}`) : byId.get(verdict.rowId);
    const action =
      verdict.state === "unchanged"
        ? "unchanged"
        : verdict.state === "updatable"
          ? "replace"
          : match
            ? "conflict"
            : "add";
    return { entry, match, action, source } as const;
  });
}

const rowState = (table: string, id: number, legacyImageDigest?: string) => {
  const row = one<{
    name: string;
    sheet_json?: string;
    owed_to?: string;
    amount?: string;
    details?: string;
    portrait_stored_name?: string | null;
  }>(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) return;
  const state = digestOf(row.name, row.sheet_json ?? "", row.owed_to ?? "", row.amount ?? "", row.details ?? "");
  const portrait = row.portrait_stored_name;
  if (!portrait) return state;
  if (legacyImageDigest === undefined) return digestOf(state, portrait);
  // Older imports did not record the portrait state. Adopt their baseline
  // when the incoming image matches the copy the room already holds.
  if (path.basename(portrait) !== portrait) return;
  const file = path.join(uploadsDir(), portrait);
  return fs.existsSync(file) && digestOfFile(file) === legacyImageDigest ? state : undefined;
};
function groupImport(
  ledger: CampaignLedger,
  wearer: Campaign["assets"][number] | Campaign["hirelings"][number],
  digest?: string
) {
  const { path: entryPath, name, sheet, portrait } = wearer;
  const kind = "kind" in wearer ? "assets" : "hirelings";
  const table = "kind" in wearer ? "group_assets" : "group_hirelings";
  const legacySource =
    "kind" in wearer
      ? digestOf(wearer.kind, name, JSON.stringify(sheet), portrait ?? "")
      : digestOf(name, JSON.stringify(sheet), portrait ?? "");

  const source = digest ? digestOf(legacySource, digest) : legacySource;
  const verdict = ledger.verdict(
    kind,
    entryPath,
    source,
    (id) => rowState(table, id),
    digest ? { source: legacySource, held: (id) => rowState(table, id, digest) } : undefined
  );
  return { source, verdict };
}

function planPortraits(
  campaign: Campaign,
  roomId: number,
  directory: string,
  ledger: CampaignLedger,
  configuration: ReturnType<typeof planCampaignConfiguration>,
  preview: boolean
) {
  const results = new Map<string, ReturnType<typeof groupImport> & { store: boolean }>();
  if (!campaign.assets.length && !campaign.hirelings.length) return results;
  const page = configuration
    ? groupPageForConfiguration(roomSystemConfiguration(roomId)!.definition, configuration.resolved)
    : systemForRoom(roomId).groupPage;
  const kinds = new Set(groupAssetDefinitions(page).map((asset) => asset.kind));
  const wearers = [
    ...(page?.hirelings ? campaign.hirelings : []),
    ...campaign.assets.filter((asset) => kinds.has(asset.kind))
  ];
  for (const wearer of wearers) {
    const digest =
      wearer.portrait && (!preview || ledger.has("kind" in wearer ? "assets" : "hirelings", wearer.path))
        ? digestOfFile(path.join(directory, wearer.portrait))
        : undefined;
    const result = groupImport(ledger, wearer, digest);
    const store = result.verdict.state === "fresh" || result.verdict.state === "updatable";
    results.set(wearer.path, { ...result, store });
  }
  return results;
}

function storageByPolicy(
  campaign: Campaign,
  media: ReturnType<typeof planMedia>,
  portraits: ReturnType<typeof planPortraits>
) {
  let incoming = 0;
  let conflicts = 0;
  for (const { entry, action } of media) {
    if (action === "conflict") conflicts += entry.bytes;
    else if (action !== "unchanged") incoming += entry.bytes;
  }
  for (const wearer of [...campaign.hirelings, ...campaign.assets])
    if (portraits.get(wearer.path)?.store) incoming += wearer.portraitBytes ?? 0;
  return { skip: incoming, replace: incoming + conflicts, add: incoming + conflicts };
}

export function incomingBytes(
  campaign: Campaign,
  roomId: number,
  directory: string,
  configuration: ReturnType<typeof planCampaignConfiguration>
) {
  const ledger = new CampaignLedger(roomId, campaign.manifest.campaignId);
  return storageByPolicy(
    campaign,
    planMedia(campaign, roomId, directory, ledger, true),
    planPortraits(campaign, roomId, directory, ledger, configuration, true)
  );
}
const tally = (): ApplyTally => ({ added: 0, replaced: 0, skipped: 0, unchanged: 0 });

interface ExistingMedia {
  id: number;
  kind: string;
  filename: string;
  stored_name: string;
  display_name: string | null;
}

/**
 * A media row as this importer left it.
 *
 * `stored_name` is the whole trick: replacing a file through the media routes
 * mints a new one, so comparing it says whether the room has swapped the picture
 * without reading a single byte back off disk.
 */
const mediaState = (row: Pick<ExistingMedia, "stored_name" | "display_name">) =>
  digestOf(row.stored_name, row.display_name ?? "");

/**
 * Whether a staged file is what its extension says it is.
 *
 * The same three checks a hand upload passes, asked of the file on disk. An
 * archive can carry anything under any name, and this application stores images,
 * Markdown, and MP3s — so a `.png` that is not one is refused here rather than
 * served to a room later.
 */
function refuseUnusableFile(directory: string, entry: CampaignMedia) {
  const file = path.join(directory, entry.path);
  const mimeType = MIME[path.extname(entry.filename).toLowerCase()];
  if (!mimeType) throw new Error(`The campaign's "${entry.path}" is not a kind of file this application stores.`);

  const usable =
    mimeType === "text/markdown"
      ? isUtf8Markdown(file)
      : mimeType === "audio/mpeg"
        ? isMp3File(file)
        : imageSignatureMatches(file, mimeType);
  if (!usable)
    throw new Error(`The campaign's "${entry.path}" does not contain the ${mimeType} its name says it does.`);
  return mimeType;
}

/**
 * Moves a staged file into the uploads directory under a name of this server's
 * choosing.
 *
 * A rename rather than a copy: both live under the data directory, so this is a
 * directory operation whatever the file weighs. `EXDEV` is the one case it cannot
 * be — a data directory spanning a mount point — and there it falls back to the
 * copy it was avoiding.
 */
function moveIntoUploads(from: string, extension: string) {
  const storedName = `${crypto.randomUUID()}${extension}`;
  const to = path.join(uploadsDir(), storedName);
  try {
    fs.renameSync(from, to);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "EXDEV") throw cause;
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true });
  }
  return { storedName, from, to };
}

/**
 * Writes a staged campaign into a room.
 *
 * Media first, then the playlists over it, because a playlist names tracks by
 * their path in the bundle and those paths have to have become row ids by the
 * time it is read. A file the policy skipped still resolves — to the row the room
 * already held — so a playlist keeps its third track rather than losing it to a
 * conflict decision made about something else.
 */
export function applyCampaign(
  directory: string,
  campaign: Campaign,
  roomId: number,
  accountId: number,
  options: ApplyOptions
): ApplyResult {
  const configuration = planCampaignConfiguration(campaign, roomId);
  /**
   * What the last import of this campaign into this room left behind. A campaign
   * this room has never taken has an empty one, and every path in it is fresh —
   * which is precisely the behaviour that existed before the ledger did.
   */
  const ledger = new CampaignLedger(roomId, campaign.manifest.campaignId);

  const mediaPlan = planMedia(campaign, roomId, directory, ledger, false);
  const portraitPlan = planPortraits(campaign, roomId, directory, ledger, configuration, false);
  const incoming = storageByPolicy(campaign, mediaPlan, portraitPlan)[options.policy];
  const planned = mediaPlan.map((item) => ({
    ...item,
    action: item.action === "conflict" ? options.policy : item.action,
    mimeType: refuseUnusableFile(directory, item.entry)
  }));
  if (incoming > 0 && storedUploadBytes() + incoming > config.uploadLimitMb * 1024 * 1024)
    throw new Error("This campaign would take the server past its upload-storage allowance.");

  const moved: { from: string; to: string }[] = [];
  /** Files a replacement orphans. Removed after the commit, since a rollback needs them. */
  const superseded: string[] = [];
  const supersededMediaIds: number[] = [];
  const mediaIds = new Map<string, number>();
  const media = tally();
  const playlists = tally();
  const characters = tally();
  const npcs = tally();
  const encounters = tally();
  const tables = tally();
  const items = tally();
  const wiki = tally();
  let wikiFoldersAdded = 0;
  /** Bundle path to the row it became, which is what an encounter resolves through. */
  const npcIds = new Map<string, number>();
  const hirelingIds = new Map<string, number>();
  const wikiIds = new Map<string, { id: number; slug: string }>();
  const group = tally();
  const room: string[] = [];
  const skipped: string[] = [];
  /** Portraits, moved beside the media so a failure walks all of them back together. */
  const portraits = new Map<string, { storedName: string; mimeType: string; bytes: number }>();
  const system = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId)?.system ?? "";

  try {
    for (const item of planned) {
      if (item.action === "skip" || item.action === "unchanged") {
        mediaIds.set(item.entry.path, item.match!.id);
        if (item.action === "unchanged") {
          media.unchanged += 1;
          ledger.record("media", item.entry.path, item.match!.id, item.source, mediaState(item.match!));
        } else media.skipped += 1;
        continue;
      }
      const move = moveIntoUploads(
        path.join(directory, item.entry.path),
        path.extname(item.entry.filename).toLowerCase()
      );
      moved.push(move);
      (item as { storedName?: string }).storedName = move.storedName;
    }

    for (const wearer of [...campaign.hirelings, ...campaign.assets]) {
      if (!wearer.portrait || !portraitPlan.get(wearer.path)?.store) continue;
      const from = path.join(directory, wearer.portrait);
      const mimeType = MIME[path.extname(wearer.portrait).toLowerCase()] ?? "";
      if (!mimeType.startsWith("image/") || !imageSignatureMatches(from, mimeType))
        throw new Error(`The campaign's "${wearer.portrait}" is not an image this application stores.`);
      const bytes = fs.statSync(from).size;
      const move = moveIntoUploads(from, path.extname(wearer.portrait).toLowerCase());
      moved.push(move);
      portraits.set(wearer.path, { storedName: move.storedName, mimeType, bytes });
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      if (applyCampaignConfiguration(campaign, roomId)) room.push("required book configuration applied");
      for (const item of planned) {
        if (item.action === "skip" || item.action === "unchanged") continue;
        const { entry } = item;
        const storedName = (item as { storedName?: string }).storedName!;
        // `kind` predates `category`, and a map is stored as a scene under it —
        // the same shape `media.ts` writes, so one reader serves both.
        const kind = entry.category === "map" ? "scene" : entry.category;

        if (item.action === "replace") {
          superseded.push(item.match!.stored_name);
          supersededMediaIds.push(item.match!.id);
          db.prepare(
            `UPDATE media SET stored_name = ?, mime_type = ?, size = ?, display_name = ?, metadata_loaded = 0
             WHERE id = ?`
          ).run(storedName, item.mimeType, entry.bytes, entry.displayName, item.match!.id);
          mediaIds.set(entry.path, item.match!.id);
          ledger.record(
            "media",
            entry.path,
            item.match!.id,
            item.source,
            mediaState({ stored_name: storedName, display_name: entry.displayName })
          );
          media.replaced += 1;
          continue;
        }

        const result = db
          .prepare(
            `INSERT INTO media
               (room_id, uploaded_by, kind, category, filename, display_name, stored_name,
                artist, title, album, metadata_loaded, mime_type, size)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
          )
          .run(
            roomId,
            accountId,
            kind,
            entry.category,
            entry.filename,
            entry.displayName,
            storedName,
            entry.tags?.artist ?? null,
            entry.tags?.title ?? null,
            entry.tags?.album ?? null,
            item.mimeType,
            entry.bytes
          );
        mediaIds.set(entry.path, Number(result.lastInsertRowid));
        ledger.record(
          "media",
          entry.path,
          Number(result.lastInsertRowid),
          item.source,
          mediaState({ stored_name: storedName, display_name: entry.displayName })
        );
        media.added += 1;
      }

      applyCharacters(campaign, roomId, accountId, system, characters, skipped, ledger);
      applyPlaylists(campaign, roomId, mediaIds, options.policy, playlists, ledger);
      applyNpcs(campaign, roomId, accountId, options.policy, npcs, skipped, npcIds, ledger);
      const itemIds = new Map<string, string>();
      applyItems(campaign, roomId, accountId, system, options.policy, items, skipped, itemIds);
      applyGroup(campaign, roomId, system, group, skipped, portraits, superseded, hirelingIds, ledger, portraitPlan);
      wikiFoldersAdded = applyWiki(
        campaign,
        roomId,
        accountId,
        mediaIds,
        npcIds,
        hirelingIds,
        wikiIds,
        itemIds,
        wiki,
        skipped,
        ledger
      );
      applyEncounters(campaign, roomId, accountId, system, mediaIds, npcIds, hirelingIds, encounters, skipped);
      applyTables(campaign, accountId, options.policy, tables, skipped);
      if (options.takeRoomSettings) room.push(...applyRoomSettings(campaign, roomId));
      ledger.commit({
        name: campaign.manifest.name,
        version: campaign.manifest.version,
        manifest: campaign.manifest,
        partial: options.partial,
        accountId
      });
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    }
  } catch (cause) {
    // Put every file back where the stage had it, so the import can be tried
    // again rather than having to be uploaded again.
    for (const move of moved) {
      try {
        fs.renameSync(move.to, move.from);
      } catch {
        // A file that cannot be returned is a stray in uploads/, which is
        // recoverable; the error being thrown is what the caller has to act on.
      }
    }
    throw cause;
  }

  // Clean up any moved portrait that wasn't consumed by the transaction.
  for (const unused of portraits.values()) superseded.push(unused.storedName);

  for (const stored of superseded) {
    if (path.basename(stored) !== stored) continue;
    try {
      const stillUsed = one(
        `SELECT 1 FROM media WHERE stored_name = ?
         UNION ALL SELECT 1 FROM characters WHERE portrait_stored_name = ?
         UNION ALL SELECT 1 FROM group_hirelings WHERE portrait_stored_name = ?
         UNION ALL SELECT 1 FROM group_assets WHERE portrait_stored_name = ? LIMIT 1`,
        stored,
        stored,
        stored,
        stored
      );
      if (stillUsed) continue;
      fs.rmSync(path.join(uploadsDir(), stored), { force: true });
    } catch {
      // The row already points at the new file; an undeletable old one is litter.
    }
  }
  for (const mediaId of supersededMediaIds) removeCachedThumbnails(mediaId);

  return {
    media,
    playlists,
    characters,
    npcs,
    encounters,
    tables,
    items,
    group,
    wiki,
    wikiFoldersAdded,
    room,
    bytes: incoming,
    skipped
  };
}

export function importedCharacterPaths(roomId: number, campaignId: string) {
  const entries = all<{ path: string; source_digest: string }>(
    `SELECT entry.path, entry.source_digest FROM room_import_entries entry
     JOIN room_imports campaign ON campaign.id = entry.import_id
     JOIN characters pc ON pc.id = entry.row_id AND pc.origin_room_id = campaign.room_id
     WHERE campaign.room_id = ? AND campaign.campaign_id = ? AND entry.kind = 'characters'`,
    roomId,
    campaignId
  );
  return new Map(entries.map((entry) => [entry.path, entry.source_digest]));
}

function prepareCharacter(
  pc: Campaign["characters"][number],
  system: string,
  roomId: number,
  context: ReturnType<typeof newRoomCharacterRules>
) {
  try {
    const rules = characterRules({ id: 0, system, sheet_json: "{}" }, roomId, pc.sheet, context);
    const sheet = { ...characterSheetDefaults(rules.sheetDefinition), ...pc.sheet };
    const gearError = initializeDccInventory(sheet, systemForRoom(roomId).dccAdvancement);
    if (gearError) throw new Error(gearError);
    const issue = rules.missingModules.length
      ? `requires unavailable modules: ${rules.missingModules.join(", ")}`
      : refuseImportedSheet(rules.sheetDefinition, sheet);
    if (issue) throw new Error(issue);
    return { rules, sheet };
  } catch (cause) {
    throw new Error(`${pc.path}: ${(cause as Error).message}`);
  }
}

/** Check only new PCs. A preserved sheet isn't rewritten or reinterpreted. */
export function checkRoomCharacters(
  campaign: Campaign,
  roomId: number,
  source: Campaign["room"]["systemConfiguration"]
) {
  if (!campaign.characters.length || campaign.room.systemConfiguration) return;
  const existing = importedCharacterPaths(roomId, campaign.manifest.campaignId);
  const system = systemForRoom(roomId);
  const context = newRoomCharacterRules(system.id, roomId);
  const composition = system.composition;
  const keys = (sheet: Pick<CharacterSheetDefinition, "sections" | "lists">) => [
    ...sheet.sections.flatMap((section) => section.fields.map((field) => field.key)),
    ...sheet.lists.map((list) => list.key)
  ];
  // Sheet metadata is open-ended. Only reject fields we know belong to
  // a profile or supplement that isn't available on the destination sheet.
  const declared = new Set([
    ...keys(system.characterSheet),
    ...(composition?.bases ?? []).flatMap((base) => (base.characterSheet ? keys(base.characterSheet) : [])),
    ...(composition?.modules ?? []).flatMap(({ characterSheet }) =>
      keys({
        sections: characterSheet?.sections ?? [],
        lists: characterSheet?.lists ?? []
      })
    ),
    ...(composition?.mechanicVariants ?? []).flatMap(({ characterSheet }) => [
      ...keys({ sections: characterSheet?.sections ?? [], lists: [] }),
      ...(characterSheet?.fields ?? []).map((entry) => entry.field.key)
    ])
  ]);
  for (const pc of campaign.characters) {
    if (existing.has(pc.path)) continue;
    if (source && source.base !== context?.profile)
      throw new Error(`${pc.path}: this character uses the ${source.base} base, which does not match this room.`);
    const { rules } = prepareCharacter(pc, system.id, roomId, context);
    const available = new Set(keys(rules.sheetDefinition));
    const missing = Object.keys(pc.sheet).filter((key) => declared.has(key) && !available.has(key));
    if (missing.length) throw new Error(`${pc.path}: this room's rules don't provide ${missing.join(", ")}.`);
  }
}

function applyCharacters(
  campaign: Campaign,
  roomId: number,
  accountId: number,
  system: string,
  tally: ApplyTally,
  skipped: string[],
  ledger: CampaignLedger
) {
  if (!campaign.characters.length) return;
  const existing = importedCharacterPaths(roomId, campaign.manifest.campaignId);
  const context = newRoomCharacterRules(system, roomId);
  for (const pc of campaign.characters) {
    const source = digestOf(pc.name, JSON.stringify(pc.sheet));
    const previous = existing.get(pc.path);
    if (previous !== undefined) {
      ledger.keep("characters", pc.path);
      if (previous === source) tally.unchanged++;
      else {
        tally.skipped++;
        skipped.push(`${pc.path}: kept the previously imported player character.`);
      }
      continue;
    }
    const { rules, sheet } = prepareCharacter(pc, system, roomId, context);
    const conflict = initialChoiceConflict(system, roomId, sheet, pc.sheet);
    if (conflict) throw new Error(pc.path + ": " + conflict);
    const row = db
      .prepare(
        `INSERT INTO characters (system, pool_room_id, origin_room_id, created_by, name, sheet_json, rule_context_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        system,
        roomId,
        roomId,
        accountId,
        pc.name,
        JSON.stringify(sheet),
        rules.context ? JSON.stringify(rules.context) : null
      );
    ledger.record("characters", pc.path, Number(row.lastInsertRowid), source, source);
    tally.added++;
  }
}

export function campaignWikiFolderPaths(wiki: Campaign["wiki"]) {
  const paths = new Set<string>();
  for (const folder of wiki.folders) {
    const parts = folder.path.split("/");
    for (let index = 1; index <= parts.length; index++) paths.add(parts.slice(0, index).join("/"));
  }
  for (const page of wiki.pages) {
    const parent = page.path.slice("wiki/".length).split("/").slice(0, -1);
    for (let index = 1; index <= parent.length; index++) paths.add(parent.slice(0, index).join("/"));
  }
  return paths;
}

function applyWiki(
  campaign: Campaign,
  roomId: number,
  accountId: number,
  mediaIds: Map<string, number>,
  npcIds: Map<string, number>,
  hirelingIds: Map<string, number>,
  wikiIds: Map<string, { id: number; slug: string }>,
  itemIds: Map<string, string>,
  counts: ApplyTally,
  skipped: string[],
  ledger: CampaignLedger
) {
  if (!campaign.wiki.pages.length && !campaign.wiki.folders.length) return 0;
  let foldersAdded = 0;
  const folderIds = new Map<string, number>();
  const writable = new Set<string>();
  for (const folderPath of [...campaignWikiFolderPaths(campaign.wiki)].sort(
    (left, right) => left.split("/").length - right.split("/").length || left.localeCompare(right)
  )) {
    const parts = folderPath.split("/");
    const name = parts.at(-1)!;
    const parent = parts.length > 1 ? (folderIds.get(parts.slice(0, -1).join("/")) ?? null) : null;
    const declared = campaign.wiki.folders.find((folder) => folder.path === folderPath);
    const held = one<{ id: number; owner_account_id: number | null }>(
      "SELECT id, owner_account_id FROM wiki_folders WHERE room_id = ? AND COALESCE(parent_id, 0) = COALESCE(?, 0) AND name = ? COLLATE NOCASE",
      roomId,
      parent,
      name
    );
    // Folders are not ledger rows. Reusing somebody else's folder would both
    // break imported ownership and silently replace the meaning of its order.
    // Reuse only the importing account's folder and preserve its local order.
    if (held && held.owner_account_id !== accountId)
      throw new Error(`The campaign's wiki folder "${folderPath}" conflicts with a folder owned by another account.`);
    const id = held
      ? held.id
      : Number(
          db
            .prepare(
              "INSERT INTO wiki_folders (room_id, parent_id, name, sort_order, owner_account_id) VALUES (?, ?, ?, ?, ?)"
            )
            .run(roomId, parent, name, declared?.sortOrder ?? 0, accountId).lastInsertRowid
        );
    if (!held) foldersAdded += 1;
    folderIds.set(folderPath, id);
  }
  const pageSlug = (path: string, title: string) => {
    const filename = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
    const root = filename || title;
    return (
      root
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 70) || "page"
    );
  };
  const folderPath = (id: number | null): string | undefined => {
    if (id === null) return "";
    const row = one<{ parent_id: number | null; name: string }>(
      "SELECT parent_id, name FROM wiki_folders WHERE id = ? AND room_id = ?",
      id,
      roomId
    );
    if (!row) return;
    const parent = folderPath(row.parent_id);
    return parent === undefined ? undefined : `${parent}${parent ? "/" : ""}${row.name}`;
  };
  for (const page of campaign.wiki.pages) {
    const relative = page.path.slice("wiki/".length);
    const parent = relative.split("/").slice(0, -1).join("/");
    let slug = pageSlug(relative, page.title);
    let suffix = 2;
    while (one("SELECT 1 FROM wiki_pages WHERE room_id = ? AND slug = ?", roomId, slug))
      slug = `${pageSlug(relative, page.title)}-${suffix++}`;
    const source = digestOf(page.markdown, page.title, page.sortOrder, Number(page.visible), page.map);
    const state = (id: number) => {
      const row = one<{
        title: string;
        markdown: string;
        folder_id: number | null;
        sort_order: number;
        visible: number;
        map_media_id: number | null;
      }>(
        "SELECT title, markdown, folder_id, sort_order, visible, map_media_id FROM wiki_pages WHERE id = ? AND room_id = ?",
        id,
        roomId
      );
      return (
        row &&
        digestOf(row.title, row.markdown, folderPath(row.folder_id), row.sort_order, row.visible, row.map_media_id)
      );
    };
    const verdict = ledger.verdict("wiki", page.path, source, state);
    if (verdict.state === "unchanged") {
      const row = one<{ slug: string }>("SELECT slug FROM wiki_pages WHERE id = ?", verdict.rowId)!;
      wikiIds.set(page.path, { id: verdict.rowId, slug: row.slug });
      ledger.record("wiki", page.path, verdict.rowId, source, state(verdict.rowId)!);
      counts.unchanged += 1;
      continue;
    }
    if (verdict.state === "edited") {
      const row = one<{ slug: string }>("SELECT slug FROM wiki_pages WHERE id = ?", verdict.rowId)!;
      wikiIds.set(page.path, { id: verdict.rowId, slug: row.slug });
      ledger.keep("wiki", page.path);
      counts.skipped += 1;
      continue;
    }
    const id =
      verdict.state === "updatable"
        ? verdict.rowId
        : Number(
            db
              .prepare(
                `INSERT INTO wiki_pages (room_id, folder_id, slug, title, markdown, visible, map_media_id, sort_order, owner_account_id)
                 VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)`
              )
              .run(
                roomId,
                folderIds.get(parent) ?? null,
                slug,
                page.title,
                page.visible ? 1 : 0,
                page.map ? (mediaIds.get(page.map) ?? null) : null,
                page.sortOrder,
                accountId
              ).lastInsertRowid
          );
    if (verdict.state === "updatable") {
      const current = one<{ slug: string }>("SELECT slug FROM wiki_pages WHERE id = ?", id)!;
      slug = current.slug;
      counts.replaced += 1;
    } else counts.added += 1;
    wikiIds.set(page.path, { id, slug });
    writable.add(page.path);
  }
  for (const page of campaign.wiki.pages) {
    if (!writable.has(page.path)) continue;
    const target = wikiIds.get(page.path)!;
    const markdown = rewriteCampaignWikiDirectives(page.markdown, "path", (directive) => {
      const { kind, label, target: targetPath } = directive;
      const id =
        kind === "npc"
          ? npcIds.get(targetPath)
          : kind === "follower"
            ? hirelingIds.get(targetPath)
            : kind === "asset"
              ? mediaIds.get(targetPath)
              : undefined;
      const wiki = kind === "page" ? wikiIds.get(targetPath) : undefined;
      if (id) return withCampaignWikiDirectiveTarget(directive, "id", String(id));
      if (wiki) return withCampaignWikiDirectiveTarget(directive, "slug", wiki.slug);
      if (kind === "item" && itemIds.has(targetPath))
        return withCampaignWikiDirectiveTarget(directive, "id", itemIds.get(targetPath)!);
      skipped.push(`${page.path}: "${targetPath}" could not be resolved, so its mention is plain text.`);
      return label;
    });
    const resolved: ResolvedWikiMention[] = [];
    for (const mention of wikiMentions(markdown)) {
      const numeric = Number(mention.target);
      if (mention.kind === "npc" && Number.isSafeInteger(numeric)) resolved.push({ kind: "npc", npcId: numeric });
      else if (mention.kind === "follower" && Number.isSafeInteger(numeric))
        resolved.push({ kind: "follower", hirelingId: numeric });
      else if (mention.kind === "asset" && Number.isSafeInteger(numeric))
        resolved.push({ kind: "asset", mediaId: numeric });
      else if (mention.kind === "page") {
        const pageTarget = one<{ id: number }>(
          "SELECT id FROM wiki_pages WHERE room_id = ? AND slug = ?",
          roomId,
          mention.target
        );
        if (pageTarget) resolved.push({ kind: "page", targetPageId: pageTarget.id });
      } else if (mention.kind === "item") {
        const roomItem = one<{ id: number }>(
          "SELECT id FROM room_items WHERE room_id = ? AND item_id = ?",
          roomId,
          mention.target
        );
        resolved.push({ kind: "item", itemId: mention.target, ...(roomItem ? { roomItemId: roomItem.id } : {}) });
      } else if (mention.kind === "pc") continue;
      else if (Number.isSafeInteger(numeric)) skipped.push(`${page.path}: mention could not be indexed.`);
    }
    const relative = page.path.slice("wiki/".length);
    const parent = relative.split("/").slice(0, -1).join("/");
    db.prepare(
      `UPDATE wiki_pages SET title = ?, markdown = ?, folder_id = ?, visible = ?, map_media_id = ?, sort_order = ?,
       revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(
      page.title,
      markdown,
      folderIds.get(parent) ?? null,
      page.visible ? 1 : 0,
      page.map ? (mediaIds.get(page.map) ?? null) : null,
      page.sortOrder,
      target.id
    );
    replaceWikiMentions(target.id, resolved);
    const source = digestOf(page.markdown, page.title, page.sortOrder, Number(page.visible), page.map);
    ledger.record(
      "wiki",
      page.path,
      target.id,
      source,
      digestOf(
        page.title,
        markdown,
        parent,
        page.sortOrder,
        Number(page.visible),
        page.map ? (mediaIds.get(page.map) ?? null) : null
      )
    );
  }
  return foldersAdded;
}

function applyPlaylists(
  campaign: Campaign,
  roomId: number,
  mediaIds: Map<string, number>,
  policy: ConflictPolicy,
  counts: ApplyTally,
  ledger: CampaignLedger
) {
  if (!campaign.playlists.length) return;
  const existing = new Map(
    all<{ id: number; name: string }>("SELECT id, name FROM room_playlists WHERE room_id = ?", roomId).map((row) => [
      row.name.toLocaleLowerCase(),
      row.id
    ])
  );
  // Imported playlists land after the room's own, keeping their order among themselves.
  const nextOrder =
    all<{ next: number }>(
      "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM room_playlists WHERE room_id = ?",
      roomId
    )[0]?.next ?? 0;

  const playlistState = (id: number) => {
    const row = one<{ name: string }>("SELECT name FROM room_playlists WHERE id = ?", id);
    if (!row) return undefined;
    const tracks = all<{ media_id: number }>(
      "SELECT media_id FROM room_playlist_tracks WHERE playlist_id = ? ORDER BY sort_order",
      id
    );
    return digestOf(row.name, tracks.map((track) => track.media_id).join(","));
  };

  for (const playlist of campaign.playlists) {
    const source = digestOf(playlist.name, playlist.tracks.join(","));
    const verdict = ledger.verdict("playlists", playlist.path, source, playlistState);
    if (verdict.state === "unchanged") {
      ledger.record("playlists", playlist.path, verdict.rowId, source, playlistState(verdict.rowId)!);
      counts.unchanged += 1;
      continue;
    }

    const match = verdict.state === "updatable" ? verdict.rowId : existing.get(playlist.name.toLocaleLowerCase());
    const effective = verdict.state === "updatable" ? "replace" : policy;
    if (match && effective === "skip") {
      counts.skipped += 1;
      continue;
    }

    let playlistId: number;
    if (match && effective === "replace") {
      db.prepare("UPDATE room_playlists SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
        playlist.name,
        match
      );
      db.prepare("DELETE FROM room_playlist_tracks WHERE playlist_id = ?").run(match);
      playlistId = match;
      counts.replaced += 1;
    } else {
      playlistId = Number(
        db
          .prepare("INSERT INTO room_playlists (room_id, name, sort_order) VALUES (?, ?, ?)")
          .run(roomId, playlist.name, nextOrder + playlist.sortOrder).lastInsertRowid
      );
      counts.added += 1;
    }

    let order = 0;
    for (const track of playlist.tracks) {
      const mediaId = mediaIds.get(track);
      // A track whose file was not imported cannot be in the playlist. The reader
      // already refused a track naming a file the bundle lacks, so this is only
      // reachable for one the policy left out, and dropping it is the honest
      // outcome rather than a row pointing at nothing.
      if (!mediaId) continue;
      db.prepare("INSERT OR IGNORE INTO room_playlist_tracks (playlist_id, media_id, sort_order) VALUES (?, ?, ?)").run(
        playlistId,
        mediaId,
        order
      );
      order += 1;
    }
    ledger.record("playlists", playlist.path, playlistId, source, playlistState(playlistId)!);
  }
}

/**
 * The room's cast.
 *
 * A statblock is checked against the system the **room** runs, not the one the
 * bundle claims — a campaign may be system-agnostic, and a field this system does
 * not declare is one nothing would ever render. The NPC still lands; the field is
 * dropped and said out loud, because an NPC with an unknown field is mostly right
 * and refusing the whole import over it would be worse than saying so.
 */
function applyNpcs(
  campaign: Campaign,
  roomId: number,
  accountId: number,
  policy: ConflictPolicy,
  counts: ApplyTally,
  skipped: string[],
  npcIds: Map<string, number>,
  ledger: CampaignLedger
) {
  if (!campaign.npcs.length) return;
  const system = systemForRoom(roomId);
  const definition = system.npcStatblock;
  const rows = all<{
    id: number;
    name: string;
    notes: string;
    statblock_json: string;
    spawned: number;
    catalog_key: string | null;
    source_catalog_key: string | null;
  }>(
    "SELECT id, name, notes, statblock_json, spawned, catalog_key, source_catalog_key FROM custom_npcs WHERE room_id = ?",
    roomId
  );
  const existing = new Map(
    rows.filter((row) => !row.spawned && !row.catalog_key).map((row) => [row.name.toLocaleLowerCase(), row.id])
  );
  const catalogRows = new Map(rows.flatMap((row) => (row.catalog_key ? [[row.catalog_key, row.id] as const] : [])));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const npcState = (row: {
    spawned: number;
    name: string;
    notes: string;
    statblock_json: string;
    catalog_key: string | null;
    source_catalog_key: string | null;
  }) =>
    row.spawned
      ? digestOf(row.name, row.notes, row.statblock_json, "spawned", row.source_catalog_key ?? "")
      : row.catalog_key
        ? digestOf(row.name, row.notes, row.statblock_json, row.catalog_key)
        : row.source_catalog_key
          ? digestOf(row.name, row.notes, row.statblock_json, "copy", row.source_catalog_key)
          : digestOf(row.name, row.notes, row.statblock_json);

  let availableKeys: Set<string> | undefined;
  for (const npc of campaign.npcs) {
    const sourceStatblock = JSON.stringify(npc.statblock);
    const catalogKey = campaign.manifest.system === system.id ? npc.catalogKey : undefined;
    const sourceKey = campaign.manifest.system === system.id ? npc.sourceCatalogKey : undefined;
    const requiredKey = catalogKey ?? sourceKey;
    if (requiredKey && !(availableKeys ??= new Set(roomNpcCatalog(system.id, roomId).map(npcKey))).has(requiredKey)) {
      skipped.push(`${npc.path}: its NPC source is unavailable in this room.`);
      counts.skipped++;
      continue;
    }
    const source = npcState({
      spawned: Number(Boolean(npc.spawned)),
      name: npc.name,
      notes: npc.notes,
      statblock_json: sourceStatblock,
      source_catalog_key: sourceKey ?? null,
      catalog_key: catalogKey ?? null
    });
    const issues = npcStatblockIssues(definition, npc.statblock);
    const statblockJson = issues.size
      ? JSON.stringify(Object.fromEntries(Object.entries(npc.statblock).filter(([key]) => !issues.has(key))))
      : sourceStatblock;
    const verdict = ledger.verdict("npcs", npc.path, source, (rowId) => {
      const row = byId.get(rowId);
      return row && npcState(row);
    });
    if (verdict.state === "unchanged" && byId.get(verdict.rowId)!.statblock_json === statblockJson) {
      npcIds.set(npc.path, verdict.rowId);
      ledger.record("npcs", npc.path, verdict.rowId, source, npcState(byId.get(verdict.rowId)!));
      counts.unchanged += 1;
      continue;
    }

    // Also repair a previous import that kept wrongly typed fields, provided
    // the row still matches the state left by that import.
    const canUpdate = verdict.state === "updatable" || verdict.state === "unchanged";
    const catalogMatch = catalogKey ? catalogRows.get(catalogKey) : undefined;
    const match =
      verdict.state === "fresh"
        ? catalogKey
          ? catalogMatch
          : npc.spawned
            ? undefined
            : existing.get(npc.name.toLocaleLowerCase())
        : verdict.rowId;
    const effective = canUpdate ? "replace" : policy;
    if (match && effective === "skip") {
      // Resolves to the row the room already held, so an encounter naming this
      // NPC still finds one rather than losing a combatant to a decision that
      // was about something else.
      npcIds.set(npc.path, match);
      if (verdict.state === "edited") ledger.keep("npcs", npc.path);
      counts.skipped += 1;
      continue;
    }

    if (issues.size) {
      const details = [...issues].map(([key, issue]) => `${key}: ${issue}`).join(" ");
      skipped.push(`${npc.path}: ${details} The rest of the NPC was imported.`);
    }

    const catalog_key =
      catalogKey && (catalogMatch === undefined || (catalogMatch === match && effective === "replace"))
        ? catalogKey
        : null;
    const copyKey = catalog_key ? null : (sourceKey ?? catalogKey ?? null);
    const storedState = {
      spawned: Number(Boolean(npc.spawned)),
      source_catalog_key: copyKey,
      name: npc.name,
      notes: npc.notes,
      statblock_json: statblockJson,
      catalog_key
    };
    if (match && effective === "replace") {
      db.prepare(
        "UPDATE custom_npcs SET name = ?, notes = ?, statblock_json = ?, catalog_key = ?, source_catalog_key = ?, spawned = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
      ).run(npc.name, npc.notes, statblockJson, catalog_key, copyKey, storedState.spawned, match);
      if (catalog_key) catalogRows.set(catalog_key, match);
      const previousKey = byId.get(match)?.catalog_key;
      if (previousKey && previousKey !== catalog_key) catalogRows.delete(previousKey);
      npcIds.set(npc.path, match);
      ledger.record("npcs", npc.path, match, source, npcState(storedState));
      counts.replaced += 1;
      continue;
    }
    const row = db
      .prepare(
        "INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json, catalog_key, source_catalog_key, spawned) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(roomId, accountId, npc.name, npc.notes, statblockJson, catalog_key, copyKey, storedState.spawned);
    if (catalog_key) catalogRows.set(catalog_key, Number(row.lastInsertRowid));
    npcIds.set(npc.path, Number(row.lastInsertRowid));
    ledger.record("npcs", npc.path, Number(row.lastInsertRowid), source, npcState(storedState));
    counts.added += 1;
  }
}

/**
 * The room's own additions to its system's gear, and what it takes out.
 *
 * Added items go through `readRoomItem`, which is what the Items panel writes
 * through: an imported weapon is classified a weapon by the same reading a
 * hand-typed one gets, rather than by a looser second one kept for bundles. Ids
 * are minted against this room, since `room:<roomId>:<slug>` names the room that
 * holds it and a carried-over id would be a lie.
 *
 * Retired ids are the one thing that travels verbatim, because they name the
 * system's items rather than the room's — and one this system has never heard of
 * is reported rather than written, since it is the loudest sign a bundle was
 * built for a different game.
 */
function applyItems(
  campaign: Campaign,
  roomId: number,
  accountId: number,
  system: string,
  policy: ConflictPolicy,
  counts: ApplyTally,
  skipped: string[],
  itemIds: Map<string, string>
) {
  const { added, retired } = campaign.items;
  if (!added.length && !retired.length) return;
  const definition = systemForRoom(roomId);
  const lists = new Set(definition.characterSheet.lists.map((list) => list.key));
  const held = new Set(
    Object.values(readItemCatalog(system).lists).flatMap((entries) => entries.map((item) => item.id))
  );

  const enabled = roomSystemConfiguration(roomId)?.resolved.moduleIds ?? [];
  const occupied = existingItemIds(roomId);
  const reserved = new Set(added.map((item) => roomItemId(roomId, item.name, item.spec)));
  for (const input of added) {
    if (input.requires?.some((id) => !enabled.includes(id))) {
      skipped.push(`${input.name}: its required modules are unavailable.`);
      counts.skipped++;
      continue;
    }
    if (!lists.has(input.listKey)) {
      skipped.push(`"${input.name}" belongs to a list called "${input.listKey}", which this system has not got.`);
      counts.skipped += 1;
      continue;
    }
    const id = roomItemId(roomId, input.name, input.spec);
    if (occupied.has(id) && policy === "skip") {
      // Wiki links to retained gear should resolve to the room's existing copy.
      if (input.key) itemIds.set(`items/index.json#${input.key}`, id);
      counts.skipped++;
      continue;
    }
    let name = input.name;
    if (occupied.has(id) && policy === "add") {
      let index = 2;
      let candidate: string;
      do {
        const suffix = ` (${index++})`;
        name = input.name.slice(0, 120 - suffix.length).trimEnd() + suffix;
        candidate = roomItemId(roomId, name, input.spec);
      } while (occupied.has(candidate) || reserved.has(candidate));
    }
    const item = readRoomItem(system, roomId, { ...input, name }, input.requires);
    const row = writeRoomItem(roomId, accountId, input.listKey, item);
    if (input.key) itemIds.set(`items/index.json#${input.key}`, row.item_id);
    if (occupied.has(item.id)) counts.replaced++;
    else counts.added++;
    occupied.add(item.id);
  }

  for (const id of retired) {
    if (!held.has(id)) {
      skipped.push(`The campaign retires "${id}", which this system's catalogue has not got.`);
      counts.skipped += 1;
      continue;
    }
    retireForRoom(roomId, id);
    counts.replaced += 1;
  }
}

export function existingItemIds(roomId: number) {
  return new Set(
    all<{ item_id: string }>("SELECT item_id FROM room_items WHERE room_id = ?", roomId).map((row) => row.item_id)
  );
}

/**
 * Hirelings, shared property, and what the party owes.
 *
 * Each is gated on the system declaring it: a system with no hireling sheet has
 * nowhere to put a hireling, and writing rows the room can never show would be a
 * silent loss. The refusal is per kind and named, so a campaign that carries a
 * starship into a system without one still lands everything else.
 */
function applyGroup(
  campaign: Campaign,
  roomId: number,
  system: string,
  counts: ApplyTally,
  skipped: string[],
  portraits: Map<string, { storedName: string; mimeType: string; bytes: number }>,
  superseded: string[],
  hirelingIds: Map<string, number>,
  ledger: CampaignLedger,
  portraitPlan: ReturnType<typeof planPortraits>
) {
  /** The four columns a portrait is, in the shape `characters` already carries them. */
  const wearing = (
    row: number | bigint,
    table: "group_hirelings" | "group_assets",
    wearer: string,
    filename?: string
  ) => {
    const portrait = portraits.get(wearer);
    if (!portrait) return;
    // Taken rather than read: what is left in the map when this is done is what
    // was moved for a wearer that never landed, and is cleaned up after commit.
    portraits.delete(wearer);
    const previous = one<{ portrait_stored_name: string | null }>(
      `SELECT portrait_stored_name FROM ${table} WHERE id = ?`,
      Number(row)
    )?.portrait_stored_name;
    if (previous) superseded.push(previous);
    db.prepare(
      `UPDATE ${table} SET portrait_filename = ?, portrait_stored_name = ?, portrait_mime_type = ?, portrait_size = ?
       WHERE id = ?`
    ).run(path.basename(filename ?? ""), portrait.storedName, portrait.mimeType, portrait.bytes, Number(row));
  };

  const { groupPage } = systemForRoom(roomId);
  validateCampaignAssetProfiles(campaign, { groupPage });

  /**
   * Hirelings, ships, and debts have no identity of their own — nothing about a
   * hireling says which hireling it is, which is why the preview counts them as
   * additions. The ledger is what gives them one: the bundle path. Without it a
   * second import of the same campaign lays down a second Brann, and a third
   * lays down a third.
   */

  for (const hireling of campaign.hirelings) {
    if (!groupPage?.hirelings) {
      skipped.push(`${hireling.path}: this system has no hirelings.`);
      counts.skipped += 1;
      continue;
    }
    const { source, verdict } = portraitPlan.get(hireling.path)!;
    if (verdict.state === "unchanged" || verdict.state === "edited") {
      // Untouched needs nothing; edited belongs to whoever edited it, and its
      // ledger entry is carried forward rather than rewritten so it keeps
      // reading as edited however many times this campaign is imported again.
      hirelingIds.set(hireling.path, verdict.rowId);
      if (verdict.state === "unchanged") {
        ledger.record("hirelings", hireling.path, verdict.rowId, source, rowState("group_hirelings", verdict.rowId)!);
        counts.unchanged += 1;
      } else {
        ledger.keep("hirelings", hireling.path);
        counts.skipped += 1;
      }
      continue;
    }

    const id =
      verdict.state === "updatable"
        ? (db
            .prepare(
              "UPDATE group_hirelings SET name = ?, sheet_json = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
            )
            .run(hireling.name, JSON.stringify(hireling.sheet), verdict.rowId),
          verdict.rowId)
        : Number(
            db
              .prepare("INSERT INTO group_hirelings (room_id, name, sort_order, sheet_json) VALUES (?, ?, ?, ?)")
              .run(roomId, hireling.name, nextSortOrder("group_hirelings", roomId), JSON.stringify(hireling.sheet))
              .lastInsertRowid
          );
    wearing(id, "group_hirelings", hireling.path, hireling.portrait);
    hirelingIds.set(hireling.path, id);
    ledger.record("hirelings", hireling.path, id, source, rowState("group_hirelings", id)!);
    if (verdict.state === "updatable") counts.replaced += 1;
    else counts.added += 1;
  }

  const kinds = new Set(groupAssetDefinitions(groupPage).map((asset) => asset.kind));
  for (const asset of [...campaign.assets].sort((a, b) => a.sortOrder - b.sortOrder)) {
    if (!kinds.has(asset.kind)) {
      skipped.push(`${asset.path}: this system has no shared property of the kind "${asset.kind}".`);
      counts.skipped += 1;
      continue;
    }
    const { source, verdict } = portraitPlan.get(asset.path)!;
    if (verdict.state === "unchanged" || verdict.state === "edited") {
      if (verdict.state === "unchanged") {
        ledger.record("assets", asset.path, verdict.rowId, source, rowState("group_assets", verdict.rowId)!);
        counts.unchanged += 1;
      } else {
        ledger.keep("assets", asset.path);
        counts.skipped += 1;
      }
      continue;
    }

    const id =
      verdict.state === "updatable"
        ? (db
            .prepare(
              "UPDATE group_assets SET kind = ?, name = ?, sheet_json = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
            )
            .run(asset.kind, asset.name, JSON.stringify(asset.sheet), verdict.rowId),
          verdict.rowId)
        : Number(
            db
              .prepare("INSERT INTO group_assets (room_id, kind, name, sort_order, sheet_json) VALUES (?, ?, ?, ?, ?)")
              .run(
                roomId,
                asset.kind,
                asset.name,
                Math.max(asset.sortOrder, nextSortOrder("group_assets", roomId)),
                JSON.stringify(asset.sheet)
              ).lastInsertRowid
          );
    wearing(id, "group_assets", asset.path, asset.portrait);
    ledger.record("assets", asset.path, id, source, rowState("group_assets", id)!);
    if (verdict.state === "updatable") counts.replaced += 1;
    else counts.added += 1;
  }

  for (const obligation of campaign.obligations) {
    const source = digestOf(obligation.name, obligation.owedTo, obligation.amount, obligation.details);
    const verdict = ledger.verdict("obligations", obligation.path, source, (id) => rowState("group_obligations", id));
    if (verdict.state === "unchanged" || verdict.state === "edited") {
      if (verdict.state === "unchanged") {
        ledger.record(
          "obligations",
          obligation.path,
          verdict.rowId,
          source,
          rowState("group_obligations", verdict.rowId)!
        );
        counts.unchanged += 1;
      } else {
        ledger.keep("obligations", obligation.path);
        counts.skipped += 1;
      }
      continue;
    }

    const id =
      verdict.state === "updatable"
        ? (db
            .prepare(
              `UPDATE group_obligations SET name = ?, owed_to = ?, amount = ?, details = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`
            )
            .run(obligation.name, obligation.owedTo, obligation.amount, obligation.details, verdict.rowId),
          verdict.rowId)
        : Number(
            db
              .prepare(
                `INSERT INTO group_obligations (room_id, name, owed_to, amount, details, sort_order)
                 VALUES (?, ?, ?, ?, ?, ?)`
              )
              .run(
                roomId,
                obligation.name,
                obligation.owedTo,
                obligation.amount,
                obligation.details,
                nextSortOrder("group_obligations", roomId)
              ).lastInsertRowid
          );
    ledger.record("obligations", obligation.path, id, source, rowState("group_obligations", id)!);
    if (verdict.state === "updatable") counts.replaced += 1;
    else counts.added += 1;
  }
}

/**
 * The fights a campaign comes with.
 *
 * The last kind, and the only one that points at three others: a map, its NPCs,
 * and the party's hirelings. Every one of those arrives as a bundle path and
 * leaves as a row id, resolved through the maps the earlier writers filled in —
 * which is why this runs after them and not beside them.
 *
 * An imported encounter is always **prepared, never running**. `active` stays 0:
 * a bundle landing mid-session must not put a fight on everybody's screen, and
 * starting one is a GM's own act.
 */
function applyEncounters(
  campaign: Campaign,
  roomId: number,
  accountId: number,
  system: string,
  mediaIds: Map<string, number>,
  npcIds: Map<string, number>,
  hirelingIds: Map<string, number>,
  counts: ApplyTally,
  skipped: string[]
) {
  if (!campaign.encounters.length) return;
  const definition = systemForRoom(roomId);
  const declaredSides = new Set((definition.initiative.sides ?? []).map((side) => side.id));
  const hitPointsKey = definition.npcStatblock.hitPointsKey;
  const editableNpcFields = new Set(editableEncounterNpcTextFields(definition.npcStatblock));
  const npcFields = new Set(definition.npcStatblock.fields.map(({ key }) => key));
  const held = new Set(
    all<{ name: string }>("SELECT name FROM encounters WHERE room_id = ?", roomId).map((row) =>
      row.name.toLocaleLowerCase()
    )
  );

  for (const encounter of campaign.encounters) {
    if (held.has(encounter.name.toLocaleLowerCase())) {
      // Encounters are never replaced. One in progress has hit points, initiative,
      // and positions on it that a re-import has no way to know about, and losing
      // those mid-fight would be the worst thing this importer could do.
      skipped.push(`${encounter.path}: this room already has an encounter called "${encounter.name}".`);
      counts.skipped += 1;
      continue;
    }
    if (encounter.individualInitiative && !definition.initiative.allowIndividualVariant) {
      skipped.push(`${encounter.path}: this system has no individual initiative.`);
      counts.skipped += 1;
      continue;
    }

    const encounterId = Number(
      db
        .prepare(
          `INSERT INTO encounters (room_id, name, media_id, notes, individual_initiative, active, created_by)
           VALUES (?, ?, ?, ?, ?, 0, ?)`
        )
        .run(
          roomId,
          encounter.name,
          encounter.map ? (mediaIds.get(encounter.map) ?? null) : null,
          encounter.notes,
          encounter.individualInitiative ? 1 : 0,
          accountId
        ).lastInsertRowid
    );

    // Every side the system declares, so the tracker has the rows it expects,
    // with the campaign's initiative written onto the ones it named.
    const stated = new Map(encounter.sides.map((side) => [side.side, side.initiative]));
    for (const side of definition.initiative.sides ?? [])
      db.prepare("INSERT INTO encounter_sides (encounter_id, side, initiative) VALUES (?, ?, ?)").run(
        encounterId,
        side.id,
        stated.get(side.id) ?? null
      );
    for (const side of stated.keys())
      if (!declaredSides.has(side)) skipped.push(`${encounter.path}: this system has no side called "${side}".`);

    const zoneIds = new Map<string, number>();
    encounter.zones.forEach((zone, order) => {
      zoneIds.set(
        zone,
        Number(
          db
            .prepare("INSERT INTO encounter_zones (encounter_id, name, sort_order) VALUES (?, ?, ?)")
            .run(encounterId, zone, order).lastInsertRowid
        )
      );
    });

    for (const combatant of encounter.combatants) {
      const npcId = combatant.npc ? npcIds.get(combatant.npc) : undefined;
      const hirelingId = combatant.hireling ? hirelingIds.get(combatant.hireling) : undefined;
      // The reader refused a path the bundle does not hold, so this is only
      // reachable for one an earlier writer left out — a hireling this system
      // cannot have, say. Dropping the combatant is honest; a row pointing at
      // nothing is not, and the CHECK constraint would refuse it anyway.
      if (!npcId && !hirelingId) {
        skipped.push(
          `${encounter.path}: "${combatant.npc ?? combatant.hireling}" was not imported, so it is not in the fight.`
        );
        continue;
      }

      const side = combatant.side ?? (npcId ? "enemies" : "party");
      if (!declaredSides.has(side)) {
        skipped.push(`${encounter.path}: this system has no side called "${side}".`);
        continue;
      }

      const npc = npcId
        ? one<{ catalog_key: string | null; notes: string; statblock_json: string }>(
            "SELECT catalog_key, notes, statblock_json FROM custom_npcs WHERE id = ?",
            npcId
          )
        : undefined;
      const template = statblockOf(npc);
      const overrides = Object.entries(combatant.statblockText ?? {}).filter(([key]) => {
        if (editableNpcFields.has(key)) return true;
        skipped.push(`${encounter.path}: this system does not allow editing NPC field "${key}" in an encounter.`);
        return false;
      });
      const snapshot = { ...template, ...Object.fromEntries(overrides) };
      const statblockOverrides = Object.entries(combatant.statblockOverrides ?? {});
      const values = Object.fromEntries(
        statblockOverrides.filter((entry): entry is [string, string | number] => entry[1] !== null)
      );
      const issues = npcStatblockIssues(definition.npcStatblock, values);
      for (const [key, value] of statblockOverrides) {
        if (definition.id !== "outgunned" || !npcFields.has(key)) {
          skipped.push(`${encounter.path}: this system does not allow editing NPC field "${key}" in an encounter.`);
          continue;
        }
        const issue = issues.get(key);
        if (issue) {
          skipped.push(`${encounter.path}: NPC field "${key}" was skipped. ${issue}`);
          continue;
        }
        if (
          key === hitPointsKey &&
          value !== null &&
          (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
        ) {
          skipped.push(`${encounter.path}: NPC field "${key}" must be a nonnegative whole number.`);
          continue;
        }
        if (value === null) delete snapshot[key];
        else snapshot[key] = value;
      }
      // From the key the system declares rather than a hardcoded "hp", so a
      // system that calls it something else still arrives with its hit points.
      const hp = typeof snapshot[hitPointsKey] === "number" ? Number(snapshot[hitPointsKey]) : null;
      const name = combatant.name ?? nameOf(npcId, hirelingId) ?? "Combatant";

      db.prepare(
        `INSERT INTO encounter_combatants
           (encounter_id, kind, npc_id, hireling_id, name, side, sort_order, hp_current, hp_max, statblock_json, zone_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        encounterId,
        npcId ? "npc" : "hireling",
        npc?.catalog_key
          ? spawnedNpcId(roomId, accountId, name, npc.notes, npc.statblock_json, npc.catalog_key)
          : (npcId ?? null),
        hirelingId ?? null,
        name,
        side,
        combatant.sortOrder,
        hp,
        hp,
        JSON.stringify(snapshot),
        combatant.zone ? (zoneIds.get(combatant.zone) ?? null) : null
      );
    }
    // Named now as well as read at the start, so a bundle carrying two
    // encounters of one name lands the first and skips the second rather than
    // leaving a GM two they cannot tell apart.
    held.add(encounter.name.toLocaleLowerCase());
    counts.added += 1;
  }
}

function statblockOf(row: { statblock_json: string } | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(row?.statblock_json ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function nameOf(npcId?: number, hirelingId?: number) {
  if (npcId) return one<{ name: string }>("SELECT name FROM custom_npcs WHERE id = ?", npcId)?.name;
  if (hirelingId) return one<{ name: string }>("SELECT name FROM group_hirelings WHERE id = ?", hirelingId)?.name;
  return undefined;
}

/**
 * A campaign's random tables, which are the one thing here that is not the room's.
 *
 * `table_sets` has no room: a set added by anybody is readable by every room on
 * the server, and there is no room-scoped alternative to write to. So an imported
 * set is named for the campaign it came from — "Tomb of the Serpent Kings —
 * Rumours" — and the preview says plainly where it lands, which is the honest way
 * to do a thing that reaches past the room a GM was configuring.
 *
 * Tags are validated against this instance's own vocabulary, which is what
 * `parseCustomSet` does and what the editor's own routes do. An unknown slug is
 * refused rather than dropped, per the standing rule — but the refusal costs that
 * set rather than the whole campaign, because a tag this server has not heard of
 * says nothing about the forty maps in the same bundle.
 */
function applyTables(
  campaign: Campaign,
  accountId: number,
  policy: ConflictPolicy,
  counts: ApplyTally,
  skipped: string[]
) {
  if (!campaign.tables.length) return;
  const vocabulary = tagVocabulary();
  const held = new Map(
    all<{ id: number; name: string }>("SELECT id, name FROM table_sets").map((row) => [
      row.name.toLocaleLowerCase(),
      row.id
    ])
  );

  for (const set of campaign.tables) {
    const name = `${campaign.manifest.name} — ${set.name}`;
    const match = held.get(name.toLocaleLowerCase());
    if (match && policy === "skip") {
      counts.skipped += 1;
      continue;
    }

    let markdown: string;
    let tags: string[];
    try {
      const document = parseCustomSet(set.json, name, vocabulary);
      markdown = bundleSetMarkdown({ name, markdown: "", document, tags: [] });
      tags = knownTags(set.tags, vocabulary);
    } catch (cause) {
      skipped.push(`${set.path}: ${cause instanceof Error ? cause.message : "the table set could not be read."}`);
      counts.skipped += 1;
      continue;
    }

    if (match && policy === "replace") {
      db.prepare("UPDATE table_sets SET markdown = ?, tags_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(
        markdown,
        JSON.stringify(tags),
        match
      );
      counts.replaced += 1;
      continue;
    }
    db.prepare("INSERT INTO table_sets (name, markdown, tags_json, created_by) VALUES (?, ?, ?, ?)").run(
      name,
      markdown,
      JSON.stringify(tags),
      accountId
    );
    counts.added += 1;
  }
}

/**
 * `room.json`, applied only when asked for.
 *
 * Renaming a running room and changing its theme out from under the people in it
 * is startling, so this is opt-in and off by default. It is on by default in
 * exactly one place — making a room from a bundle — where there is no running
 * room to startle.
 */
function applyRoomSettings(campaign: Campaign, roomId: number) {
  const taken: string[] = [];
  const set = (column: string, value: string | number, label: string) => {
    db.prepare(`UPDATE rooms SET ${column} = ? WHERE id = ?`).run(value, roomId);
    taken.push(label);
  };

  const { room } = campaign;
  if (room.groupState !== undefined) {
    const stored = one<{ group_json: string }>("SELECT group_json FROM room_state WHERE room_id = ?", roomId);
    let previous: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(stored?.group_json ?? "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) previous = parsed as Record<string, unknown>;
    } catch {
      /* A malformed legacy record is treated as empty. */
    }
    const merged = groupStateSchema.parse({ ...previous, ...room.groupState });
    if (JSON.stringify(previous) !== JSON.stringify(merged)) {
      db.prepare(
        `INSERT INTO room_state (room_id, group_json, group_revision) VALUES (?, ?, 1)
        ON CONFLICT(room_id) DO UPDATE SET group_json = excluded.group_json,
          group_revision = room_state.group_revision + 1, updated_at = CURRENT_TIMESTAMP`
      ).run(roomId, JSON.stringify(merged));
      taken.push("shared group sheet taken from the campaign");
    }
  }
  // The calendar is a room setting in every sense: it is one column beside the
  // switch that shows it, and taking a campaign's dates without being asked would
  // move a running game's clock.
  if (campaign.calendar) {
    // Revisions belong to the destination room. An imported snapshot must
    // supersede both the live calendar and outstanding edits to that calendar.
    const current = one<{ calendar_json: string | null }>("SELECT calendar_json FROM rooms WHERE id = ?", roomId)!;
    const revision = readCalendar(current.calendar_json).revision + 1;
    db.prepare("UPDATE rooms SET calendar_json = ?, calendar_enabled = 1 WHERE id = ?").run(
      JSON.stringify({ ...campaign.calendar, revision }),
      roomId
    );
    taken.push("calendar taken from the campaign");
  }
  if (room.name) set("name", room.name, `renamed to "${room.name}"`);
  if (room.theme) set("theme", room.theme, `theme set to ${room.theme}`);
  if (room.calendarEnabled !== undefined)
    set("calendar_enabled", room.calendarEnabled ? 1 : 0, `calendar ${room.calendarEnabled ? "on" : "off"}`);
  if (room.musicEnabled !== undefined)
    set("music_enabled", room.musicEnabled ? 1 : 0, `music ${room.musicEnabled ? "on" : "off"}`);
  if (room.mapNotationEnabled !== undefined)
    set(
      "map_notation_enabled",
      room.mapNotationEnabled ? 1 : 0,
      `map notation ${room.mapNotationEnabled ? "on" : "off"}`
    );
  if (room.wikiEnabled !== undefined)
    set("wiki_enabled", room.wikiEnabled ? 1 : 0, `wiki ${room.wikiEnabled ? "on" : "off"}`);
  if (room.characterWizardOnEntry !== undefined)
    set(
      "character_wizard_on_entry",
      Number(room.characterWizardOnEntry),
      `character wizard on entry ${room.characterWizardOnEntry ? "on" : "off"}`
    );
  if (room.dice3dEnabled !== undefined)
    set("dice_3d_enabled", room.dice3dEnabled ? 1 : 0, room.dice3dEnabled ? "3D dice on" : "3D dice off");
  if (room.dice3dTheme !== undefined) set("dice_3d_theme", room.dice3dTheme, "dice theme set to " + room.dice3dTheme);
  return taken;
}
