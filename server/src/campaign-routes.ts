import { roomThemeSchema } from "./themes.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import multer from "multer";
import { checkUploadedFile } from "./maintenance.js";
import { z } from "zod";
import type { AuthedRequest } from "./auth.js";
import { requireAuth } from "./auth.js";
import { config } from "./config.js";
import { all, db } from "./db.js";
import { characterWizardOnEntry, hasSystem, systemOrThrow } from "./systems.js";
import { isSystemOffered } from "./system-registry.js";
import { logger } from "./logger.js";
import { ANY_SYSTEM, type Campaign } from "./campaign-bundles.js";
import { campaignParts, selectCampaign } from "./campaign-selection.js";
import {
  applyCampaign,
  campaignWikiFolderPaths,
  checkRoomCharacters,
  existingItemIds,
  importedCharacterPaths,
  incomingBytes
} from "./campaign-apply.js";
import { roomItemId } from "./room-items.js";
import { exportRoomCampaign, planRoomCampaign } from "./campaign-export.js";
import { streamNativeCampaign } from "./native-campaign.js";
import { previousImport, type PreviousImport } from "./campaign-ledger.js";
import {
  discardStage,
  expandCampaignArchive,
  stageCampaignArchive,
  stagedFiles,
  stagedCampaign,
  stagedRecordFor
} from "./campaign-staging.js";
import { broadcastRoom } from "./realtime.js";
import { configurableRoom, requireRoomConfig } from "./room-config-permissions.js";
import { createRoom } from "./rooms.js";
import {
  configurationForCampaignRoom,
  campaignRulesPreview,
  planCampaignConfiguration
} from "./campaign-configuration.js";
import { storedUploadBytes } from "./upload-usage.js";

/**
 * Importing a campaign into a room: the upload, what it would do, and doing it.
 *
 * Preview then commit, and the split is the point. An upload is expanded into a
 * stage and read, and what comes back describes what confirming it would land; a
 * second request confirms it. Nothing is written to the room until that second
 * request, and a GM who does not like what the first one said can walk away
 * having changed nothing.
 *
 * Everything is behind `requireRoomConfig`, so it is the room's GM and any
 * admin: a campaign is room content, not a server-wide install. An uploaded zip
 * is the only way in. No path on this server may be named and nothing is
 * fetched, which is one route to defend rather than two.
 */
export const campaignRouter = express.Router();

/**
 * Straight to disk. A campaign is the one upload this application takes that can
 * be measured in gigabytes, and `multer.memoryStorage` — which the system
 * importer uses quite correctly for its hundred kilobytes — would hold the whole
 * archive and then be asked to hold its contents as well.
 */
const uploadsDirectory = () => path.join(config.dataDir, "imports", "uploads");
const upload = multer({
  defParamCharset: "utf8",
  storage: multer.diskStorage({
    destination(_req, _file, callback) {
      const directory = uploadsDirectory();
      fs.mkdirSync(directory, { recursive: true });
      callback(null, directory);
    },
    filename(_req, _file, callback) {
      callback(null, `${crypto.randomUUID()}.zip`);
    }
  }),
  limits: { fileSize: config.campaignUploadLimitMb * 1024 * 1024, files: 1 }
});

function removeUpload(file?: Express.Multer.File) {
  if (!file || path.basename(file.filename) !== file.filename) return;
  try {
    fs.rmSync(file.path, { force: true });
  } catch {
    // The request's outcome does not depend on a temporary file being removable.
  }
}

/** How an incoming kind relates to what the room already holds. */
interface KindCount {
  kind: string;
  new: number;
  conflict: number;
  preserved?: number;
}

export interface CampaignPreview {
  parts: ReturnType<typeof campaignParts>;
  rules?: ReturnType<typeof campaignRulesPreview>;
  assetProfileError?: string;
  token: string;
  campaign: { campaignId: string; name: string; version: string; system: string };
  /** `exact` when the room runs what the campaign names; `agnostic` when it names none. */
  systemMatch: "exact" | "agnostic";
  overview: string;
  bytes: { incoming: number; remaining: number; byPolicy: ReturnType<typeof incomingBytes> };
  kinds: KindCount[];
  wiki?: { pages: number; folders: number };
  /** Whether the bundle carries a calendar, which is taken only if asked for. */
  calendar: boolean;
  /** What this room last took from this campaign, so the panel can say "update" rather than "import". */
  previous?: PreviousImport;
  /** What was assumed about the bundle rather than read from it. */
  guessed: string[];
  warnings: string[];
}

/**
 * What the room already holds that the incoming campaign would land beside.
 *
 * Media is compared by filename within a category, which is what a GM sees and
 * what a re-import of the same bundle would collide with. There is deliberately
 * no "identical" count: telling an unchanged file from a changed one needs the
 * digest the ledger will record, and a column of zeroes labelled "identical"
 * would be a worse answer than not offering one.
 */
function countKinds(campaign: Campaign, roomId: number): KindCount[] {
  const media = all<{ kind: string; filename: string }>(
    "SELECT COALESCE(category, kind) AS kind, filename FROM media WHERE room_id = ?",
    roomId
  );
  const held = new Set(media.map((row) => `${row.kind}/${row.filename}`));
  const playlists = new Set(
    all<{ name: string }>("SELECT name FROM room_playlists WHERE room_id = ?", roomId).map((row) =>
      row.name.toLocaleLowerCase()
    )
  );

  const counts = new Map<string, KindCount>();
  const count = (kind: string, conflicts: boolean) => {
    const entry = counts.get(kind) ?? { kind, new: 0, conflict: 0 };
    if (conflicts) entry.conflict += 1;
    else entry.new += 1;
    counts.set(kind, entry);
  };

  if (campaign.characters.length) {
    const paths = importedCharacterPaths(roomId, campaign.manifest.campaignId);
    const preserved = campaign.characters.filter((pc) => paths.has(pc.path)).length;
    counts.set("characters", {
      kind: "characters",
      new: campaign.characters.length - preserved,
      conflict: 0,
      ...(preserved > 0 ? { preserved } : {})
    });
  }

  const npcRows = all<{ name: string; catalog_key: string | null }>(
    "SELECT name, catalog_key FROM custom_npcs WHERE room_id = ? AND spawned = 0",
    roomId
  );
  const npcNames = new Set(npcRows.filter((row) => !row.catalog_key).map((row) => row.name.toLocaleLowerCase()));
  const npcKeys = new Set(npcRows.map((row) => row.catalog_key));
  const importedNpcPaths = new Set(
    all<{ path: string }>(
      `SELECT entry.path FROM room_import_entries entry
       JOIN room_imports campaign ON campaign.id = entry.import_id
       JOIN custom_npcs npc ON npc.id = entry.row_id AND npc.room_id = campaign.room_id
       WHERE campaign.room_id = ? AND campaign.campaign_id = ? AND entry.kind = 'npcs'`,
      roomId,
      campaign.manifest.campaignId
    ).map((entry) => entry.path)
  );

  for (const entry of campaign.media) count(entry.folder, held.has(`${entry.category}/${entry.filename}`));
  for (const playlist of campaign.playlists) count("playlists", playlists.has(playlist.name.toLocaleLowerCase()));
  for (const npc of campaign.npcs) {
    const catalogKey = campaign.manifest.system !== ANY_SYSTEM ? npc.catalogKey : undefined;
    count(
      "npcs",
      importedNpcPaths.has(npc.path) ||
        (!npc.spawned && (catalogKey ? npcKeys.has(catalogKey) : npcNames.has(npc.name.toLocaleLowerCase())))
    );
  }

  const fights = new Set(
    all<{ name: string }>("SELECT name FROM encounters WHERE room_id = ?", roomId).map((row) =>
      row.name.toLocaleLowerCase()
    )
  );
  for (const encounter of campaign.encounters) count("encounters", fights.has(encounter.name.toLocaleLowerCase()));

  const itemIds = existingItemIds(roomId);
  for (const item of campaign.items.added) {
    const id = roomItemId(roomId, item.name, item.spec);
    count("items", itemIds.has(id));
    itemIds.add(id);
  }
  for (const _id of campaign.items.retired) count("items", false);
  const add = (kind: string, many: number) => {
    if (many) counts.set(kind, { kind, new: many, conflict: 0 });
  };
  add("tables", campaign.tables.length);
  add("hirelings", campaign.hirelings.length);
  add("assets", campaign.assets.length);
  add("obligations", campaign.obligations.length);
  return [...counts.values()];
}

/** The preview payload, built where a test can reach it without an HTTP round trip. */
export function campaignPreview(campaign: Campaign, token: string, roomId: number): CampaignPreview {
  const previous = previousImport(roomId, campaign.manifest.campaignId);
  const rules = campaignRulesPreview(campaign, roomId);
  const wiki = { pages: campaign.wiki.pages.length, folders: campaignWikiFolderPaths(campaign.wiki).size };
  let assetProfileError: string | undefined;
  let configuration: ReturnType<typeof planCampaignConfiguration>;
  if (!rules?.error) {
    try {
      configuration = planCampaignConfiguration(campaign, roomId);
    } catch (error) {
      assetProfileError = (error as Error).message;
    }
  }
  const byPolicy = incomingBytes(campaign, roomId, stagedFiles(token), configuration);
  return {
    token,
    parts: campaignParts(campaign),
    campaign: {
      campaignId: campaign.manifest.campaignId,
      name: campaign.manifest.name,
      version: campaign.manifest.version,
      system: campaign.manifest.system
    },
    systemMatch: campaign.manifest.system === ANY_SYSTEM ? "agnostic" : "exact",
    rules,
    assetProfileError,
    overview: campaign.overview,
    bytes: {
      // Portraits included, because the import counts them against the same
      // allowance. A preview that leaves them out is a preview that can say a
      // campaign fits and then refuse it.
      incoming: byPolicy.skip,
      byPolicy,
      remaining: Math.max(0, config.uploadLimitMb * 1024 * 1024 - storedUploadBytes())
    },
    kinds: countKinds(campaign, roomId),
    ...(wiki.pages || wiki.folders ? { wiki } : {}),
    calendar: Boolean(campaign.calendar),
    ...(previous ? { previous } : {}),
    guessed: campaign.guessed,
    warnings: campaign.warnings
  };
}

/**
 * A room made out of a campaign.
 *
 * The one place `room.json` is applied without being asked about, because there
 * is no running room to startle: the bundle names the room, its theme, and its
 * switches, and a room that did not exist a moment ago has nobody at its table
 * to surprise.
 *
 * There is no preview here either, and none is wanted. A preview answers "what
 * would this do to what I already have", and the answer for a room made this
 * second is "nothing, it is all new". So this is one request: read the bundle,
 * make the room it describes, and import into it.
 */
campaignRouter.post(
  "/rooms/from-campaign",
  requireAuth,
  upload.single("campaign"),
  checkUploadedFile,
  (req: AuthedRequest, res: express.Response) => {
    if (!req.account || req.account.role === "player") {
      removeUpload(req.file);
      return res.status(403).json({ error: "A GM or admin account is required." });
    }
    if (!req.file) return res.status(400).json({ error: "Attach a campaign bundle to import." });

    let expanded;
    try {
      expanded = expandCampaignArchive(req.file.path, req.file.originalname);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "That campaign could not be read.";
      logger.warn("Room from campaign refused", { error: message, by: req.account.username });
      return res.status(400).json({ error: message });
    } finally {
      removeUpload(req.file);
    }

    try {
      const { campaign } = expanded;
      /**
       * A campaign that names a system needs that system, and says so by name —
       * this is the "install Cairn first" the plan promised. One that names none
       * needs the caller to say which system the new room runs, since a room
       * cannot exist without one.
       */
      const wanted = campaign.manifest.system;
      const asked = typeof req.body?.system === "string" ? req.body.system.trim() : "";
      const system = wanted === ANY_SYSTEM ? asked : wanted;
      if (!system)
        return res.status(400).json({
          error: `${campaign.manifest.name} names no game system, so choose which system the new room runs.`
        });
      if (!hasSystem(system))
        return res
          .status(409)
          .json({ error: `${campaign.manifest.name} needs the "${system}" system, which this server has not got.` });
      if (!isSystemOffered(system))
        return res.status(409).json({ error: `${systemOrThrow(system).name} is retired and cannot take new rooms.` });

      const name = (campaign.room.name ?? campaign.manifest.name).slice(0, 80);
      const themeAsked = campaign.room.theme ?? systemOrThrow(system).defaultTheme;
      const theme = roomThemeSchema.safeParse(themeAsked).success ? themeAsked : "grim";

      let roomId: number;
      try {
        const configuration = configurationForCampaignRoom(campaign, system);
        roomId = createRoom({ name, system, theme, gmAccountId: req.account.id, configuration });
      } catch (error) {
        return res.status(400).json({ error: (error as Error).message });
      }

      let result;
      try {
        // Everything the bundle says about the room is taken, since the room is
        // the bundle's own.
        result = applyCampaign(expanded.directory, campaign, roomId, req.account.id, {
          policy: "skip",
          takeRoomSettings: true
        });
      } catch (cause) {
        // A room made a second ago and imported into unsuccessfully is a room
        // nobody wants. It holds nothing, so removing it loses nothing.
        db.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
        const message = cause instanceof Error ? cause.message : "That campaign could not be imported.";
        logger.warn("Room from campaign refused", { error: message, by: req.account.username });
        return res.status(400).json({ error: message });
      }

      logger.info("Room made from campaign", {
        room: roomId,
        campaign: campaign.manifest.campaignId,
        by: req.account.username
      });
      res.status(201).json({
        room: {
          id: roomId,
          name,
          system,
          systemName: systemOrThrow(system).name,
          theme,
          role: "gm",
          archived: false,
          calendarEnabled: Boolean(campaign.calendar),
          mapNotationEnabled: Boolean(campaign.room.mapNotationEnabled),
          musicEnabled: Boolean(campaign.room.musicEnabled),
          characterWizardOnEntry: characterWizardOnEntry(system, campaign.room.characterWizardOnEntry),
          dice3dEnabled: campaign.room.dice3dEnabled ?? true,
          dice3dTheme: campaign.room.dice3dTheme ?? "room"
        },
        campaign: campaign.manifest.name,
        // Nested rather than spread: the import result has a `room` of its own —
        // the settings it took — and it is not the room this made.
        imported: result
      });
    } finally {
      expanded.discard();
    }
  }
);

campaignRouter.post(
  "/rooms/:roomId/campaign/stage",
  requireAuth,
  upload.single("campaign"),
  checkUploadedFile,
  (req: AuthedRequest, res: express.Response) => {
    const roomId = requireRoomConfig(req, res);
    if (!roomId) return removeUpload(req.file);
    if (!req.file) return res.status(400).json({ error: "Attach a campaign bundle to import." });

    const room = configurableRoom(req.account!, roomId)!;
    let staged;
    try {
      staged = stageCampaignArchive(req.file.path, {
        roomId,
        accountId: req.account!.id,
        archiveName: req.file.originalname
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "That campaign could not be read.";
      logger.warn("Campaign staging refused", { room: roomId, error: message, by: req.account!.username });
      return res.status(400).json({ error: message });
    } finally {
      // The archive has been expanded or refused; either way this copy is spent.
      removeUpload(req.file);
    }

    /**
     * The system check, which is a refusal rather than a warning. A campaign's
     * item lists, statblock fields, and hireling sheets are all shaped by the
     * system it was written for, so importing one into a room running another
     * produces content that is wrong in ways no later check would catch.
     */
    const wanted = staged.campaign.manifest.system;
    if (wanted !== ANY_SYSTEM && wanted !== room.system) {
      discardStage(staged.record.token);
      return res.status(409).json({
        error: `${staged.campaign.manifest.name} is written for "${wanted}", and this room runs "${room.system}".`
      });
    }

    logger.info("Campaign staged", {
      room: roomId,
      campaign: staged.campaign.manifest.campaignId,
      bytes: staged.record.bytes,
      by: req.account!.username
    });
    res.status(201).json(campaignPreview(staged.campaign, staged.record.token, roomId));
  }
);

/**
 * A room, as a campaign bundle.
 *
 * The format's documentation and its acceptance test at once: this is what an
 * author opens to learn the layout, and re-importing it into an empty room is
 * what keeps the reader and the writer describing the same thing.
 *
 * Registered above `/campaign/:token`, which would otherwise match "export" as a
 * token and answer that the upload has expired.
 */
campaignRouter.get("/rooms/:roomId/campaign/export", requireAuth, (req: AuthedRequest, res: express.Response) => {
  const roomId = requireRoomConfig(req, res);
  if (!roomId) return;
  if (process.env.DEVILS_TOYS_ARCHIVE_BIN) {
    return streamNativeCampaign(process.env.DEVILS_TOYS_ARCHIVE_BIN, req, res, roomId, () => planRoomCampaign(roomId));
  }
  const exported = exportRoomCampaign(roomId);
  logger.info("Campaign exported", { room: roomId, bytes: exported.archive.byteLength, by: req.account!.username });
  for (const warning of exported.warnings) logger.warn("Campaign export warning", { room: roomId, warning });
  res.type("application/zip").attachment(exported.filename);
  res.send(Buffer.from(exported.archive));
});

campaignRouter.get("/rooms/:roomId/campaign/:token", requireAuth, (req: AuthedRequest, res: express.Response) => {
  const roomId = requireRoomConfig(req, res);
  if (!roomId) return;

  let staged;
  try {
    staged = stagedCampaign(String(req.params.token), roomId);
  } catch (cause) {
    return res.status(400).json({ error: cause instanceof Error ? cause.message : "That campaign could not be read." });
  }
  if (!staged) return res.status(404).json({ error: "That upload has expired. Upload the campaign again." });
  res.json(campaignPreview(staged.campaign, staged.record.token, roomId));
});

const selectionSchema = z.array(z.string().min(1)).min(1);

function roomSelection(campaign: Campaign, selection: string[], roomId: number) {
  const plan = selectCampaign(campaign, selection);
  checkRoomCharacters(plan.campaign, roomId, campaign.room.systemConfiguration);
  return plan;
}

campaignRouter.post(
  "/rooms/:roomId/campaign/:token/review",
  requireAuth,
  (req: AuthedRequest, res: express.Response) => {
    const roomId = requireRoomConfig(req, res);
    if (!roomId) return;
    const parsed = selectionSchema.safeParse(req.body?.selection);
    if (!parsed.success) return res.status(400).json({ error: "Choose at least one part to import." });
    try {
      const staged = stagedCampaign(String(req.params.token), roomId);
      if (!staged) return res.status(404).json({ error: "That upload has expired. Upload the campaign again." });
      const { campaign, parts, required } = roomSelection(staged.campaign, parsed.data, roomId);
      res.json({ ...campaignPreview(campaign, staged.record.token, roomId), parts, required });
    } catch (cause) {
      res.status(400).json({ error: (cause as Error).message });
    }
  }
);

campaignRouter.post(
  "/rooms/:roomId/campaign/:token/apply",
  requireAuth,
  (req: AuthedRequest, res: express.Response) => {
    const roomId = requireRoomConfig(req, res);
    if (!roomId) return;

    const parsed = z
      .object({
        policy: z.enum(["skip", "replace", "add"]).default("skip"),
        takeRoomSettings: z.boolean().default(false),
        selection: selectionSchema.optional()
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Check your selection and conflict policy." });

    let staged;
    try {
      staged = stagedCampaign(String(req.params.token), roomId);
    } catch (cause) {
      return res
        .status(400)
        .json({ error: cause instanceof Error ? cause.message : "That campaign could not be read." });
    }
    if (!staged) return res.status(404).json({ error: "That upload has expired. Upload the campaign again." });

    let result;
    try {
      const { selection, policy, takeRoomSettings } = parsed.data;
      const plan = selection
        ? roomSelection(staged.campaign, selection, roomId)
        : { campaign: staged.campaign, takeRoomSettings };
      result = applyCampaign(staged.directory, plan.campaign, roomId, req.account!.id, {
        policy,
        takeRoomSettings: plan.takeRoomSettings,
        partial: Boolean(selection)
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "That campaign could not be imported.";
      logger.warn("Campaign import refused", { room: roomId, error: message, by: req.account!.username });
      // The stage is left exactly as it was: a refusal here is something a GM can
      // answer — clear some space, choose another policy — and then try again
      // without uploading a gigabyte a second time.
      return res.status(400).json({ error: message });
    }

    discardStage(staged.record.token);
    broadcastRoom(roomId, { type: "media-updated" });
    if (result.playlists.added || result.playlists.replaced) broadcastRoom(roomId, { type: "audio-updated" });
    if (result.npcs.added || result.npcs.replaced) broadcastRoom(roomId, { type: "npcs-updated" });
    if (result.wiki.added || result.wiki.replaced || result.wikiFoldersAdded)
      broadcastRoom(roomId, { type: "wiki-updated" });
    if (result.room.length) broadcastRoom(roomId, { type: "room-updated" });
    const rulesChanged = result.room.includes("required book configuration applied");
    if (rulesChanged || result.characters.added) broadcastRoom(roomId, { type: "characters-updated" });
    if (
      rulesChanged ||
      result.group.added ||
      result.group.replaced ||
      result.room.includes("shared group sheet taken from the campaign")
    )
      broadcastRoom(roomId, { type: "group-updated" });

    logger.info("Campaign imported", {
      room: roomId,
      campaign: staged.campaign.manifest.campaignId,
      media: result.media,
      by: req.account!.username
    });
    res.json({ campaign: staged.campaign.manifest.name, ...result });
  }
);

campaignRouter.delete("/rooms/:roomId/campaign/:token", requireAuth, (req: AuthedRequest, res: express.Response) => {
  const roomId = requireRoomConfig(req, res);
  if (!roomId) return;
  // Confirming the stage belongs to this room before removing it, so a token
  // from another room cannot be discarded by guessing at it. A stage too broken
  // to read is still this room's to throw away, so it is discarded rather than
  // left for the reaper.
  let readable = false;
  try {
    readable = Boolean(stagedCampaign(String(req.params.token), roomId));
  } catch {
    readable = Boolean(stagedRecordFor(String(req.params.token), roomId));
  }
  if (!readable) return res.status(404).json({ error: "That upload has expired." });
  discardStage(String(req.params.token));
  res.status(204).end();
});

/** Turns multer's own refusals into the shape every other error here takes. */
campaignRouter.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error instanceof multer.MulterError) {
    const message =
      error.code === "LIMIT_FILE_SIZE"
        ? `A campaign may be at most ${config.campaignUploadLimitMb} MB. Split it into parts that share a campaignId ` +
          `— the maps in one, everything else in another — and import them one after another.`
        : "That upload could not be read.";
    return res.status(413).json({ error: message });
  }
  next(error);
});
