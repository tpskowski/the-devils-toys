import { spellSettings } from "@devils-toys/shared";
import { roomThemeSchema, roomDiceSchema } from "./themes.js";
import { meterCheckRouter } from "./meter-checks.js";
import { dccAttackRouter } from "./dcc-attack-route.js";
import { coreSpotlightRouter } from "./core-spotlight.js";
import { coreRouletteRouter } from "./core-roulette.js";
import { coreAdvancementRouter } from "./core-advancement.js";
import {
  mercurialStep,
  mercurialNeedsTarget,
  mercurialActions,
  resolveMercurial,
  mercurialEffect,
  type MercurialState,
  arcaneFumbleEffect,
  mercurialReminder,
  spellCastingRules,
  spellCastingStats,
  dccAbilityModifier,
  usesDccArcanePicker,
  clericDice,
  spellKey,
  spellResult
} from "@devils-toys/shared";
import { characterSheet, prepareLinkedSheetWrite, saveLinkedSheetWrite } from "./character-links.js";
import { dccLevelRouter } from "./dcc-level-route.js";
import { coreCarriedGear, coreCarriedWeapons, removeCoreGear, spendCoreWeaponAmmo } from "./core-gear.js";
import {
  applyCoreEncounterAttack,
  CoreCombatFeatError,
  coreAimAction,
  coreAimOptions,
  coreCoverOptions,
  coreCoverRoll,
  coreCoveringFireOptions,
  coreCoveringReaction,
  coreEnemyAttackModifier,
  coreEncounterShotMissed,
  coreEncounterTargets,
  corePunchReloadUsed,
  currentCoreReaction,
  isCoreCombatRoom,
  layCoreCoveringFire,
  moveCoreCover,
  prepareCoreEncounterAttack,
  recordCoreAim,
  recordCoreEncounterAction,
  recordCorePunchReload,
  useCoreAim,
  useCoreCoveringReaction,
  type CoreEncounterAttack
} from "./core-combat.js";
import { applyShootingGrit, prepareShootingGamble, type ShootingGamble } from "./core-shooting-gamble.js";
import { activeChaseRoll, ChaseError, keepChaseRoll, type CoreChaseRoll } from "./core-chase.js";
import {
  coreHeroHealingOptions,
  coreRepairOptions,
  coreTreatmentOptions,
  keepCoreHeroHealing,
  keepCoreRepair,
  keepCoreTreatment,
  prepareCoreHeroHealing,
  prepareCoreRepair,
  prepareCoreTreatment,
  TimeOutError,
  type CoreHeroHealingRoll,
  type CoreRepairRoll,
  type CoreTreatmentRoll
} from "./core-time-out.js";
import { applyCoreSupporting, coreSupportingRollSource, SupportingError } from "./core-supporting.js";
import { readCoreMission } from "./core-heat.js";
import {
  coreProtectionStatus,
  CoreProtectionError,
  planCoreProtection,
  protectionAssessment
} from "./core-protection.js";
import { applyCoreProtection, savePoolExpression } from "@devils-toys/shared";
import {
  gmRollLogQuery,
  privateRollHistory,
  publicDicePair,
  publicHistoryQuery,
  publicMessage,
  recordPrivateRoll
} from "./chat-messages.js";
import {
  freeRollForRoom,
  roomHasSupplements,
  roomSystemConfiguration,
  systemCompositionRouter
} from "./system-composition.js";
import { systemConfigurationSchema, checkLabelSchema } from "./system-schema.js";
import { resolveSystemConfiguration } from "@devils-toys/shared";
import { systemSoundRouter } from "./system-sounds.js";
import { setupRouter } from "./setup-routes.js";
import http from "node:http";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { AuthedRequest } from "./auth.js";
import { authMiddleware, requireAuth, roomRole } from "./auth.js";
import { cliAuthentication, cliKeysRouter } from "./cli-keys.js";
import { playerPreviewMiddleware } from "./player-preview.js";
import { playerPreview } from "./preview-context.js";
import { roomMembers } from "./realtime.js";
import { characterIsAdmitted, characterRules } from "./character-context.js";
import { characterLinkRouter } from "./character-link-routes.js";
import { all, db, one } from "./db.js";
import { inGameDisplayName } from "./display-name.js";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { invitationRouter } from "./invitations.js";
import {
  applyFreeRollResult,
  resolveDiceResult,
  prepareCheckExpression,
  evaluateCheck,
  evaluateMatchingPool,
  evaluateSave,
  opposedWinner,
  keepMatchedDice,
  matchingRollMoves,
  parseRollCommand,
  resolveMatchingRoll,
  rollDice,
  rollCustomDie,
  type DiceResult
} from "./dice.js";
import {
  dice3dRouter,
  prepareDicePresentation,
  publishDicePresentation,
  keepDiceOnTray,
  presentDice,
  withRoomDice,
  type DiceContinuation
} from "./dice-3d.js";
import { DicePhysicsError } from "./dice-physics.js";
import { broadcastCharacterChange, characterRouter, findAccessibleCharacter, crewRollSource } from "./characters.js";
import { crewRollHelp, crewRollLabel } from "./crew-roll.js";
import { roomAdminRouter } from "./room-admin.js";
import { roomCharacterImpact } from "./character-rooms.js";
import { createRoom } from "./rooms.js";
import { canResetAccountPassword } from "./account-permissions.js";
import { passwordResetRouter } from "./password-resets.js";
import { managementRouter } from "./management.js";
import { mediaRouter } from "./media.js";
import { audioRouter, pauseRoomAudio } from "./audio.js";
import {
  attachRealtime,
  broadcastRoom,
  broadcastRoomByRole,
  disconnectAccount,
  refreshRoomPresence,
  refreshCharacterRosters,
  sendToRoomAccount,
  sendToRoomGms
} from "./realtime.js";
import { npcRouter } from "./npcs.js";
import { DEFAULT_TABLE_ROLL_NOTICE, tableRouter } from "./tables.js";
import { privateRollCleanupRouter, privateRollClearBoundary } from "./private-roll-cleanup.js";
import { maintenanceGate, maintenanceBlocked } from "./maintenance.js";
import { scheduleMatchingKeep } from "./matching-roll-timer.js";
import { tagRouter } from "./table-tags.js";
import { roomTagRouter } from "./room-tags.js";
import { tableSetRouter } from "./table-sets.js";
import { tablesLinkRouter } from "./tables-link.js";
import { asyncRoute, parse, publicAccount, sessionRouter } from "./session-routes.js";
import { systemRouter } from "./system-routes.js";
import { isSystemOffered, loadInstalledSystems } from "./system-registry.js";
import { groupRouter } from "./group.js";
import { encounterRouter } from "./encounters.js";
import { mapNotationRouter } from "./map-notations.js";
import { roomConfigRouter } from "./room-config.js";
import { campaignRouter } from "./campaign-routes.js";
import { roomItemRouter } from "./room-item-routes.js";
import { playlistRouter } from "./playlists.js";
import { helpRouter } from "./help.js";
import { wikiRouter } from "./wiki.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { projectFile } from "./paths.js";
import {
  allSystems,
  characterWizardOnEntry,
  findSystem,
  rulesMarkdown,
  systemIdSchema,
  systemOrThrow
} from "./systems.js";
import { roomHasFeature, roomRules, setRoomRules, systemRules } from "./system-rules.js";
import {
  calendarForRole,
  calendarNowMessage,
  assessCoreDifficulty,
  assessCoreDanger,
  CORE_CAREFREE_WEAPONS,
  CORE_COMBAT_RANGE_LABELS,
  CORE_COMBAT_RANGES,
  CORE_COVER_LABELS,
  CORE_COVER_LEVELS,
  CORE_DIFFICULTIES,
  CORE_SUPPORT_ATTRIBUTES,
  coreDifficultyLabel,
  coreCounterattackValue,
  coreDifficultyCost,
  coreGritLoss,
  coreHeroPool,
  coreMayUseFullAuto,
  coreRollOptions,
  coreSuccessValue,
  coreSuccessValueLabel,
  coreShotRange,
  hasCoreHeroFeat,
  meterCapacityValue,
  damageExpression,
  type AccountRole,
  type CalendarEvent,
  type ChatMessage,
  type CoreDifficulty,
  type CoreRollHero,
  type CoreRollWeapon,
  type MatchingPoolResult,
  type KeptMatchingResult,
  type MatchingRollMove,
  type MatchingRollProgress,
  type PendingMatchingResult,
  type DicePresentation,
  type RoomCalendar,
  type SystemId,
  type ThemeId,
  type DiceThemeId
} from "@devils-toys/shared";
import { advanceCalendar, calendarInput, calendarSchema, normalizeCalendar, readCalendar } from "./calendar.js";
import {
  CALENDAR_STRICT_TIME_EGG_ID,
  CALENDAR_STRICT_TIME_EGG_MESSAGE,
  MAP_NOTATION_ROAD_EGG_ID,
  MAP_NOTATION_ROAD_EGG_MESSAGE,
  claimRoomEasterEgg
} from "./easter-eggs.js";

// Before anything can be served: an installed system has to be in the registry
// or every room on it would 500 on its first request.
loadInstalledSystems();

const app = express();
app.locals.cli = { version: 1, auth: ["key"], systemInstall: true, gm: true };
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(authMiddleware);
app.use("/api", cliAuthentication);
app.use("/api", maintenanceGate);
app.use(playerPreviewMiddleware);
app.use("/api", cliKeysRouter);
app.use("/api", invitationRouter);
app.use("/api", characterRouter);
app.use("/api", characterLinkRouter);
app.use("/api", meterCheckRouter);
app.use("/api", coreSpotlightRouter);
app.use("/api", coreRouletteRouter);
app.use("/api", dccAttackRouter);
app.use("/api", coreAdvancementRouter);
app.use("/api", dccLevelRouter);
app.use("/api", systemCompositionRouter);
app.use("/api", mediaRouter);
app.use("/api", audioRouter);
app.use("/api", systemSoundRouter);

app.use("/api", npcRouter);
app.use("/api", tableRouter);
app.use("/api", tableSetRouter);
app.use("/api", tagRouter);
app.use("/api", roomTagRouter);
app.use("/api", tablesLinkRouter);
app.use("/api", groupRouter);
app.use("/api", encounterRouter);
app.use("/api", roomAdminRouter);
app.use("/api", managementRouter);
app.use("/api", sessionRouter);
app.use("/api", passwordResetRouter);
app.use("/api", mapNotationRouter);
app.use("/api", roomConfigRouter);
app.use("/api", roomItemRouter);
app.use("/api", playlistRouter);
app.use("/api", campaignRouter);
app.use("/api", helpRouter);
app.use("/api", wikiRouter);
app.use("/api", dice3dRouter);
app.use("/api", systemRouter);
function recordSystemMessage(roomId: number, accountId: number, body: string) {
  const result = db
    .prepare("INSERT INTO messages (room_id, account_id, kind, body) VALUES (?, ?, 'system', ?)")
    .run(roomId, accountId, body);
  return publicMessage(
    one<any>(
      `SELECT m.id, m.room_id, m.account_id, a.username, c.name AS character_name,
              m.kind, m.body, m.detail, m.created_at
       FROM messages m JOIN accounts a ON a.id = m.account_id
       LEFT JOIN memberships rm ON rm.room_id = m.room_id AND rm.account_id = m.account_id
       LEFT JOIN characters c ON c.id = rm.active_character_id
       WHERE m.id = ?`,
      Number(result.lastInsertRowid)
    )!
  );
}

/**
 * Records that the GM rolled without saying what it was, so the table knows a
 * roll happened. The expression is left out; only the fact is shared.
 */
function rollNotice(roomId: number, accountId: number) {
  const result = db
    .prepare("INSERT INTO messages (room_id, account_id, kind, body) VALUES (?, ?, 'roll', 'Rolled privately')")
    .run(roomId, accountId);
  const row = one<{
    id: number;
    room_id: number;
    account_id: number;
    username: string;
    character_name: string | null;
    kind: "chat" | "roll" | "system";
    body: string;
    detail?: string;
    created_at: string;
  }>(
    `SELECT m.id, m.room_id, m.account_id, a.username, c.name AS character_name,
            m.kind, m.body, m.detail, m.created_at
     FROM messages m JOIN accounts a ON a.id = m.account_id
     LEFT JOIN memberships rm ON rm.room_id = m.room_id AND rm.account_id = m.account_id
     LEFT JOIN characters c ON c.id = rm.active_character_id
     WHERE m.id = ?`,
    Number(result.lastInsertRowid)
  )!;
  return publicMessage(row);
}

app.use("/api", setupRouter);
app.get("/api/project/:document", requireAuth, (req, res) => {
  // The guides cite two of these by filename, so they are reachable rather than
  // dead links out of `docs/guide/` into a repository nobody reading has.
  const files: Record<string, string> = {
    credits: "credits.md",
    changelog: "changelog.md",
    "devils-tables": "devils-tables.md",
    notice: "NOTICE.md"
  };
  const filename = files[String(req.params.document)];
  if (!filename) return res.status(404).json({ error: "Document not found." });
  let markdown = fs.readFileSync(projectFile(filename), "utf8");
  if (req.params.document === "credits") {
    const plain = (value: string) => value.replace(/[\\`*_{}\[\]()<>#|!]/g, "\\$&").replace(/[\r\n]/g, " ");
    for (const system of allSystems())
      for (const sound of system.sounds ?? []) {
        markdown += `\n\n### ${plain(system.name)} — ${plain(sound.title)}\n\n${plain(sound.attribution)}. [Source](<${encodeURI(sound.sourceUrl).replace(/>/g, "%3E")}>) · [${plain(sound.license)}](<${encodeURI(sound.licenseUrl).replace(/>/g, "%3E")}>).\n`;
      }
  }
  res.type("text/markdown").send(markdown);
});

app.get("/api/accounts", requireAuth, (req: AuthedRequest, res) => {
  if (!req.account!.isAdmin) return res.status(403).json({ error: "Admin access required." });
  const accounts = all<{ id: number; username: string; is_admin: number; account_role: AccountRole }>(
    "SELECT id, username, is_admin, account_role FROM accounts ORDER BY username"
  ).map(publicAccount);
  res.json({ accounts });
});

app.post(
  "/api/accounts",
  requireAuth,
  asyncRoute(async (req, res) => {
    if (!req.account!.isAdmin) return res.status(403).json({ error: "Admin access required." });
    const body = parse(
      z.object({
        username: z.string().trim().min(2).max(32),
        password: z.string().min(14, "Passwords must contain at least 14 characters.").max(128),
        role: z.enum(["admin", "gm", "player"]).default("player"),
        roomId: z.number().int().positive().optional()
      }),
      req.body,
      res
    );
    if (!body) return;
    const accountRole = body.role ?? "player";
    const hash = await bcrypt.hash(body.password, 12);
    try {
      const result = db
        .prepare(
          "INSERT INTO accounts (username, password_hash, is_admin, account_role, created_by) VALUES (?, ?, ?, ?, ?)"
        )
        .run(body.username, hash, accountRole === "admin" ? 1 : 0, accountRole, req.account!.id);
      const accountId = Number(result.lastInsertRowid);
      if (body.roomId) {
        if (roomRole(req.account!.id, body.roomId) !== "gm")
          return res.status(403).json({ error: "You must be this room's GM." });
        db.prepare("INSERT INTO memberships (room_id, account_id, role) VALUES (?, ?, 'player')").run(
          body.roomId,
          accountId
        );
      }
      res.status(201).json({
        account: { id: accountId, username: body.username, isAdmin: accountRole === "admin", role: accountRole }
      });
    } catch (error) {
      if (String(error).includes("UNIQUE")) return res.status(409).json({ error: "That username is already in use." });
      throw error;
    }
  })
);

app.patch(
  "/api/accounts/:accountId/password",
  requireAuth,
  asyncRoute(async (req, res) => {
    const accountId = Number(req.params.accountId);
    const target = one<{ id: number; is_admin: number; account_role: AccountRole }>(
      "SELECT id, is_admin, account_role FROM accounts WHERE id = ?",
      accountId
    );
    if (!target) return res.status(404).json({ error: "Account not found." });
    const managesTarget =
      target.account_role === "player" &&
      Boolean(
        one(
          `SELECT 1 FROM memberships gm
         JOIN memberships player ON player.room_id = gm.room_id
         WHERE gm.account_id = ? AND gm.role = 'gm'
           AND player.account_id = ? AND player.role = 'player' LIMIT 1`,
          req.account!.id,
          accountId
        )
      );
    if (!canResetAccountPassword(req.account!.isAdmin, Boolean(target.is_admin), managesTarget)) {
      const error = target.is_admin
        ? "Game masters cannot reset a server admin’s password."
        : "You can only reset passwords for your room’s players.";
      return res.status(403).json({ error });
    }
    const body = parse(
      z.object({ password: z.string().min(14, "Passwords must contain at least 14 characters.").max(128) }),
      req.body,
      res
    );
    if (!body) return;
    const passwordHash = await bcrypt.hash(body.password, 12);
    if (maintenanceBlocked(req, res)) return;
    db.exec("BEGIN");
    try {
      db.prepare("UPDATE accounts SET password_hash = ? WHERE id = ?").run(passwordHash, accountId);
      db.prepare("DELETE FROM sessions WHERE account_id = ?").run(accountId);
      disconnectAccount(accountId);
      db.exec("COMMIT");
      res.status(204).end();
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  })
);
app.get("/api/rooms", requireAuth, (req: AuthedRequest, res) => {
  const rooms = all<{
    id: number;
    name: string;
    slug: string;
    system: SystemId;
    systemName: string;
    theme: ThemeId;
    role: "gm" | "player";
    archived: number;
    dice3dEnabled: number;
    dice3dTheme: DiceThemeId | "room";
    calendar_enabled: number;
    map_notation_enabled: number;
    music_enabled: number;
    show_other_room_characters: number;
    character_wizard_on_entry: number | null;
    wiki_enabled: number;
  }>(
    // The system's display name comes from the registry rather than from its
    // definition, so a room on a system that is retired — or whose bundle will
    // not load — still says what it is rather than showing a bare id.
    `SELECT r.id, r.name, r.slug, r.system, s.name AS systemName, r.theme, m.role, r.archived, r.calendar_enabled,
            r.map_notation_enabled, r.music_enabled, r.show_other_room_characters, r.character_wizard_on_entry, r.wiki_enabled, r.dice_3d_enabled AS dice3dEnabled, r.dice_3d_theme AS dice3dTheme FROM rooms r
     JOIN memberships m ON m.room_id = r.id
     JOIN systems s ON s.id = r.system WHERE m.account_id = ?
     -- The room/id index finds the last public chat entry, including shared rolls.
     -- Private rolls have their own log and never affect another reader’s order.
     ORDER BY r.archived, (SELECT MAX(id) FROM messages WHERE room_id = r.id) DESC,
              r.created_at DESC, r.id DESC`,
    req.account!.id
  ).map(
    ({
      calendar_enabled,
      map_notation_enabled,
      music_enabled,
      show_other_room_characters,
      character_wizard_on_entry,
      wiki_enabled,
      ...room
    }) => ({
      ...room,
      ...(room.role === "player" && roomRole(req.account!.id, room.id) === "gm"
        ? { role: "gm", assumedAdmin: true }
        : {}),
      archived: Boolean(room.archived),
      dice3dEnabled: Boolean(room.dice3dEnabled),
      calendarEnabled: Boolean(calendar_enabled),
      mapNotationEnabled: Boolean(map_notation_enabled),
      musicEnabled: Boolean(music_enabled),
      showOtherRoomCharacters: Boolean(show_other_room_characters),
      characterWizardOnEntry: characterWizardOnEntry(room.system, character_wizard_on_entry),
      wikiEnabled: Boolean(wiki_enabled),
      rules: roomRules(room.id, room.system)
    })
  );
  res.json({ rooms });
});

app.post("/api/rooms", requireAuth, (req: AuthedRequest, res) => {
  if (req.account!.role === "player") return res.status(403).json({ error: "A GM or admin account is required." });
  const body = parse(
    z.object({
      name: z.string().trim().min(2).max(80),
      system: systemIdSchema,
      configuration: systemConfigurationSchema.optional(),
      characterWizardOnEntry: z.boolean().optional(),
      theme: roomThemeSchema.optional()
    }),
    req.body,
    res
  );
  if (!body) return;
  // Registered but retired: the rooms already on it keep working, and this is
  // the difference between retiring a system and deleting one.
  if (!isSystemOffered(body.system))
    return res.status(409).json({ error: `${systemOrThrow(body.system).name} is retired and cannot take new rooms.` });
  const theme = body.theme ?? systemOrThrow(body.system).defaultTheme;
  const wizard = characterWizardOnEntry(body.system, body.characterWizardOnEntry);
  if (body.characterWizardOnEntry !== undefined && wizard === undefined)
    return res.status(400).json({ error: "This system has no character wizard." });
  if (body.configuration) {
    const composition = systemOrThrow(body.system).composition;
    if (!composition) return res.status(400).json({ error: "This system does not offer book configuration." });
    try {
      resolveSystemConfiguration(composition, body.configuration);
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
  }
  const roomId = createRoom({
    name: body.name,
    system: body.system,
    theme,
    gmAccountId: req.account!.id,
    characterWizardOnEntry: body.characterWizardOnEntry,
    configuration: body.configuration
  });
  res.status(201).json({
    room: {
      id: roomId,
      name: body.name,
      slug: one<{ slug: string }>("SELECT slug FROM rooms WHERE id = ?", roomId)!.slug,
      system: body.system,
      systemName: systemOrThrow(body.system).name,
      theme,
      role: "gm",
      archived: false,
      calendarEnabled: false,
      mapNotationEnabled: false,
      musicEnabled: false,
      showOtherRoomCharacters: false,
      characterWizardOnEntry: wizard,
      wikiEnabled: true,
      dice3dEnabled: true,
      dice3dTheme: "room",
      // Nothing is recorded for a room this new, so these are the system's
      // own defaults — which is what the room is actually playing by.
      rules: roomRules(roomId, body.system)
    }
  });
});

app.get("/api/rooms/:roomId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = roomRole(req.account!.id, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const room = one<{
    id: number;
    name: string;
    slug: string;
    system: SystemId;
    theme: ThemeId;
    archived: number;
    calendar_enabled: number;
    calendar_json: string | null;
    dice3dEnabled: number;
    dice3dTheme: DiceThemeId | "room";
    map_notation_enabled: number;
    music_enabled: number;
    show_other_room_characters: number;
    character_wizard_on_entry: number | null;
    wiki_enabled: number;
  }>(
    `SELECT id, name, slug, system, theme, archived, calendar_enabled, calendar_json, map_notation_enabled, music_enabled, show_other_room_characters, character_wizard_on_entry, wiki_enabled, dice_3d_enabled AS dice3dEnabled, dice_3d_theme AS dice3dTheme
     FROM rooms WHERE id = ?`,
    roomId
  )!;
  const members = all<{
    account_id: number;
    username: string;
    character_name: string | null;
    active_character_id: number | null;
    role: "gm" | "player";
    is_admin: number;
  }>(
    `SELECT m.account_id, a.username, c.name AS character_name, m.active_character_id, m.role, a.is_admin FROM memberships m
     JOIN accounts a ON a.id = m.account_id
     LEFT JOIN characters c ON c.id = m.active_character_id
     WHERE m.room_id = ? ORDER BY m.role, a.username`,
    roomId
  ).map((member) => ({
    accountId: member.account_id,
    username: member.username,
    displayName: inGameDisplayName(
      member.username,
      member.active_character_id && characterIsAdmitted(member.active_character_id, roomId)
        ? member.character_name
        : null
    ),
    activeCharacterId:
      member.active_character_id && characterIsAdmitted(member.active_character_id, roomId)
        ? member.active_character_id
        : null,
    role: member.role,
    isAdmin: Boolean(member.is_admin)
  }));
  const {
    calendar_enabled,
    calendar_json,
    map_notation_enabled,
    music_enabled,
    show_other_room_characters,
    character_wizard_on_entry,
    wiki_enabled,
    ...roomFields
  } = room;
  const system = findSystem(room.system);
  res.json({
    room: {
      ...roomFields,
      archived: Boolean(room.archived),
      dice3dEnabled: Boolean(room.dice3dEnabled),
      dice3dPresentation: system?.dice3d?.presentation,
      role,
      calendarEnabled: Boolean(calendar_enabled),
      calendar: calendarForRole(readCalendar(calendar_json), role),
      mapNotationEnabled: Boolean(map_notation_enabled),
      musicEnabled: Boolean(music_enabled),
      showOtherRoomCharacters: Boolean(show_other_room_characters),
      characterWizardOnEntry: characterWizardOnEntry(room.system, character_wizard_on_entry),
      wikiEnabled: Boolean(wiki_enabled),
      ...(role === "gm" ? { affectedCharacterCount: roomCharacterImpact(roomId) } : {}),
      rules: roomRules(roomId, room.system)
    },
    members,
    freeRoll: system && freeRollForRoom(roomId, system),
    hasSupplements: role === "gm" && roomHasSupplements(roomId, system),
    ...(playerPreview.getStore() ? { presence: roomMembers(roomId).filter((member) => member.role === "player") } : {}),
    // The declarations rather than the settings: the labels and hints belong to
    // the system, and only the GM's settings panel has anywhere to put them.
    optionalRules: systemRules(room.system)
  });
});

app.patch("/api/rooms/:roomId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomAccessRole(req.account!, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can change room settings." });
  const body = parse(
    z
      .object({
        theme: roomThemeSchema.optional(),
        archived: z.boolean().optional(),
        calendarEnabled: z.boolean().optional(),
        mapNotationEnabled: z.boolean().optional(),
        musicEnabled: z.boolean().optional(),
        expectedCharacterCount: z.number().int().nonnegative().optional(),
        showOtherRoomCharacters: z.boolean().optional(),
        characterWizardOnEntry: z.boolean().nullable().optional(),
        wikiEnabled: z.boolean().optional(),
        dice3dEnabled: z.boolean().optional(),
        dice3dTheme: roomDiceSchema.optional(),
        /** Only the rules being moved, by the ids the system declared them under. */
        rules: z.record(z.string(), z.boolean()).optional()
      })
      .refine(
        (value) =>
          value.theme !== undefined ||
          value.archived !== undefined ||
          value.calendarEnabled !== undefined ||
          value.mapNotationEnabled !== undefined ||
          value.musicEnabled !== undefined ||
          value.showOtherRoomCharacters !== undefined ||
          value.characterWizardOnEntry !== undefined ||
          value.wikiEnabled !== undefined ||
          value.dice3dEnabled !== undefined ||
          value.dice3dTheme !== undefined ||
          value.rules !== undefined
      ),
    req.body,
    res
  );
  if (!body) return;
  const currentRoom = one<{
    system: SystemId;
    calendar_enabled: number;
    map_notation_enabled: number;
    music_enabled: number;
  }>("SELECT system, calendar_enabled, map_notation_enabled, music_enabled FROM rooms WHERE id = ?", roomId);
  if (!currentRoom) return res.status(404).json({ error: "Room not found." });
  if (body.characterWizardOnEntry != null && characterWizardOnEntry(currentRoom.system) === undefined)
    return res.status(400).json({ error: "This system has no character wizard." });
  if (
    body.archived &&
    body.expectedCharacterCount !== undefined &&
    body.expectedCharacterCount !== roomCharacterImpact(roomId)
  )
    return res.status(409).json({ error: "The character count changed. Reopen Room settings to review it." });
  if (body.rules) {
    const refused = setRoomRules(roomId, currentRoom.system, body.rules);
    if (refused) return res.status(400).json(refused);
  }
  const firstCalendarEnable =
    body.calendarEnabled === true &&
    !currentRoom.calendar_enabled &&
    claimRoomEasterEgg(roomId, CALENDAR_STRICT_TIME_EGG_ID);
  const firstMapNotationEnable =
    body.mapNotationEnabled === true &&
    !currentRoom.map_notation_enabled &&
    claimRoomEasterEgg(roomId, MAP_NOTATION_ROAD_EGG_ID);
  if (body.theme) db.prepare("UPDATE rooms SET theme = ? WHERE id = ?").run(body.theme, roomId);
  if (body.archived !== undefined) {
    db.prepare("UPDATE rooms SET archived = ? WHERE id = ?").run(body.archived ? 1 : 0, roomId);
    refreshCharacterRosters(currentRoom.system);
  }
  if (body.calendarEnabled !== undefined)
    db.prepare("UPDATE rooms SET calendar_enabled = ? WHERE id = ?").run(body.calendarEnabled ? 1 : 0, roomId);
  if (body.mapNotationEnabled !== undefined)
    db.prepare("UPDATE rooms SET map_notation_enabled = ? WHERE id = ?").run(body.mapNotationEnabled ? 1 : 0, roomId);
  if (body.musicEnabled !== undefined) {
    db.prepare("UPDATE rooms SET music_enabled = ? WHERE id = ?").run(body.musicEnabled ? 1 : 0, roomId);
    if (!body.musicEnabled && currentRoom.music_enabled) pauseRoomAudio(roomId);
  }
  if (body.showOtherRoomCharacters !== undefined) {
    db.prepare("UPDATE rooms SET show_other_room_characters = ? WHERE id = ?").run(
      Number(body.showOtherRoomCharacters),
      roomId
    );
    broadcastRoom(roomId, { type: "characters-updated" });
    refreshRoomPresence(roomId);
  }
  if (body.characterWizardOnEntry !== undefined)
    db.prepare("UPDATE rooms SET character_wizard_on_entry = ? WHERE id = ?").run(
      body.characterWizardOnEntry === null ? null : Number(body.characterWizardOnEntry),
      roomId
    );
  if (body.wikiEnabled !== undefined)
    db.prepare("UPDATE rooms SET wiki_enabled = ? WHERE id = ?").run(body.wikiEnabled ? 1 : 0, roomId);
  if (body.dice3dEnabled !== undefined)
    db.prepare("UPDATE rooms SET dice_3d_enabled = ? WHERE id = ?").run(body.dice3dEnabled ? 1 : 0, roomId);
  if (body.dice3dTheme !== undefined)
    db.prepare("UPDATE rooms SET dice_3d_theme = ? WHERE id = ?").run(body.dice3dTheme, roomId);
  const easterEggMessages = [
    firstCalendarEnable ? recordSystemMessage(roomId, req.account!.id, CALENDAR_STRICT_TIME_EGG_MESSAGE) : undefined,
    firstMapNotationEnable ? recordSystemMessage(roomId, req.account!.id, MAP_NOTATION_ROAD_EGG_MESSAGE) : undefined
  ].filter((message) => message !== undefined);
  broadcastRoom(roomId, { type: "room-updated" });
  for (const message of easterEggMessages) broadcastRoom(roomId, { type: "message", message });
  res.status(204).end();
});

app.put("/api/rooms/:roomId/calendar", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomAccessRole(req.account!, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can configure the calendar." });
  const parsedCalendar = parse(calendarSchema, calendarInput(req.body), res);
  if (!parsedCalendar) return;
  let calendar: ReturnType<typeof normalizeCalendar>;
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = one<{ calendar_json: string | null }>("SELECT calendar_json FROM rooms WHERE id = ?", roomId);
    if (!row) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Room not found." });
    }
    const current = readCalendar(row.calendar_json);
    if (parsedCalendar.revision !== current.revision) {
      db.exec("ROLLBACK");
      return res
        .status(409)
        .json({ error: "The calendar changed while you were editing. Review the latest calendar and try again." });
    }
    calendar = normalizeCalendar({ ...parsedCalendar, revision: current.revision + 1 });
    db.prepare("UPDATE rooms SET calendar_json = ? WHERE id = ?").run(JSON.stringify(calendar), roomId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoomByRole(roomId, (role) => ({ type: "calendar-updated", calendar: calendarForRole(calendar, role) }));
  res.json({ calendar });
});

const calendarEntrySchema = z.object({
  name: z.string().trim().min(1).max(100),
  year: z.number().int().min(-99999).max(99999),
  month: z.number().int().min(0).max(99),
  day: z.number().int().min(1).max(400),
  hidden: z.boolean().optional()
});

app.post("/api/rooms/:roomId/calendar/events", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = roomRole(req.account!.id, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const body = parse(calendarEntrySchema, req.body, res);
  if (!body) return;
  if (body.hidden && role !== "gm")
    return res.status(403).json({ error: "Only the room GM can add a hidden calendar entry." });

  let calendar: RoomCalendar;
  let entry: CalendarEvent;
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = one<{ calendar_json: string | null }>("SELECT calendar_json FROM rooms WHERE id = ?", roomId);
    if (!row) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Room not found." });
    }
    const current = readCalendar(row.calendar_json);
    if (body.month >= current.monthNames.length || body.day > current.daysPerMonth) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "That date does not exist on this calendar." });
    }
    if (current.events.length >= 500) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "This calendar already has the maximum number of entries." });
    }
    entry = {
      id: randomUUID(),
      name: body.name,
      cadence: "once",
      startYear: body.year,
      month: body.month,
      day: body.day,
      intervalDays: current.daysPerWeek,
      durationDays: 1,
      hidden: role === "gm" && Boolean(body.hidden)
    };
    calendar = { ...current, revision: current.revision + 1, events: [...current.events, entry] };
    db.prepare("UPDATE rooms SET calendar_json = ? WHERE id = ?").run(JSON.stringify(calendar), roomId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoomByRole(roomId, (readerRole) => ({
    type: "calendar-updated",
    calendar: calendarForRole(calendar, readerRole)
  }));
  res.status(201).json({ calendar: calendarForRole(calendar, role), entry });
});

app.post("/api/rooms/:roomId/calendar/advance", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomRole(req.account!.id, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can advance time." });
  const step = parse(
    z
      .object({
        count: z.number().int().positive().max(1_000_000).optional(),
        unit: z.enum(["segment", "day"]).default("segment")
      })
      .strict(),
    req.body ?? {},
    res
  );
  if (!step) return;
  let calendar: ReturnType<typeof advanceCalendar> & { revision: number };
  let message: ReturnType<typeof recordSystemMessage>;
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = one<{ calendar_json: string | null }>("SELECT calendar_json FROM rooms WHERE id = ?", roomId);
    if (!row) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Room not found." });
    }
    const current = readCalendar(row.calendar_json);
    // One transaction, revision and chat entry even when skipping several days.
    const segments = (step.count ?? 1) * (step.unit === "day" ? current.segmentsPerDay : 1);
    calendar = { ...advanceCalendar(current, segments), revision: current.revision + 1 };
    if (calendar.year > 99999) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "That date exceeds the calendar's year range." });
    }
    db.prepare("UPDATE rooms SET calendar_json = ? WHERE id = ?").run(JSON.stringify(calendar), roomId);
    message = recordSystemMessage(roomId, req.account!.id, calendarNowMessage(calendar));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoomByRole(roomId, (role) => ({ type: "calendar-updated", calendar: calendarForRole(calendar, role) }));
  broadcastRoom(roomId, { type: "message", message });
  res.json({ calendar, message });
});

const calendarTimeSchema = z.object({
  year: z.number().int().min(-99999).max(99999),
  month: z.number().int().min(0).max(99),
  day: z.number().int().min(1).max(400),
  segment: z.number().int().min(0).max(99)
});

app.post("/api/rooms/:roomId/calendar/set-time", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomRole(req.account!.id, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can set time." });
  const body = parse(calendarTimeSchema, req.body, res);
  if (!body) return;

  let calendar: RoomCalendar;
  let message: ReturnType<typeof recordSystemMessage>;
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = one<{ calendar_json: string | null }>("SELECT calendar_json FROM rooms WHERE id = ?", roomId);
    if (!row) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Room not found." });
    }
    const current = readCalendar(row.calendar_json);
    if (
      body.month >= current.monthNames.length ||
      body.day > current.daysPerMonth ||
      body.segment >= current.segmentsPerDay
    ) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "That time does not exist on this calendar." });
    }
    calendar = { ...current, ...body, revision: current.revision + 1 };
    db.prepare("UPDATE rooms SET calendar_json = ? WHERE id = ?").run(JSON.stringify(calendar), roomId);
    message = recordSystemMessage(roomId, req.account!.id, calendarNowMessage(calendar));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoomByRole(roomId, (role) => ({ type: "calendar-updated", calendar: calendarForRole(calendar, role) }));
  broadcastRoom(roomId, { type: "message", message });
  res.json({ calendar, message });
});

app.get("/api/rooms/:roomId/messages", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = roomRole(req.account!.id, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const publicMessages = all<Parameters<typeof publicMessage>[0]>(publicHistoryQuery, roomId)
    .reverse()
    .map(publicMessage)
    .filter((message) => role !== "gm" || message.body !== DEFAULT_TABLE_ROLL_NOTICE);
  const privateMessages = privateRollHistory(roomId, req.account!.id, role);
  const messages = [...publicMessages, ...privateMessages]
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .slice(-200);
  res.json({ messages, clearedPrivateThrough: privateRollClearBoundary(roomId, req.account!.id, role) });
});
app.delete("/api/rooms/:roomId/messages", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomRole(req.account!.id, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can clear chat history." });
  db.prepare("DELETE FROM messages WHERE room_id = ?").run(roomId);
  broadcastRoom(roomId, { type: "messages-cleared" });
  res.status(204).end();
});

app.post("/api/rooms/:roomId/messages", requireAuth, async (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (!roomRole(req.account!.id, roomId)) return res.status(404).json({ error: "Room not found." });
  const body = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body, res);
  if (!body) return;
  const expression = parseRollCommand(body.body);
  let kind: "chat" | "roll" = "chat";
  let messageBody = body.body;
  let detail: string | undefined;
  let diceResult: DiceResult | undefined;
  let resultStyle: ChatMessage["rollClass"];
  if (expression) {
    try {
      const room = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!;
      const dice = systemOrThrow(room.system).dice;
      const check = dice.skillCheck;
      const sheet = resultSheet(roomId, req.account!.id, room.system, dice);
      const effective = prepareCheckExpression(expression, check);
      const rolled = await withRoomDice(roomId, req.account!.id, () => rollDice(effective));
      const outcome = systemResult(rolled, room.system, dice, "free", sheet);
      resultStyle = outcome?.style;
      if (outcome) rolled.outcome = outcome;
      if (maintenanceBlocked(req, res)) return;
      diceResult = rolled;
      kind = "roll";
      messageBody = `${rolled.expression} → ${rolled.total}${outcome ? ` · ${outcome.label}` : ""}`;
      detail = rolled.detail;
    } catch (error) {
      return res.status(400).json({ error: (error as Error).message });
    }
  }
  const animation = diceResult && prepareDicePresentation(roomId, req.account!.id, diceResult);
  const pair = publicDicePair(animation);
  const result = db
    .prepare(
      "INSERT INTO messages (room_id, account_id, kind, body, detail, dice_pair_json,roll_class) VALUES (?, ?, ?, ?, ?, ?, ?)"
    )
    .run(
      roomId,
      req.account!.id,
      kind,
      messageBody,
      detail ?? null,
      pair ? JSON.stringify(pair) : null,
      resultStyle ?? null
    );
  const row = one<any>(
    `SELECT m.id, m.room_id, m.account_id, a.username, c.name AS character_name,
            m.kind, m.body, m.detail, m.dice_pair_json,m.roll_class, m.created_at
     FROM messages m JOIN accounts a ON a.id = m.account_id
     LEFT JOIN memberships rm ON rm.room_id = m.room_id AND rm.account_id = m.account_id
     LEFT JOIN characters c ON c.id = rm.active_character_id
     WHERE m.id = ?`,
    Number(result.lastInsertRowid)
  )!;
  const message = publicMessage(row);
  broadcastRoom(roomId, { type: "message", message });
  res.status(201).json({ message, diceAnimations: publishDicePresentation(animation, "room") });
});

const matchingRollNames = { reroll: "Re-roll", "free-reroll": "Free Re-roll", "all-in": "All In" } as const;
// Field comparisons only read the caller's admitted active character.
// A sheet roll supplies its separately authorized character instead.
function resultSheet(roomId: number, accountId: number, system: string, dice: import("@devils-toys/shared").DiceRules) {
  if (
    system !== "boy-problems" &&
    !dice.results?.some((r) => r.equalsField) &&
    !dice.skillCheck?.results?.some((r) => r.equalsField)
  )
    return;
  const row = one<{ id: number; sheet_json: string }>(
    `SELECT c.id,c.sheet_json FROM memberships m JOIN characters c ON c.id=m.active_character_id
 WHERE m.room_id=? AND m.account_id=? AND c.owner_account_id=m.account_id AND c.system=? AND c.creation_json IS NULL`,
    roomId,
    accountId,
    system
  );
  if (row && characterIsAdmitted(row.id, roomId)) return characterSheet({ ...row, system });
}

function systemResult(
  roll: DiceResult,
  system: string,
  dice: import("@devils-toys/shared").DiceRules,
  mode: import("@devils-toys/shared").ResultMode,
  sheet?: Record<string, unknown>
) {
  const result = resolveDiceResult(roll, dice, mode, sheet);
  if (result || system !== "boy-problems" || dice.results) return result;
  // Compatibility adapter for existing crew packages without declarations.
  const target = Number(sheet?.number);
  if (
    ![2, 3, 4, 5].includes(target) ||
    roll.modifier ||
    roll.droppedRolls.length ||
    (mode !== "separate" && roll.rolls.length !== 1)
  )
    return;
  return resolveDiceResult(
    roll,
    {
      results: [
        {
          id: "match",
          source: "natural",
          sides: 6,
          modes: ["sheet", "free", "separate"],
          equalsField: "number",
          label: crewRollHelp(target, target),
          passed: true,
          style: "crit"
        }
      ]
    },
    mode,
    sheet
  );
}

function activeCoreRollCharacter(roomId: number, accountId: number) {
  const row = one<{
    id: number;
    name: string;
    system: string;
    sheet_json: string;
    rule_context_json: string | null;
    owner_account_id: number;
    pool_room_id: number | null;
  }>(
    `SELECT c.id, c.name, c.system, c.sheet_json, c.rule_context_json, c.owner_account_id, c.pool_room_id
     FROM memberships m JOIN rooms r ON r.id = m.room_id
     JOIN characters c ON c.id = m.active_character_id AND c.system = r.system AND c.owner_account_id = m.account_id
     WHERE m.room_id = ? AND m.account_id = ? AND c.creation_json IS NULL`,
    roomId,
    accountId
  );
  if (!row || row.system !== "outgunned" || !characterIsAdmitted(row.id, roomId)) return null;
  const sheet = JSON.parse(row.sheet_json) as Record<string, unknown>;
  const rules = characterRules(row, roomId, sheet);
  if (!rules.sheetDefinition || (rules.context && rules.context.profile !== "core")) return null;
  return { row, sheet, rules };
}

type ActiveCoreRollCharacter = NonNullable<ReturnType<typeof activeCoreRollCharacter>>;

function coreRollHero(character: ActiveCoreRollCharacter | null): CoreRollHero | null {
  if (!character) return null;
  const options = coreRollOptions(character.rules.sheetDefinition, character.sheet);
  return options.attributes.length && options.skills.length
    ? {
        id: character.row.id,
        name: character.row.name,
        ...options,
        adrenaline: coreRollAdrenaline(character),
        gear:
          character.sheet["left-for-dead"] === true
            ? []
            : coreCarriedGear(character.rules.sheetDefinition, character.sheet)
      }
    : null;
}

function coreRollAdrenaline({ rules, sheet }: ActiveCoreRollCharacter) {
  if (rules.context && rules.mechanics["recovery-resource"] !== "adrenaline") return;
  const field = rules.sheetDefinition.sections
    .flatMap((section) => section.fields)
    .find(({ key, meter }) => key === "adrenaline" && meter?.max === 6);
  const value = field && (sheet[field.key] ?? field.defaultValue);
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6) return value;
}

function coreCombatFeatHints(
  character: ActiveCoreRollCharacter | null,
  attack: CoreEncounterAttack,
  result: MatchingPoolResult
) {
  if (
    character?.row.id !== attack.heroId ||
    character.sheet["left-for-dead"] === true ||
    coreRollAdrenaline(character) === undefined
  )
    return;
  const budget = attack.reactionDifficulty
    ? coreCounterattackValue(assessCoreDifficulty(result, attack.reactionDifficulty))
    : coreSuccessValue(result);
  const combo =
    hasCoreHeroFeat(character.sheet, "combo") &&
    budget >= coreDifficultyCost(attack.defense) &&
    !result.successes.some(({ count }) => count >= 6);
  const punchReload = Boolean(
    attack.reactionDifficulty && hasCoreHeroFeat(character.sheet, "punch-reload") && !corePunchReloadUsed(attack)
  );
  if (combo || punchReload) return { combo, punchReload };
}

function coreGritFields({ rules, sheet }: ActiveCoreRollCharacter) {
  if (
    rules.context &&
    (rules.mechanics["recovery-resource"] !== "adrenaline" || rules.mechanics["end-of-hero"] !== "death-roulette")
  )
    return;
  const fields = rules.sheetDefinition.sections.flatMap((section) => section.fields);
  const grit = fields.find(({ key, meter }) => key === "gritLost" && meter?.max === 12);
  const adrenaline = fields.find(({ key, meter }) => key === "adrenaline" && meter?.max === 6);
  if (grit && adrenaline && meterCapacityValue(grit, rules.sheetDefinition, sheet) === undefined)
    return { grit, adrenaline };
}

app.get("/api/rooms/:roomId/rolls/core-hero", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const accountId = req.account!.id;
  if (!roomRole(accountId, roomId)) return res.status(404).json({ error: "Room not found." });
  const character = activeCoreRollCharacter(roomId, accountId);
  const hero = coreRollHero(character);
  const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
  const core = Boolean(room && isCoreCombatRoom(roomId, room.system));
  if (hero && core && character && character.sheet["left-for-dead"] !== true) {
    hero.weapons = coreCarriedWeapons(roomId, character.rules.sheetDefinition, character.sheet);
    hero.jamWeapons = hero.weapons.filter(({ jam }) => jam).map(({ index, label, ammo }) => ({ index, label, ammo }));
    hero.coveringFire = coreCoveringFireOptions(roomId, accountId, hero.id);
    hero.aim = coreAimOptions(roomId, accountId, hero.id);
    if (room) hero.combatCover = coreCoverOptions(roomId, room.system, accountId, hero.id);
  }
  const chase = hero && core && room ? activeChaseRoll(roomId, room.system, accountId) : undefined;
  const pending = matchingRolls.get(`${roomId}:${accountId}`);
  res.json({
    hero,
    corePlanB: core && roomHasFeature(roomId, "core-plan-b", true),
    treatment: hero && core && room ? coreTreatmentOptions(roomId, room.system, accountId) : undefined,
    heroHealing: hero && core && room ? coreHeroHealingOptions(roomId, room.system, accountId) : undefined,
    repair: hero && core && room ? coreRepairOptions(roomId, room.system, accountId) : undefined,
    chase: chase && {
      id: chase.id,
      name: chase.name,
      turn: chase.turn,
      actionTurn: chase.actionTurn,
      modifier: chase.modifier,
      gamble: chase.gamble,
      special: chase.special,
      ignoresNervous: chase.ignoresNervous
    },
    pendingProtection:
      pending && pending.expires > Date.now() && (pending.protectionRequest || pending.protectionReceived)
        ? ({
            ...pending.result,
            pool: pending.pool,
            moves: pending.moves,
            gamble: pending.gamble,
            nextToken: pending.token,
            expiresAt: pending.expires,
            dangerous: pending.dangerous,
            dangerHero: pending.gritHero?.name,
            gambleHero: pending.selfGamble ? pending.gritHero?.name : undefined,
            assessment: protectionAssessment(pending),
            encounterReaction: true,
            protection: true,
            attackTarget: pending.attack && {
              id: pending.attack.targetId,
              name: pending.attack.targetName,
              defenseDifficulty: pending.attack.defense
            },
            combatFeats: pending.attack && coreCombatFeatHints(character, pending.attack, pending.result)
          } satisfies MatchingRollProgress)
        : undefined,
    ...(hero ? coreEncounterTargets(roomId, accountId, hero.id) : { targets: [], reactionTargets: [] })
  });
});

app.post("/api/rooms/:roomId/rolls/core-cover", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const accountId = req.account!.id;
  const role = roomRole(accountId, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const body = parse(
    z
      .object({
        targetId: z.number().int().positive(),
        recipientId: z.number().int().positive(),
        actionTurn: z.number().int().nonnegative(),
        level: z.enum(CORE_COVER_LEVELS)
      })
      .strict(),
    req.body,
    res
  );
  if (!body) return;
  const actor = activeCoreRollCharacter(roomId, accountId);
  const attack =
    actor && actor.sheet["left-for-dead"] !== true
      ? prepareCoreEncounterAttack(roomId, accountId, actor.row.id, body.targetId, false)
      : undefined;
  if (!actor || !attack)
    return res.status(409).json({ error: "Choose your active Core Hero and an encounter target." });
  let message: ReturnType<typeof postRollMessage>;
  db.exec("BEGIN IMMEDIATE");
  try {
    moveCoreCover(roomId, actor.row.system, accountId, attack, body.actionTurn, body.level, [body.recipientId]);
    const name =
      body.recipientId === actor.row.id
        ? actor.row.name
        : one<{ name: string }>("SELECT name FROM characters WHERE id = ?", body.recipientId)?.name;
    const detail = `${name} · ${CORE_COVER_LABELS[body.level]} · ${body.level === "total" ? "Full Turn" : "Quick Action"}`;
    message = postRollMessage(
      roomId,
      accountId,
      role,
      "Combat Cover",
      { total: 0, detail, matchingPool: { label: CORE_COVER_LABELS[body.level] } },
      { private: false, invisible: false, broadcast: false }
    );
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof CoreCombatFeatError) return res.status(409).json({ error: error.message });
    throw error;
  }
  broadcastRoom(roomId, { type: "message", message });
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.json({ message, cover: coreCoverOptions(roomId, actor.row.system, accountId, actor.row.id) });
});

const matchingRollLifetimeSeconds = 180;
const automaticallyKeptNotice = `Automatically kept after ${matchingRollLifetimeSeconds} seconds`;
const matchingRolls = new Map<
  string,
  {
    token: string;
    expires: number;
    roomId: number;
    accountId: number;
    displayName: string;
    turn: "action" | "reaction";
    gamble: boolean;
    selfGamble: boolean;
    shootingGamble?: ShootingGamble;
    dangerous: boolean;
    manualDangerous: boolean;
    private: boolean;
    invisible: boolean;
    privateToRoller: boolean;
    sourceLabel?: string;
    gritHero?: { id: number; name: string };
    attack?: CoreEncounterAttack;
    coverTurn?: number;
    shotWeapon?: { index: number; label: string };
    chase?: CoreChaseRoll;
    treatment?: CoreTreatmentRoll;
    heroHealing?: CoreHeroHealingRoll;
    repair?: CoreRepairRoll;
    supportingId?: string;
    difficulty?: CoreDifficulty;
    pool: number[];
    result: MatchingPoolResult;
    moves: MatchingRollMove[];
    diceContinuation?: DiceContinuation;
    protectionRequest?: string;
    protectionReceived?: number;
  }
>();
type PendingRoll = NonNullable<ReturnType<typeof matchingRolls.get>>;

app.use("/api", privateRollCleanupRouter(matchingRolls));

function publishMatchingRoll(roll: PendingRoll, closedToken?: string) {
  const event = { type: "matching-rolls-changed", roomId: roll.roomId, closedToken };
  if (!roll.private) broadcastRoom(roll.roomId, event);
  else {
    sendToRoomAccount(roll.roomId, roll.accountId, event);
    if (!roll.privateToRoller) sendToRoomGms(roll.roomId, event);
  }
}

app.get("/api/rooms/:roomId/rolls/pending", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const accountId = req.account!.id;
  const role = roomRole(accountId, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const rolls: PendingMatchingResult[] = [];
  for (const roll of matchingRolls.values()) {
    if (
      roll.roomId !== roomId ||
      roll.expires <= Date.now() ||
      (roll.private && roll.accountId !== accountId && (roll.privateToRoller || role !== "gm"))
    )
      continue;
    rolls.push({
      ...roll.result,
      token: roll.token,
      accountId: roll.accountId,
      displayName: roll.displayName,
      turn: roll.turn,
      pool: roll.pool,
      expiresAt: roll.expires,
      gamble: roll.gamble,
      moves: roll.protectionRequest || roll.protectionReceived ? [] : roll.moves,
      assessment: roll.difficulty
        ? applyCoreProtection(assessCoreDifficulty(roll.result, roll.difficulty), roll.protectionReceived ?? 0)
        : undefined
    });
  }
  res.json({ rolls });
});

app.post("/api/rooms/:roomId/rolls/protection", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const accountId = req.account!.id;
  if (!roomRole(accountId, roomId)) return res.status(404).json({ error: "Room not found." });
  if (!roomHasFeature(roomId, "core-combat-rolls", true))
    return res.status(409).json({ error: "Automated combat rolls are off in this room." });
  const body = parse(z.object({ token: z.string().uuid(), request: z.boolean().optional() }).strict(), req.body, res);
  if (!body) return;
  const key = `${roomId}:${accountId}`;
  const roll = matchingRolls.get(key);
  if (!roll || roll.private || !roll.attack?.reactionRound || roll.token !== body.token || roll.expires <= Date.now())
    return res.status(409).json({ error: "The Reaction Roll is no longer available for protection." });
  const status = coreProtectionStatus(roomId, accountId, roll, matchingRolls);
  if (body.request && (!status.open || !status.unmet))
    return res
      .status(409)
      .json({ error: "Only a failed Reaction Roll in the current Reaction Turn can ask for protection." });
  if (body.request !== undefined && body.request !== status.requested) {
    const updated = { ...roll, protectionRequest: body.request ? randomUUID() : undefined };
    matchingRolls.set(key, updated);
    publishMatchingRoll(updated);
    broadcastRoom(roomId, { type: "encounters-updated" });
    return res.json({ ...status, requested: body.request });
  }
  res.json(status);
});

interface RecordedSide {
  characterId?: number;
  field?: string;
  use?: string;
  target: number;
  label: string;
  expression: string;
  rolls: number[];
  total: number;
  passed: boolean;
  position: "normal" | "advantage" | "disadvantage";
  pushResult?: { messageId: number; total: number; passed: boolean; condition: string };
}
interface RecordedCheck {
  first: RecordedSide;
  second?: RecordedSide;
  mode?: "active" | "open";
  review?: boolean;
}

function eligiblePushSide(side: RecordedSide | undefined, automaticFailure: number | undefined) {
  return Boolean(side?.characterId && !side.use && !side.passed && side.total !== automaticFailure && !side.pushResult);
}

function postRollMessage(
  roomId: number,
  accountId: number,
  role: "gm" | "player",
  label: string,
  result: {
    total: number;
    separateValues?: number[];
    detail: string;
    matchingPool?: { label: string };
    keptMatchingResult?: KeptMatchingResult;
  },
  options: {
    private: boolean;
    invisible: boolean;
    rollResult?: ReturnType<typeof resolveMercurial>;
    rollTarget?: string;
    draftRoll?: { key: string; index: number; option: number };
    mercurialSource?: ChatMessage["mercurialSource"];
    dccCast?: ChatMessage["dccCast"];
    outcomeLabel?: string;
    saveCheck?: RecordedCheck;
    pushSourceId?: number;
    privateRecipientId?: number;
    dicePair?: ChatMessage["dicePair"];
    rollClass?: ChatMessage["rollClass"];
    broadcast?: boolean;
  }
) {
  if (options.private) {
    const visibility = options.invisible ? "invisible" : "private";
    const message = recordPrivateRoll(
      roomId,
      accountId,
      label,
      { ...result, visibility, saveCheck: options.saveCheck, pushSourceId: options.pushSourceId },
      options.privateRecipientId
    );
    if (options.broadcast !== false) {
      if (!options.invisible) broadcastRoom(roomId, { type: "message", message: rollNotice(roomId, accountId) });
      if (role !== "gm") sendToRoomGms(roomId, { type: "message", message });
    }
    return message;
  }
  const text = `${label} → ${result.matchingPool?.label ?? result.separateValues?.join(", ") ?? result.total}${options.outcomeLabel ? ` · ${options.outcomeLabel}` : ""}`;
  const inserted = db
    .prepare(
      "INSERT INTO messages (room_id, account_id, kind, body, detail, matching_result_json, dcc_cast_json, mercurial_message_id, mercurial_effect_index, mercurial_option, mercurial_draft, mercurial_target, mercurial_result_json,save_check_json,push_source_id,roll_class,dice_pair_json) VALUES (?, ?, 'roll', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?,?,?)"
    )
    .run(
      roomId,
      accountId,
      text,
      result.detail,
      result.keptMatchingResult ? JSON.stringify(result.keptMatchingResult) : null,
      options.dccCast ? JSON.stringify(options.dccCast) : null,
      options.mercurialSource?.messageId ?? null,
      options.mercurialSource?.index ?? options.draftRoll?.index ?? null,
      options.mercurialSource?.option ?? options.draftRoll?.option ?? 0,
      options.draftRoll?.key ?? null,
      options.rollTarget ?? "",
      options.rollResult ? JSON.stringify(options.rollResult) : null,
      options.saveCheck ? JSON.stringify(options.saveCheck) : null,
      options.pushSourceId ?? null,
      options.rollClass ?? null,
      options.dicePair ? JSON.stringify(options.dicePair) : null
    );
  const row = one<Parameters<typeof publicMessage>[0]>(
    `SELECT m.id, m.room_id, m.account_id, a.username, m.kind, m.body, m.detail, m.roll_class, m.dice_pair_json, json_extract(m.save_check_json,'$.review') AS push_review, m.push_source_id, m.matching_result_json, m.dcc_attack_json, m.dcc_skill_json, m.dcc_cast_json, m.mercurial_message_id, m.mercurial_effect_index, m.mercurial_option, m.mercurial_target, json_extract(m.mercurial_result_json, '$.spellLost') AS siphon_loss, m.created_at
     FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
    Number(inserted.lastInsertRowid)
  )!;
  const message = publicMessage(row);
  if (options.broadcast !== false) broadcastRoom(roomId, { type: "message", message });
  return message;
}

app.post(
  "/api/rooms/:roomId/characters/:characterId/mercurial-effect",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const room = Number(req.params.roomId),
      account = req.account!.id,
      id = Number(req.params.characterId);
    const access = findAccessibleCharacter(account, room, id);
    if (!access || (access.row.owner_account_id !== account && access.row.owner_account_id !== null))
      return res.status(404).json({ error: "Caster unavailable." });
    const input = parse(
      z
        .object({
          spell: z.string().trim().min(1).max(200),
          index: z.number().int().nonnegative(),
          draftId: z
            .string()
            .regex(/^[a-f0-9]{32}$/)
            .optional(),
          sourceId: z.number().int().positive().optional(),
          option: z.number().int().nonnegative(),
          expectedEffect: z.string().max(200).optional(),
          targetBonus: z.number().int().min(-100).max(100).default(0),
          creature: z.string().trim().max(100).default(""),
          lacksSpell: z.boolean().default(false),
          expression: z
            .string()
            .regex(/^\d{0,2}d\d{1,3}([+-]\d{1,2})?$/)
            .default("1d6")
        })
        .strict(),
      req.body,
      res
    );
    if (!input) return;
    const sheet = characterSheet(access.row);
    const spells = Array.isArray(sheet.spells) ? sheet.spells : [];
    const slot = spells.findIndex((spell) => spellKey(String(spell?.title ?? spell)) === spellKey(input.spell));
    const known = spells[slot];
    const rules = systemOrThrow(access.row.system).dccAdvancement;
    if (!rules || !usesDccArcanePicker(sheet.class, rules) || !known)
      return res.status(400).json({ error: "Choose a known arcane spell." });
    const score = spellCastingStats(sheet, rules.modifiers, input.spell, known.text ?? "", rules).effects[input.index];
    const magic = spellSettings(rules.play);
    if (!magic || !mercurialActions(score, magic.actions)[input.option])
      return res.status(400).json({ error: "No such roll for this spell." });
    const markdown = rulesMarkdown(access.row.system, "player", roomSystemConfiguration(room)?.resolved.configuration);
    const text = mercurialEffect(markdown, score);
    if (!text) return res.status(422).json({ error: "Mercurial magic table unavailable." });
    const { rank } = spellCastingRules(markdown, input.spell, known.text, true, rules.arcaneSpells, rules.play);
    if (input.expectedEffect && text.split(".")[0] !== input.expectedEffect)
      return res.status(409).json({ error: "The spell’s mercurial effect has changed since this casting." });
    const draftRoll =
      input.draftId && !input.sourceId
        ? { key: JSON.stringify([id, input.spell, input.draftId]), index: input.index, option: input.option }
        : undefined;
    const target = mercurialNeedsTarget(score, magic.actions) ? (input.creature ?? "").toLowerCase() : "";
    if (mercurialNeedsTarget(score, magic.actions) && !target)
      return res.status(400).json({ error: "Enter the affected creature’s name." });
    const source = input.sourceId
      ? { messageId: input.sourceId, index: input.index, option: input.option, target }
      : undefined;
    type PriorRoll = { mercurial_result_json: string | null; detail: string };
    const prior = (option: number) =>
      source
        ? one<PriorRoll>(
            "SELECT mercurial_result_json, detail FROM messages WHERE mercurial_message_id=? AND mercurial_effect_index=? AND mercurial_option=? AND mercurial_target=?",
            source.messageId,
            input.index,
            option,
            target
          )
        : draftRoll &&
          one<PriorRoll>(
            "SELECT mercurial_result_json, detail FROM messages WHERE room_id=? AND account_id=? AND mercurial_draft=? AND mercurial_effect_index=? AND mercurial_option=? AND mercurial_target=? AND mercurial_result_json IS NOT NULL",
            room,
            account,
            draftRoll.key,
            input.index,
            option,
            target
          );
    const replay = () => {
      const row = prior(input.option);
      if (row)
        return draftRoll && row.mercurial_result_json
          ? { result: JSON.parse(row.mercurial_result_json), completed: true }
          : { completed: true };
    };
    let castSteps: string[] = [];
    if (source) {
      const origin = one<{ dcc_cast_json: string | null; body: string; detail: string | null }>(
        "SELECT dcc_cast_json, body, detail FROM messages WHERE id=? AND room_id=? AND account_id=? AND kind='roll'",
        source.messageId,
        room,
        account
      );
      const cast = origin?.dcc_cast_json ? (JSON.parse(origin.dcc_cast_json) as ChatMessage["dccCast"]) : undefined;
      const reminder = origin?.detail
        ?.split("\n")
        .find((line) => line.startsWith("Mercurial magic: "))
        ?.slice("Mercurial magic: ".length);
      const matches = cast
        ? cast.characterId === id && cast.spell === input.spell && cast.effects[input.index] === score
        : origin?.body.split(" → ")[0] === access.row.name + " casts " + input.spell;
      if (!matches || reminder?.split(" · ")[input.index]?.split(".")[0] !== text.split(".")[0])
        return res.status(409).json({ error: "This chat result does not match the spell." });
      castSteps = cast?.rolledSteps ?? [];
      if (castSteps.includes(mercurialStep(input.index, input.option, target))) return res.json({ completed: true });
    }
    const existing = replay();
    if (existing) return res.json(existing);
    if (score === magic.loss && input.option === 1) {
      const trigger = prior(0);
      if (
        !input.lacksSpell ||
        (!trigger && !castSteps.includes(mercurialStep(input.index, 0))) ||
        (trigger &&
          (trigger.mercurial_result_json
            ? JSON.parse(trigger.mercurial_result_json).spellLost === false
            : trigger.detail.endsWith("\nNo spell lost.")))
      )
        return res
          .status(409)
          .json({ error: "Damage requires triggered spell loss and a caster without an eligible spell." });
    }
    const stateKey = input.index + "-" + score;
    const state: MercurialState = known.mercurialState?.[stateKey] ?? {};
    if (score === magic.karma && state.karmaDue && state.karmaDue !== (input.option ? -1 : 1))
      return res.status(400).json({ error: "Reverse the previous karmic modifier on this casting." });
    if ((score === magic.dispel && state.dispelled) || (score === magic.persistentCondition && state.condition))
      return res.status(409).json({ error: "This effect has already been resolved for this spell." });
    try {
      const { rolls, result } = await withRoomDice(room, account, () => {
        const rolls: DiceResult[] = [];
        const result = resolveMercurial(
          score,
          input.option,
          text,
          rank,
          sheet,
          state,
          input.targetBonus ?? 0,
          input.expression ?? "1d6",
          (expr) => {
            const die = rollDice(expr);
            rolls.push(die);
            return die.total;
          },
          magic.actions
        );
        return { rolls, result };
      });
      if (maintenanceBlocked(req, res)) return;
      const repeated = replay();
      if (repeated) return res.json(repeated);
      const latest = findAccessibleCharacter(account, room, id);
      if (
        !latest ||
        latest.row.owner_account_id !== access.row.owner_account_id ||
        latest.row.sheet_json !== access.row.sheet_json
      )
        return res.status(409).json({ error: "The caster changed during the roll. Reopen the spell." });
      const label = input.spell + " · " + text.split(".")[0];
      const changed = JSON.stringify(result.next) !== JSON.stringify(state);
      db.exec("BEGIN IMMEDIATE");
      let message;
      try {
        const duplicate = replay();
        if (duplicate) {
          db.exec("COMMIT");
          return res.json(duplicate);
        }
        if (changed) {
          const savedSpells = spells.map((spell, i) =>
            i === slot ? { ...known, mercurialState: { ...known.mercurialState, [stateKey]: result.next } } : spell
          );
          db.prepare(
            "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f','now') WHERE id = ?"
          ).run(JSON.stringify({ ...JSON.parse(access.row.sheet_json), spells: savedSpells }), id);
        }
        message = postRollMessage(
          room,
          account,
          access.context.role,
          label,
          {
            total: rolls.at(-1)?.total ?? 0,
            detail: (target ? ["Target: " + input.creature, ...result.lines] : result.lines).join("\n")
          },
          {
            private: false,
            invisible: false,
            broadcast: false,
            rollTarget: target,
            rollResult: result,
            mercurialSource: source,
            draftRoll,
            outcomeLabel: "Mercurial magic"
          }
        );
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      broadcastRoom(room, { type: "message", message });
      if (changed) broadcastCharacterChange(access.row);
      res.json({ result, diceAnimations: rolls.flatMap((die) => presentDice(room, account, die, "room", label)) });
    } catch (error) {
      res.status(400).json({ error: (error as Error).message });
    }
  }
);

app.post(
  ["/api/rooms/:roomId/characters/:characterId/cast-spell", "/api/rooms/:roomId/characters/:characterId/cleric-spell"],
  requireAuth,
  async (req: AuthedRequest, res) => {
    const room = Number(req.params.roomId),
      account = req.account!.id,
      id = Number(req.params.characterId);
    const access = findAccessibleCharacter(account, room, id);
    if (!access || (access.row.owner_account_id !== account && access.row.owner_account_id !== null))
      return res.status(404).json({ error: "Caster unavailable." });
    const input = parse(
      z
        .object({
          spell: z.string().trim().min(1).max(200),
          sides: z.number().int().positive(),
          adjustment: z.number().int().min(-100).max(100),
          target: z.string().trim().min(1).max(160).optional(),
          reverse: z.boolean().default(false),
          draftId: z
            .string()
            .regex(/^[a-f0-9]{32}$/)
            .optional(),
          karmic: z.record(z.string().regex(/^\d+$/), z.number().int().min(-5).max(5)).optional(),
          burn: z
            .object({
              strength: z.number().int().min(0).max(100),
              agility: z.number().int().min(0).max(100),
              stamina: z.number().int().min(0).max(100)
            })
            .strict()
            .optional()
        })
        .strict(),
      req.body,
      res
    );
    if (!input) return;
    const sheet = characterSheet(access.row);
    const rules = systemOrThrow(access.row.system).dccAdvancement;
    const spells = Array.isArray(sheet.spells) ? sheet.spells : [];
    const index = spells.findIndex(
      (e) => spellKey(String(typeof e === "string" ? e : e?.title)) === spellKey(input.spell)
    );
    const known = spells[index];
    const arcane = usesDccArcanePicker(sheet.class, rules);
    if (!rules || (!arcane && !rules.classes[String(sheet.class)]?.rows.some((r) => r.divineSpells)) || index < 0)
      return res.status(400).json({ error: "Choose a known spell on a caster’s sheet." });
    const stats = spellCastingStats(sheet, rules.modifiers, input.spell, known?.text ?? "", rules);
    if (!arcane && !(stats.range >= 1 && stats.range <= (spellSettings(rules.play).criticalFace ?? 20)))
      return res.status(409).json({ error: "Correct the sheet’s disapproval range before casting." });
    const markdown = rulesMarkdown(access.row.system, "player", roomSystemConfiguration(room)?.resolved.configuration);
    const { forms, key, entry, rank, borrowed, borrowedPenalty, minimum } = spellCastingRules(
      markdown,
      input.spell,
      known?.text ?? "",
      arcane,
      rules.arcaneSpells,
      rules.play
    );
    if (input.reverse && !forms) return res.status(400).json({ error: "This spell has no reverse form." });
    const name =
      input.reverse && forms ? forms.find((value) => value && spellKey(value) !== spellKey(input.spell))! : input.spell;
    const burn = input.burn ?? { strength: 0, agility: 0, stamina: 0 };
    const points = burn.strength + burn.agility + burn.stamina;
    const patch: Record<string, unknown> = {};
    const casting = spellSettings(rules.play);
    const targets = casting?.targets[key];
    const selectedTarget = input.target ?? targets?.[0];
    if (targets && (!Array.isArray(targets) || !selectedTarget || !targets.includes(selectedTarget)))
      return res.status(400).json({ error: "Choose a listed spell target." });
    const karmicState = { ...known?.mercurialState };
    let karmicBonus = 0;
    for (const [i, score] of stats.effects.entries()) {
      if (score !== casting?.karma) continue;
      const key = i + "-" + score;
      const due = karmicState[key]?.karmaDue;
      const value = input.karmic?.[i] ?? 0;
      if (due && Math.sign(value) !== due)
        return res.status(400).json({ error: "Roll the required opposite karmic modifier before casting." });
      if (value) {
        karmicBonus += value;
        karmicState[key] = { ...karmicState[key], karmaDue: due ? 0 : -Math.sign(value) };
      }
    }
    for (const stat of ["strength", "agility", "stamina"] as const) {
      if (!burn[stat]) continue;
      const remaining = Number(sheet[stat]) - burn[stat];
      if (!arcane || !Number.isInteger(remaining) || remaining < 0)
        return res.status(400).json({ error: "Spellburn must come from available physical ability points." });
      patch[stat] = remaining;
      patch[stat + "Modifier"] = dccAbilityModifier(remaining, rules.modifiers) ?? rules.modifiers[0];
    }
    const cost = arcane && known?.lostForDay ? rank : 0;
    if (points < cost)
      return res.status(409).json({ error: "Spend the lost spell’s level in spellburn to cast it once." });
    const burnBonus = points - cost;
    const automaticCritical = burnBonus >= (casting?.burnCritical ?? 20);
    if (arcane && burnBonus < minimum)
      return res.status(400).json({ error: "This spell requires at least " + minimum + " spellburn." });
    const text = entry && [entry.overview, entry.effects].join("\n\n");
    if ((!text && !arcane) || (text && !spellResult(text, 1)))
      return res.status(422).json({ error: "No casting table was found for this spell in the installed rules." });
    const dice = rules.combat?.dice ?? clericDice;
    if (!dice.includes(input.sides)) return res.status(400).json({ error: "Choose an available die." });
    const sides = input.reverse
      ? dice[Math.max(0, Math.min(dice.length - 1, dice.indexOf(input.sides) + (casting?.reverseSteps ?? -1)))]
      : input.sides;
    const half = casting && stats.effects.includes(casting.splitDie) && sides % 2 === 0 ? sides / 2 : 0;
    const convertHalf = half === 2 || half === 15;
    const checkDice = half ? "2d" + half : "d" + sides;
    const die = automaticCritical
      ? undefined
      : await withRoomDice(room, account, () => rollDice(half ? "2d" + (convertHalf ? sides : half) : "1d" + sides));
    const natural =
      die && convertHalf
        ? die.rolls.reduce((sum, value) => sum + Math.ceil(value / 2), 0)
        : (die?.total ?? casting?.criticalFace ?? 20);
    const disapproval = !arcane && natural <= stats.range;
    const critical = natural === (casting?.criticalFace ?? 20) && !disapproval;
    const total =
      natural +
      stats.bonus +
      stats.luckySpell +
      burnBonus +
      input.adjustment +
      karmicBonus +
      borrowedPenalty +
      (critical ? stats.level : 0);
    const fumble = arcane && natural === (casting?.fumbleFace ?? 1);
    const score = disapproval || fumble ? 1 : arcane ? Math.max(2, total) : total;
    const row = text
      ? spellResult(text, score)
      : {
          band: String(Math.max(1, score)),
          text: "Consult the judge for this spell’s effect and availability."
        };
    if (!row) return res.status(422).json({ error: "The installed spell table has no result for this check." });
    let effect = row.text;
    if (targets && !/^Failure\./i.test(effect)) {
      effect = effect.split(/\n\s*\n/)[targets.indexOf(selectedTarget!)] ?? effect;
    }
    const outcomeText = effect.replace(/^\d+ (?:rounds?|turns?|hours?|days?)\s+/i, "");
    const lost =
      arcane &&
      (/^Lost\b/i.test(outcomeText) ||
        /this spell is lost/i.test(effect) ||
        (borrowed && (fumble || total <= (casting?.borrowedLossMax ?? 0))));
    const failed =
      lost ||
      fumble ||
      disapproval ||
      /^(?:Failure\b|The affinity fails)/i.test(outcomeText) ||
      row.band.startsWith("1-");
    const nextRange = Math.min(casting?.criticalFace ?? 20, stats.range + 1);
    const penalty = disapproval
      ? await withRoomDice(room, account, () => rollDice(natural + "d" + (casting?.disapprovalSides ?? 4)))
      : undefined;
    const parts = [
      `${checkDice} (${natural}), spell check ${stats.bonus}, ${stats.ability} ${stats.abilityModifier}${stats.luckySpell ? ", lucky spell " + stats.luckySpell : ""}${burnBonus ? ", spellburn " + burnBonus : ""}, adjustment ${input.adjustment + karmicBonus + borrowedPenalty}` +
        (critical ? `, critical +${stats.level}` : ""),
      `${row.band}: ${effect}`
    ];
    const fumbleSides = borrowed
      ? casting?.borrowedFumble.length
      : casting && effect.toLowerCase().includes(casting.fumbleTrigger.toLowerCase())
        ? casting.fumbleSides
        : undefined;
    // A two-entry table uses two equally sized halves of a physical d4.
    const fumbleDie =
      fumble && fumbleSides
        ? await withRoomDice(room, account, () => rollDice("1d" + (fumbleSides === 2 ? 4 : fumbleSides)))
        : undefined;
    if (maintenanceBlocked(req, res)) return;
    if (fumbleDie && casting) {
      const face = fumbleSides === 2 ? Math.ceil(fumbleDie.total / 2) : fumbleDie.total;
      const score = face + stats.luck;
      const consequence = borrowed ? casting.borrowedFumble[face - 1] : arcaneFumbleEffect(effect, score);
      if (consequence) {
        parts.push(
          "Fumble: " +
            (borrowed
              ? "d" + fumbleSides + " (" + face + ")"
              : "d" + fumbleSides + " (" + face + ") + Luck (" + stats.luck + ") = " + score) +
            " · " +
            consequence +
            "."
        );
        if (!borrowed && entry) {
          for (const heading of casting.fumbleHeadings) {
            const instructions = new RegExp(
              "^\\*\\*" + heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\*\\*\\s+([^\\n]+)",
              "im"
            ).exec(entry.effects);
            if (instructions && consequence.toLowerCase().includes(heading.toLowerCase()))
              parts.push(heading + ": " + instructions[1]);
          }
        }
      }
    }
    const mercurial = mercurialReminder(markdown, stats.effects);
    if (mercurial) parts.push("Mercurial magic: " + mercurial);
    if (points)
      parts.push(
        "Spellburn spent: " +
          Object.entries(burn)
            .filter(([, n]) => n)
            .map(([stat, n]) => n + " " + stat)
            .join(", ") +
          "." +
          (cost ? " " + cost + " spent to recast the lost spell." : "") +
          (automaticCritical ? " Treated as a natural " + (casting?.criticalFace ?? 20) + "." : "")
      );
    if (fumble && points && casting) parts.push(casting.failedBurn);
    if (borrowedPenalty)
      parts.push(
        "The adjustment includes " +
          borrowedPenalty +
          " for using a " +
          casting?.books.divine +
          " table of a different spell level."
      );
    if (lost && !known?.lostForDay) {
      patch.spells = spells.map((e, i) =>
        i !== index ? e : { ...(typeof e === "string" ? { title: e, text: "" } : e), lostForDay: true }
      );
      parts.push("Marked lost on the spell sheet.");
    }
    if (input.karmic && casting && stats.effects.includes(casting.karma)) {
      const updated = Array.isArray(patch.spells) ? patch.spells : spells;
      patch.spells = updated.map((spell, i) => (i === index ? { ...spell, mercurialState: karmicState } : spell));
      parts.push("Karmic modifier included in adjustment: " + karmicBonus + ".");
    }
    if (forms && spellKey(name) !== key) parts.push(`Apply the reversed effect of ${forms[0]}.`);
    if (penalty) {
      const score = penalty.total - stats.luck;
      const table = markdown
        .split(/^#### Table 5-7: Disapproval\s*$/im)[1]
        ?.replace(/^### Magic · page \d+\s*$|^#### Table 5-7: Disapproval, continued\s*$/gim, "");
      const consequence = table ? spellResult(table, score) : undefined;
      parts.push(
        `Disapproval: ${natural}d${casting?.disapprovalSides ?? 4} (${penalty.total}) minus Luck modifier (${stats.luck}) = ${score}. ${consequence?.text ?? "Consult Table 5-7."}`
      );
    }
    if (!arcane && failed) patch.disapprovalRange = "1–" + nextRange;
    if (!arcane && failed) parts.push(`Disapproval range now 1–${nextRange}.`);
    const latest = findAccessibleCharacter(account, room, id);
    if (
      !latest ||
      latest.row.owner_account_id !== access.row.owner_account_id ||
      latest.row.sheet_json !== access.row.sheet_json
    )
      return res.status(409).json({ error: "The caster changed during the roll. Review the sheet and roll again." });
    const label = `${access.row.name} casts ${name}${targets ? " (" + selectedTarget + ")" : ""}`;
    db.exec("BEGIN IMMEDIATE");
    let message;
    try {
      if (Object.keys(patch).length)
        db.prepare(
          "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f','now') WHERE id = ?"
        ).run(JSON.stringify({ ...JSON.parse(access.row.sheet_json), ...patch }), id);
      const draftKey = JSON.stringify([id, input.spell, input.draftId]);
      const draftRows = input.draftId
        ? db
            .prepare(
              "SELECT mercurial_effect_index, mercurial_option, mercurial_target, detail, json_extract(mercurial_result_json, '$.spellLost') AS loss FROM messages WHERE room_id=? AND account_id=? AND mercurial_draft=? AND mercurial_message_id IS NULL"
            )
            .all(room, account, draftKey)
        : [];
      const rolledSteps = draftRows.flatMap((row) => {
        const index = Number(row.mercurial_effect_index);
        const step = mercurialStep(index, Number(row.mercurial_option), String(row.mercurial_target));
        return casting &&
          stats.effects[index] === casting.loss &&
          (row.loss === 0 || (row.loss == null && String(row.detail).endsWith("\nNo spell lost.")))
          ? [step, mercurialStep(index, 1)]
          : [step];
      });
      message = postRollMessage(
        room,
        account,
        access.context.role,
        label,
        { total, detail: parts.join("\n") },
        {
          private: false,
          invisible: false,
          broadcast: false,
          dccCast: mercurial
            ? {
                characterId: id,
                spell: input.spell,
                effects: stats.effects,
                ...(rolledSteps.length ? { rolledSteps } : {})
              }
            : undefined,
          outcomeLabel: disapproval
            ? "Divine disapproval"
            : !entry && !fumble
              ? "Judge resolves"
              : failed
                ? "Failure"
                : critical
                  ? "Critical success"
                  : "Success"
        }
      );
      if (draftRows.length)
        db.prepare(
          "UPDATE messages SET mercurial_message_id=? WHERE room_id=? AND account_id=? AND mercurial_draft=? AND mercurial_message_id IS NULL AND mercurial_result_json IS NOT NULL"
        ).run(message.id, room, account, draftKey);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    broadcastRoom(room, { type: "message", message });
    if (Object.keys(patch).length) broadcastCharacterChange(access.row);
    if (die) presentDice(room, account, die, "room", label);
    if (fumbleDie) presentDice(room, account, fumbleDie, "room", "Arcane fumble");
    if (penalty) presentDice(room, account, penalty, "room", "Divine disapproval");
    res.json({ message });
  }
);

const keepMatchingSchema = z
  .object({
    token: z.string().uuid(),
    difficulty: z.enum(CORE_DIFFICULTIES).optional(),
    applyGamble: z.boolean().optional(),
    applyShootingGamble: z.boolean().optional(),
    applyDanger: z.boolean().optional(),
    damageControl: z.number().int().min(0).max(18).optional(),
    applyAttack: z.boolean().optional(),
    attackHitLimit: z.number().int().min(1).max(27).optional(),
    combo: z.number().int().min(1).max(6).optional(),
    punchReload: z.boolean().optional(),
    coverMove: z
      .object({ level: z.enum(CORE_COVER_LEVELS), recipients: z.array(z.number().int().positive()).min(1).max(2) })
      .strict()
      .optional(),
    supportingLoss: z.boolean().optional(),
    protect: z
      .array(z.object({ id: z.string().uuid(), count: z.number().int().min(1).max(2) }).strict())
      .max(27)
      .optional(),
    rollerId: z.number().int().positive().optional(),
    useDefaults: z.boolean().optional()
  })
  .strict();

app.post("/api/rooms/:roomId/rolls/keep", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const callerId = req.account!.id;
  const callerRole = roomRole(callerId, roomId);
  if (!callerRole) return res.status(404).json({ error: "Room not found." });
  const body = parse(keepMatchingSchema, req.body, res);
  if (!body) return;
  const accountId = body.rollerId ?? callerId;
  if (accountId !== callerId && callerRole !== "gm")
    return res.status(403).json({ error: "Only the roller or Director can keep this result." });
  const role = roomRole(accountId, roomId);
  if (!role) return res.status(404).json({ error: "Roller not found." });
  if (accountId !== callerId && matchingRolls.get(`${roomId}:${accountId}`)?.privateToRoller)
    return res.status(409).json({ error: "This roll is no longer available to keep." });
  const result = keepMatchingRoll(roomId, accountId, role, body);
  res.status(result.status).json(result.body);
});

function keepMatchingRoll(
  roomId: number,
  accountId: number,
  role: "player" | "gm",
  body: z.infer<typeof keepMatchingSchema>,
  automatic = false
) {
  const key = `${roomId}:${accountId}`;
  const pending = matchingRolls.get(key);
  if (!pending || pending.token !== body.token || (!automatic && pending.expires <= Date.now()))
    return { status: 409, body: { error: "This roll is no longer available to keep." } } as const;
  let roll = pending;
  if (pending.attack && !roomHasFeature(roomId, "core-combat-rolls", true)) {
    // Keep the dice and their original difficulty when the Director switches to manual combat mid-roll.
    roll = {
      ...pending,
      attack: undefined,
      dangerous: pending.manualDangerous,
      shootingGamble: undefined,
      protectionRequest: undefined
    };
    body = {
      ...body,
      applyAttack: false,
      applyDanger: pending.manualDangerous && body.applyDanger,
      damageControl: pending.manualDangerous ? body.damageControl : undefined,
      applyShootingGamble: false,
      attackHitLimit: undefined,
      combo: undefined,
      coverMove: undefined,
      protect: undefined,
      punchReload: undefined
    };
  }
  if (roll.invisible && role !== "gm")
    return { status: 403, body: { error: "Invisible rolls are reserved for the GM." } } as const;
  if ((roll.chase || roll.treatment || roll.heroHealing || roll.repair || roll.supportingId) && body.difficulty)
    return { status: 400, body: { error: "The workflow sets this roll’s difficulty." } } as const;
  if ((body.applyAttack && !roll.attack) || ((body.attackHitLimit !== undefined || body.combo) && !body.applyAttack))
    return { status: 400, body: { error: "Keep an encounter attack to apply hits to its target." } } as const;
  if (roll.difficulty && body.difficulty && body.difficulty !== roll.difficulty)
    return { status: 400, body: { error: "The disclosed difficulty cannot change during a roll." } } as const;
  const difficulty = roll.difficulty ?? body.difficulty;
  const baseAssessment = difficulty ? assessCoreDifficulty(roll.result, difficulty) : undefined;
  const assessment = baseAssessment ? applyCoreProtection(baseAssessment, roll.protectionReceived ?? 0) : undefined;
  if (body.useDefaults && !roll.private) {
    const gambleLoss = Boolean(roll.selfGamble && roll.gritHero && roll.result.snakeEyes);
    body = {
      ...body,
      applyGamble: gambleLoss,
      applyShootingGamble: Boolean(
        roll.result.snakeEyes &&
        (roll.shootingGamble?.melee.length || (gambleLoss && roll.shootingGamble?.nearby.length))
      ),
      applyDanger: Boolean(roll.dangerous && roll.gritHero && assessment && assessCoreDanger(assessment).grit),
      applyAttack: Boolean(
        roll.attack && !roll.attack.reactionDifficulty && !roll.result.successes.some(({ count }) => count >= 6)
      )
    };
  }
  if (body.supportingLoss && (!roll.supportingId || !assessment || assessment.met === assessment.required))
    return {
      status: 400,
      body: { error: "Supporting Character Grit loss requires a failed Attribute roll." }
    } as const;
  const reaction = Boolean(roll.attack?.reactionDifficulty);
  if (body.coverMove && (!roll.attack || roll.coverTurn === undefined || reaction))
    return {
      status: 400,
      body: { error: "Spend extra successes from a linked Action Roll to move into cover." }
    } as const;
  if (body.punchReload && (!reaction || !assessment || assessment.met >= assessment.required))
    return { status: 400, body: { error: "Punch Reload requires a failed enemy Reaction Roll." } } as const;
  const counterattackValue = reaction && baseAssessment ? coreCounterattackValue(baseAssessment) : undefined;
  if (body.applyAttack && counterattackValue === 0)
    return {
      status: 400,
      body: { error: "Counterattacks require a successful defense and remaining successes." }
    } as const;
  const danger = roll.dangerous && assessment ? assessCoreDanger(assessment) : undefined;
  const damageControl = body.damageControl ?? 0;
  if (damageControl > (danger?.maxDamageControl ?? 0))
    return {
      status: 400,
      body: { error: "This result does not have enough smaller successes for that Damage Control." }
    } as const;
  const dangerLoss = danger?.grit === "all-remaining" ? danger.grit : (danger?.grit ?? 0) - damageControl;
  const snakeEyes = roll.gamble ? roll.result.snakeEyes : 0;
  const applyGamble = body.applyGamble || Boolean(roll.chase && roll.gamble);
  const applyDanger = body.applyDanger || Boolean(roll.chase && danger);
  if ((applyGamble && (!roll.selfGamble || !roll.gritHero)) || (applyDanger && (!danger || !roll.gritHero)))
    return {
      status: 400,
      body: { error: "This roll has no applicable loss for a Core Hero’s standard Grit track." }
    } as const;
  if (
    body.applyShootingGamble &&
    (!roll.shootingGamble ||
      !roll.attack ||
      !snakeEyes ||
      (!roll.shootingGamble.melee.length && !(applyGamble && roll.shootingGamble.nearby.length)))
  )
    return { status: 400, body: { error: "This roll has no applicable shooting Gamble loss for allies." } } as const;
  const applyLoss = (applyGamble && snakeEyes > 0) || (applyDanger && dangerLoss !== 0);
  const character = applyLoss ? activeCoreRollCharacter(roomId, accountId) : null;
  const tracks = character && coreGritFields(character);
  if (applyLoss && (!character || !tracks || character.row.id !== roll.gritHero?.id))
    return {
      status: 409,
      body: { error: "The active Hero or Grit rules changed. Keep the result without applying Grit here." }
    } as const;
  let loss: ReturnType<typeof coreGritLoss> | undefined;
  if (character && tracks) {
    const grit = character.sheet[tracks.grit.key] ?? tracks.grit.defaultValue;
    const adrenaline = character.sheet[tracks.adrenaline.key] ?? tracks.adrenaline.defaultValue;
    if (
      typeof grit !== "number" ||
      !Number.isInteger(grit) ||
      grit < 0 ||
      grit > 12 ||
      typeof adrenaline !== "number" ||
      !Number.isInteger(adrenaline) ||
      adrenaline < 0 ||
      adrenaline > 6
    )
      return {
        status: 409,
        body: { error: "Correct the Hero’s Grit and Adrenaline before applying this loss." }
      } as const;
    const dangerousGrit = applyDanger ? (dangerLoss === "all-remaining" ? Math.max(1, 12 - grit) : dangerLoss) : 0;
    loss = coreGritLoss(grit, adrenaline, dangerousGrit + (applyGamble ? snakeEyes : 0));
  }
  let protection: ReturnType<typeof planCoreProtection> | undefined;
  const keepNotes = () =>
    [
      roll.supportingId ? roll.sourceLabel : undefined,
      roll.protectionReceived
        ? `Protection covered ${roll.protectionReceived} ${roll.protectionReceived === 1 ? "requirement" : "requirements"}`
        : undefined,
      danger
        ? `Dangerous Roll: ${dangerLoss === "all-remaining" ? "lose all remaining Grit" : `${dangerLoss} Grit loss`}`
        : undefined,
      roll.dangerous && !danger ? "Dangerous Roll: difficulty undisclosed" : undefined,
      damageControl ? `Damage Control prevented ${damageControl} Grit loss` : undefined,
      loss && loss.after > loss.before ? `${roll.gritHero!.name} marked ${loss.after - loss.before} Grit` : undefined,
      loss?.crossedBadBox ? "Bad Box: Director assigns a Condition" : undefined,
      loss?.crossedHotBox ? `Hot Box: gained ${loss.adrenalineGained} Adrenaline` : undefined,
      loss?.rouletteRequired ? `${roll.gritHero!.name} had no Grit remaining: resolve Death Roulette` : undefined
    ]
      .filter(Boolean)
      .join(" · ");
  let message: ReturnType<typeof postRollMessage>;
  let attackResult: ReturnType<typeof applyCoreEncounterAttack>;
  let attackRemaining: number | undefined;
  let chaseResult: ReturnType<typeof keepChaseRoll> | undefined;
  let treatmentResult: string | undefined;
  let heroHealingResult: ReturnType<typeof keepCoreHeroHealing> | undefined;
  let repairResult: ReturnType<typeof keepCoreRepair> | undefined;
  let supportingNote: string | undefined;
  let affectedByShooting: ReturnType<typeof applyShootingGrit> | undefined;
  let coverCost = 0;
  let featHero: ActiveCoreRollCharacter["row"] | undefined;
  let missedShot = false;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (body.protect?.length) {
      protection = planCoreProtection(roomId, accountId, roll, matchingRolls, body.protect);
      if (body.applyAttack && (counterattackValue ?? 0) <= protection.cost)
        throw new CoreProtectionError("Protecting those Heroes leaves no successes for a counterattack.");
    }
    if (
      roll.attack?.reactionDifficulty &&
      (body.applyDanger || body.applyAttack || body.punchReload) &&
      !currentCoreReaction(roomId, accountId, roll.attack)
    ) {
      db.exec("ROLLBACK");
      return {
        status: 409,
        body: { error: "The encounter changed. Keep the result without applying the Reaction Roll effects here." }
      } as const;
    }
    if (character && loss && loss.after !== loss.before) {
      character.sheet.gritLost = loss.after;
      if (loss.adrenalineGained) character.sheet.adrenaline = loss.adrenalineAfter;
      const updated = db
        .prepare(
          "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ? AND sheet_json = ?"
        )
        .run(JSON.stringify(character.sheet), character.row.id, character.row.sheet_json);
      if (!updated.changes) {
        db.exec("ROLLBACK");
        return { status: 409, body: { error: "The Hero’s sheet changed. Review the result and try again." } } as const;
      }
    }
    if (body.applyShootingGamble && roll.attack && roll.shootingGamble) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId)!;
      const blastLoss = applyGamble && loss ? Math.min(snakeEyes, loss.after - loss.before) : 0;
      affectedByShooting = applyShootingGrit(
        roomId,
        room.system,
        accountId,
        roll.attack,
        roll.shootingGamble,
        snakeEyes,
        blastLoss
      );
    }
    if (body.coverMove && roll.attack && roll.coverTurn !== undefined) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId)!;
      const check = assessCoreDifficulty(
        roll.result,
        body.applyAttack ? roll.attack.defense : (difficulty ?? roll.attack.defense)
      );
      coverCost = moveCoreCover(
        roomId,
        room.system,
        accountId,
        roll.attack,
        roll.coverTurn,
        body.coverMove.level,
        body.coverMove.recipients,
        !check.jackpot && check.met === check.required ? check.remainingValue : 0
      );
    }
    if (body.applyAttack && roll.attack) {
      const budget =
        counterattackValue === undefined
          ? coreSuccessValue(roll.result) - coverCost
          : counterattackValue - (protection?.cost ?? 0);
      attackResult = applyCoreEncounterAttack(
        roomId,
        accountId,
        roll.attack,
        roll.result,
        body.attackHitLimit ?? 27,
        budget,
        body.combo
      );
      if (!attackResult) {
        db.exec("ROLLBACK");
        return {
          status: 409,
          body: { error: "The attack’s Hero or target changed. Keep the result without applying the encounter attack." }
        } as const;
      }
      if (!attackResult.jackpot) attackRemaining = budget - attackResult.hits * coreDifficultyCost(roll.attack.defense);
    }
    if ((body.combo || body.punchReload) && roll.attack) {
      const actor = activeCoreRollCharacter(roomId, accountId);
      if (
        !actor ||
        actor.row.id !== roll.attack.heroId ||
        actor.sheet["left-for-dead"] === true ||
        (body.combo && !hasCoreHeroFeat(actor.sheet, "combo")) ||
        (body.punchReload && !hasCoreHeroFeat(actor.sheet, "punch-reload"))
      )
        throw new CoreCombatFeatError("The active Hero cannot use this combat Feat.");
      const adrenaline = coreRollAdrenaline(actor);
      if (adrenaline === undefined || (body.combo ?? 0) > adrenaline || (body.punchReload && adrenaline === 6))
        throw new CoreCombatFeatError("The Hero’s current Adrenaline does not allow this combat Feat.");
      if (body.punchReload) recordCorePunchReload(roll.attack);
      const change = Number(Boolean(body.punchReload)) - (attackResult?.combo ?? 0);
      if (change) {
        actor.sheet.adrenaline = adrenaline + change;
        db.prepare(
          "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
        ).run(JSON.stringify(actor.sheet), actor.row.id);
        featHero = actor.row;
      }
    }
    if (roll.shotWeapon && roll.attack) {
      const missed = coreEncounterShotMissed(roomId, accountId, roll.attack, roll.result);
      if (missed === undefined) throw new CoreCombatFeatError("The target changed before the shot was kept.");
      if (missed) {
        const actor = activeCoreRollCharacter(roomId, accountId);
        if (!actor || actor.row.id !== roll.attack.heroId)
          throw new CoreCombatFeatError("The active Hero changed before the shot was kept.");
        const weapon = coreCarriedWeapons(roomId, actor.rules.sheetDefinition, actor.sheet).find(
          ({ index, label }) => index === roll.shotWeapon?.index && label === roll.shotWeapon.label
        );
        if (!weapon || !("loaded" in weapon.ammo) || !weapon.ammo.loaded)
          throw new CoreCombatFeatError("The weapon or loaded mag changed before the shot was kept.");
        spendCoreWeaponAmmo(actor.sheet, weapon);
        db.prepare(
          "UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
        ).run(JSON.stringify(actor.sheet), actor.row.id);
        featHero = actor.row;
        missedShot = true;
      }
    }
    if (roll.chase) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
      if (!room || !isCoreCombatRoom(roomId, room.system))
        throw new ChaseError("The room no longer uses Core Chase rules.");
      chaseResult = keepChaseRoll(roomId, room.system, accountId, roll.chase, roll.result);
    }
    if (roll.treatment) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
      if (!room || !isCoreCombatRoom(roomId, room.system))
        throw new TimeOutError("The room no longer uses Core Time-Out rules.");
      treatmentResult = keepCoreTreatment(roomId, room.system, accountId, roll.treatment, roll.result);
    }
    if (roll.heroHealing) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
      if (!room || !isCoreCombatRoom(roomId, room.system))
        throw new TimeOutError("The room no longer uses Core Time-Out rules.");
      heroHealingResult = keepCoreHeroHealing(roomId, room.system, accountId, roll.heroHealing, roll.result);
    }
    if (roll.repair) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
      if (!room || !isCoreCombatRoom(roomId, room.system))
        throw new TimeOutError("The room no longer uses Core Time-Out rules.");
      repairResult = keepCoreRepair(roomId, room.system, accountId, roll.repair, roll.result);
    }
    if (roll.supportingId) {
      const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
      const source = coreSupportingRollSource(roomId, roll.supportingId);
      if (
        role !== "gm" ||
        !room ||
        !isCoreCombatRoom(roomId, room.system) ||
        !source ||
        (!source.introduced && !roll.private)
      )
        throw new SupportingError("This Supporting Character roll is no longer available.");
      if (body.supportingLoss)
        supportingNote = applyCoreSupporting(roomId, room.system, accountId, true, {
          type: "lose-grit",
          id: source.id,
          revision: readCoreMission(roomId).revision
        }).note;
    }
    const attackNote = roll.attack
      ? ` · ${
          reaction
            ? body.applyAttack
              ? "Counterattack recorded against"
              : "Reaction to"
            : attackResult?.jackpot
              ? "Jackpot against"
              : body.applyAttack
                ? "Attack recorded against"
                : "Attack for table resolution against"
        } ${roll.attack.targetName}`
      : "";
    const unspent = attackRemaining ?? (assessment && assessment.remainingValue - (protection?.cost ?? 0) - coverCost);
    const remaining =
      unspent === undefined || roll.repair ? undefined : coreSuccessValueLabel(Math.max(0, unspent - damageControl));
    const notes = (
      keepNotes() +
      attackNote +
      (chaseResult ? ` · ${chaseResult.detail}` : "") +
      (attackResult?.combo
        ? ` · Combo spent ${attackResult.combo} Adrenaline for ${attackResult.combo} extra Grit`
        : "") +
      (body.punchReload ? " · Punch Reload gained 1 Adrenaline" : "") +
      (missedShot ? " · Missed shot used the loaded mag" : "") +
      (affectedByShooting?.length
        ? ` · Shooting Gamble · ${affectedByShooting
            .map(
              ({ row, loss: allyLoss }) =>
                `${row.name} ${allyLoss.rouletteRequired ? "had no Grit remaining, resolve Death Roulette" : `marked ${allyLoss.after - allyLoss.before} Grit`}` +
                `${allyLoss.crossedBadBox ? " (Bad Box)" : ""}${allyLoss.crossedHotBox ? ` (Hot Box, +${allyLoss.adrenalineGained} Adrenaline)` : ""}`
            )
            .join(" · ")}`
        : "") +
      (body.coverMove
        ? ` · Extra successes spent ${body.coverMove.level === "none" ? "to leave cover" : `on ${CORE_COVER_LABELS[body.coverMove.level]}`}`
        : "") +
      (treatmentResult ? ` · ${treatmentResult}` : "") +
      (heroHealingResult ? ` · ${heroHealingResult.note}` : "") +
      (repairResult ? ` · ${repairResult.note}` : "") +
      (supportingNote ? ` · ${supportingNote}` : "") +
      (protection
        ? ` · Protected ${protection.grants.map(({ option, count }) => `${option.name} (${count})`).join(", ")}`
        : "")
    ).replace(/^ · /, "");
    message = postRollMessage(
      roomId,
      accountId,
      role,
      "Kept roll",
      {
        total: 0,
        detail: [
          automatic ? automaticallyKeptNotice : undefined,
          difficulty ? `Difficulty: ${coreDifficultyLabel(difficulty)}` : undefined,
          roll.result.label,
          remaining?.length
            ? `${attackResult || assessment?.met || damageControl ? "Remaining" : "Smaller successes"}: ${remaining.join(" + ")}`
            : undefined,
          roll.gamble ? `Gamble: ${snakeEyes} Snake Eyes` : undefined,
          notes
        ]
          .filter(Boolean)
          .join(" · "),
        matchingPool: { label: assessment?.label ?? roll.result.label },
        keptMatchingResult: {
          ...roll.result,
          pool: roll.pool,
          turn: roll.turn,
          gamble: roll.gamble,
          automatic,
          assessment,
          remaining,
          notes
        }
      },
      { ...roll, broadcast: false }
    );
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof ChaseError) return { status: error.status, body: { error: error.message } } as const;
    if (error instanceof TimeOutError || error instanceof SupportingError)
      return { status: error.status, body: { error: error.message } } as const;
    if (error instanceof CoreProtectionError || error instanceof CoreCombatFeatError)
      return { status: 409, body: { error: error.message } } as const;
    throw error;
  }
  matchingRolls.delete(key);
  publishMatchingRoll(roll, roll.token);
  for (const grant of protection?.grants ?? []) {
    const target = matchingRolls.get(grant.key)!;
    const updated = { ...target, protectionReceived: (target.protectionReceived ?? 0) + grant.count };
    matchingRolls.set(grant.key, updated);
    publishMatchingRoll(updated);
  }
  if (!roll.private) broadcastRoom(roomId, { type: "message", message });
  else {
    sendToRoomAccount(roomId, accountId, { type: "message", message });
    if (!roll.privateToRoller) sendToRoomGms(roomId, { type: "message", message });
  }
  if (featHero) broadcastCharacterChange(featHero);
  else if (character && loss && loss.after !== loss.before) broadcastCharacterChange(character.row);
  for (const { row, loss: allyLoss } of affectedByShooting ?? []) {
    if (allyLoss.after !== allyLoss.before) broadcastCharacterChange(row);
  }
  if (attackResult?.lost || protection || roll.protectionRequest || coverCost)
    broadcastRoom(roomId, { type: "encounters-updated" });
  if (chaseResult) {
    for (const row of chaseResult.affected) broadcastCharacterChange(row);
    broadcastRoom(roomId, { type: "group-updated" });
  }
  if (repairResult?.owner) broadcastCharacterChange(repairResult.owner);
  if (heroHealingResult?.affected) broadcastCharacterChange(heroHealingResult.affected);
  if (treatmentResult || heroHealingResult || repairResult || body.supportingLoss)
    broadcastRoom(roomId, { type: "group-updated" });
  return {
    status: 200,
    body: { message, assessment, loss, attack: role === "gm" ? attackResult : undefined }
  } as const;
}

function autoKeepMatchingRoll(key: string, token: string) {
  const roll = matchingRolls.get(key);
  if (!roll || roll.token !== token) return;
  const { roomId, accountId } = roll;
  const role = roomRole(accountId, roomId);
  try {
    if (!role) return;
    const applied = keepMatchingRoll(roomId, accountId, role, { token, useDefaults: true }, true);
    if (applied.status < 400) return;
    const kept = keepMatchingRoll(roomId, accountId, role, { token }, true);
    if (kept.status < 400) return;
    // A stale workflow can refuse its effects. Keep the dice result in chat regardless.
    const baseAssessment = roll.difficulty ? assessCoreDifficulty(roll.result, roll.difficulty) : undefined;
    const assessment = baseAssessment ? applyCoreProtection(baseAssessment, roll.protectionReceived ?? 0) : undefined;
    const notes = "error" in kept.body ? kept.body.error : undefined;
    const message = postRollMessage(
      roomId,
      accountId,
      role,
      "Kept roll",
      {
        total: 0,
        matchingPool: roll.result,
        detail: `${automaticallyKeptNotice} · ${notes ?? roll.result.label}`,
        keptMatchingResult: {
          ...roll.result,
          pool: roll.pool,
          turn: roll.turn,
          gamble: roll.gamble,
          automatic: true,
          assessment,
          remaining: assessment?.remaining,
          notes
        }
      },
      { ...roll, broadcast: false }
    );
    if (!roll.private) broadcastRoom(roomId, { type: "message", message });
    else {
      sendToRoomAccount(roomId, accountId, { type: "message", message });
      if (!roll.privateToRoller) sendToRoomGms(roomId, { type: "message", message });
    }
  } catch (error) {
    logger.error("Could not automatically keep roll", { roomId, accountId, error: String(error) });
  } finally {
    if (matchingRolls.get(key)?.token === token) {
      matchingRolls.delete(key);
      publishMatchingRoll(roll, token);
    }
  }
}

const sheetRollSource = z
  .object({
    characterId: z.number().int().positive(),
    field: z.string().min(1).max(120),
    use: z.string().min(1).max(120).optional()
  })
  .strict();
app.post("/api/rooms/:roomId/rolls", requireAuth, async (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const callerId = req.account!.id;
  const callerRole = roomRole(callerId, roomId);
  if (!callerRole) return res.status(404).json({ error: "Room not found." });
  const body = parse(
    z.object({
      expression: z.string().min(1).max(24).optional(),
      sheetRoll: z
        .object({ id: z.string().max(40), characterId: z.number().int().positive() })
        .strict()
        .optional(),
      crewCharacterId: z.number().int().positive().optional(),
      crewApproach: z.enum(["emotions", "swords"]).optional(),
      resultMode: z.enum(["separate", "kh1", "kl1", "dh1", "dl1"]).optional(),
      customDie: z
        .string()
        .regex(/^[a-z][a-z0-9-]{0,31}$/)
        .optional(),
      count: z.number().int().min(1).max(20).optional(),
      private: z.boolean().default(false),
      /** Stricter than private: the room is not even told a roll happened. */
      invisible: z.boolean().default(false),
      matchingPool: z
        .object({
          turn: z.enum(["action", "reaction"]),
          gamble: z.boolean().default(false),
          dangerous: z.boolean().optional(),
          targetId: z.number().int().positive().optional(),
          shootingRisk: z
            .object({
              melee: z.array(z.number().int().positive()).max(32),
              nearby: z.array(z.number().int().positive()).max(32)
            })
            .strict()
            .optional(),
          chaseId: z.string().uuid().optional(),
          chaseActionTurn: z.number().int().positive().optional(),
          chaseSpecialId: z.string().uuid().optional(),
          treatment: z.object({ sceneId: z.string().uuid(), targetId: z.string().uuid() }).strict().optional(),
          heroHealing: z
            .object({
              sceneId: z.string().uuid(),
              targetId: z.number().int().positive(),
              condition: z.string().min(1).max(80)
            })
            .strict()
            .optional(),
          repair: z
            .object({
              sceneId: z.string().uuid(),
              target: z.union([
                z.object({ kind: z.enum(["shared", "personal"]), id: z.number().int().positive() }).strict(),
                z.object({ kind: z.literal("object"), id: z.string().uuid() }).strict()
              ])
            })
            .strict()
            .optional(),
          supporting: z
            .object({ id: z.string().uuid(), attribute: z.enum(CORE_SUPPORT_ATTRIBUTES) })
            .strict()
            .optional(),
          difficulty: z.enum(CORE_DIFFICULTIES).optional(),
          hero: z
            .object({
              id: z.number().int().positive(),
              attribute: z.string().min(1).max(32),
              skill: z.string().min(1).max(32),
              modifier: z.number().int().min(-20).max(20),
              reckless: z.boolean(),
              jamWeapon: z
                .object({
                  index: z.number().int().nonnegative(),
                  label: z.string().min(1),
                  requestId: z.string().uuid()
                })
                .strict()
                .optional(),
              shot: z
                .object({
                  index: z.number().int().nonnegative(),
                  label: z.string().min(1),
                  requestId: z.string().uuid(),
                  range: z.enum(CORE_COMBAT_RANGES).optional(),
                  carefree: z.enum(CORE_CAREFREE_WEAPONS).optional(),
                  fullAutoRange: z.enum(CORE_COMBAT_RANGES).optional(),
                  second: z
                    .object({ index: z.number().int().nonnegative(), label: z.string().min(1) })
                    .strict()
                    .optional()
                })
                .strict()
                .optional(),
              coveringFire: z
                .object({
                  index: z.number().int().nonnegative(),
                  label: z.string().min(1),
                  requestId: z.string().uuid(),
                  range: z.enum(CORE_COMBAT_RANGES),
                  carefree: z.boolean().optional()
                })
                .strict()
                .optional(),
              aimWeapon: z
                .object({
                  index: z.number().int().nonnegative(),
                  label: z.string().min(1),
                  requestId: z.string().uuid()
                })
                .strict()
                .optional(),
              reactionRequestId: z.string().uuid().optional(),
              sacrifice: z
                .object({
                  index: z.number().int().nonnegative(),
                  label: z.string().min(1),
                  requestId: z.string().uuid()
                })
                .strict()
                .optional(),
              adrenaline: z
                .object({
                  dice: z.number().int().min(0).max(6),
                  clearDistracted: z.boolean(),
                  expected: z.number().int().min(0).max(6),
                  requestId: z.string().uuid()
                })
                .strict()
                .optional()
            })
            .strict()
            .optional()
        })
        .strict()
        .optional(),
      matchingFollowUp: z
        .object({
          token: z.string().uuid(),
          rollerId: z.number().int().positive().optional(),
          move: z.enum(["reroll", "free-reroll", "all-in"]),
          riskFace: z.number().int().min(1).max(6).optional()
        })
        .strict()
        .optional(),
      save: z
        .object({
          target: z.number().int().min(1).max(20),
          label: z.string().trim().min(1).max(40),
          position: z.enum(["normal", "advantage", "disadvantage"]),
          opposition: z
            .object({
              mode: z.enum(["active", "open"]),
              label: z.string().trim().min(1).max(40),
              target: z.number().int().min(1).max(20),
              netDice: z.number().int().min(-19).max(19),
              source: sheetRollSource.optional()
            })
            .strict()
            .optional(),
          source: sheetRollSource.optional(),
          pool: z
            .object({
              favorable: z.number().int().nonnegative().safe(),
              unfavorable: z.number().int().nonnegative().safe()
            })
            .strict()
            .optional()
        })
        .optional(),
      check: z
        .object({
          difficulty: z.number().int(),
          label: checkLabelSchema
        })
        .optional(),
      /**
       * A weapon's damage as the book writes it. The system decides what that
       * means — Cairn and Monolith count only the highest die of an attack — so
       * the caller sends the notation rather than an expression it worked out.
       */
      attack: z
        .object({
          // Long enough for a holder, a weapon, its die, and what the book says
          // the weapon does: "Captain · Laser Rifle (D8) [thermal]".
          label: z.string().trim().min(1).max(100),
          damage: z.string().trim().min(1).max(24)
        })
        .optional()
    }),
    req.body,
    res
  );
  if (!body) return;
  const followUp = body.matchingFollowUp;
  const modes = [body.check, body.attack, body.save, body.matchingPool, followUp];
  let crew: ReturnType<typeof crewRollSource>;
  if (body.crewCharacterId !== undefined) {
    if (
      body.expression !== "1d6" ||
      modes.some(Boolean) ||
      body.resultMode ||
      body.customDie ||
      body.count ||
      body.private ||
      body.invisible
    )
      return res.status(400).json({ error: "A crew sheet roll is one public d6." });
    crew = crewRollSource(callerId, roomId, body.crewCharacterId);
    if (!crew) return res.status(403).json({ error: "Choose your own crew member in this room." });
    if (![2, 3, 4, 5].includes(crew.target))
      return res.status(400).json({ error: "Choose a personality number before rolling." });
  }
  if (modes.filter(Boolean).length > 1 || (body.resultMode && modes.some(Boolean)))
    return res.status(400).json({ error: "Choose one roll type. Result modes apply only to free rolls." });
  if (body.resultMode && body.resultMode !== "separate" && !body.customDie)
    return res.status(400).json({ error: "For standard dice, put keep or drop in the dice expression." });
  const accountId = followUp?.rollerId ?? callerId;
  if (accountId !== callerId && callerRole !== "gm")
    return res.status(403).json({ error: "Only the roller or Director can continue this roll." });
  const role = roomRole(accountId, roomId);
  if (!role) return res.status(404).json({ error: "Roller not found." });
  const matchingKey = `${roomId}:${accountId}`;
  const pending = matchingRolls.get(matchingKey);
  if (
    pending &&
    pending.expires > Date.now() &&
    (pending.protectionRequest || pending.protectionReceived) &&
    (body.matchingPool || followUp)
  )
    return res
      .status(409)
      .json({ error: "Keep the pending Reaction Roll or withdraw its request before rolling again." });
  const previous = followUp ? pending : undefined;
  if (
    followUp &&
    (!previous ||
      previous.token !== followUp.token ||
      previous.expires <= Date.now() ||
      (accountId !== callerId && previous.privateToRoller))
  )
    return res.status(409).json({ error: "This roll is no longer available to continue." });
  if (
    followUp &&
    previous &&
    (!previous.moves.includes(followUp.move) ||
      (followUp.move === "reroll"
        ? !previous.result.successes.some(({ face }) => face === followUp.riskFace)
        : followUp.riskFace !== undefined) ||
      body.matchingPool ||
      body.count !== undefined ||
      body.expression ||
      body.customDie ||
      body.attack ||
      body.save ||
      body.check)
  )
    return res.status(400).json({ error: "Choose an available roll option and, for a Re-roll, a success to risk." });
  if (!body.expression && !body.sheetRoll && !body.attack && !body.customDie && !body.matchingPool && !followUp)
    return res.status(400).json({ error: "Give a dice expression to roll." });
  if (body.customDie && (body.expression || body.attack || body.save || body.check))
    return res.status(400).json({ error: "Roll a custom die separately from standard checks and attacks." });
  if (previous && ((body.invisible && !previous.invisible) || (body.private && !previous.private)))
    return res.status(400).json({ error: "Follow-ups inherit the original roll's visibility." });
  const invisible = previous?.invisible ?? body.invisible ?? false;
  const hidden = invisible || (previous?.private ?? body.private ?? false);
  // Anyone may keep a roll between themselves and the GM. Leaving no trace at
  // all stays the GM's own privilege.
  if (invisible && role !== "gm") return res.status(403).json({ error: "Invisible rolls are reserved for the GM." });
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  const diceRules = systemOrThrow(system).dice;
  let declaredRoll: { label: string; sheet: Record<string, unknown> } | undefined;
  if (body.sheetRoll) {
    const button = diceRules.sheetRolls?.find((r) => r.id === body.sheetRoll?.id);
    if (
      !button ||
      body.crewCharacterId ||
      body.expression ||
      modes.some(Boolean) ||
      body.customDie ||
      body.resultMode ||
      body.count
    )
      return res.status(400).json({ error: "Choose a single declared sheet roll." });
    const source = findAccessibleCharacter(callerId, roomId, body.sheetRoll.characterId)?.row;
    if (
      !source ||
      source.system !== system ||
      source.owner_account_id !== callerId ||
      source.creation_json ||
      !characterIsAdmitted(source.id, roomId)
    )
      return res.status(403).json({ error: "Choose your own finished character in this room." });
    body.expression = button.expression;
    declaredRoll = {
      label: source.name + " \u00b7 " + button.label,
      sheet: characterSheet(source)
    };
  }
  if (followUp && diceRules.matchingPool !== "directors-cut")
    return res.status(400).json({ error: "This room no longer supports matching rolls." });
  const requestedHero = body.matchingPool?.hero;
  const targetId = body.matchingPool?.targetId;
  const combatRollsEnabled = !(targetId || previous?.attack) || roomHasFeature(roomId, "core-combat-rolls", true);
  if (targetId && !combatRollsEnabled)
    return res
      .status(409)
      .json({ error: "Automated combat rolls are off in this room. Roll without an encounter target." });
  const chaseId = body.matchingPool?.chaseId;
  const treatmentInput = body.matchingPool?.treatment;
  const heroHealingInput = body.matchingPool?.heroHealing;
  const repairInput = body.matchingPool?.repair;
  const timeOutInputs = [treatmentInput, heroHealingInput, repairInput].filter(Boolean).length;
  const supportingInput = body.matchingPool?.supporting;
  const supportingId = supportingInput?.id ?? previous?.supportingId;
  if (supportingId && (role !== "gm" || !isCoreCombatRoom(roomId, system)))
    return res.status(403).json({ error: "Only the Director can roll for a Core Supporting Character." });
  if (
    supportingInput &&
    (requestedHero || targetId || chaseId || timeOutInputs || body.matchingPool?.gamble || body.matchingPool?.dangerous)
  )
    return res.status(400).json({ error: "A Supporting Character rolls a single Attribute." });
  const supporting = supportingId ? coreSupportingRollSource(roomId, supportingId) : undefined;
  if (supportingId && (!supporting || (!supporting.introduced && !hidden)))
    return res
      .status(409)
      .json({ error: "Choose an active Supporting Character and use a private roll if they are unintroduced." });
  if (
    timeOutInputs &&
    (!requestedHero ||
      body.matchingPool?.turn !== "action" ||
      body.matchingPool.difficulty ||
      body.matchingPool.dangerous ||
      hidden ||
      chaseId ||
      targetId ||
      timeOutInputs > 1)
  )
    return res
      .status(400)
      .json({ error: "Choose one public Time-Out Action Roll with its prescribed Attribute, Skill, and difficulty." });
  if (!chaseId && (body.matchingPool?.chaseActionTurn || body.matchingPool?.chaseSpecialId))
    return res.status(400).json({ error: "Choose the chase for this turn." });
  const encounterReaction = Boolean(targetId && body.matchingPool?.turn === "reaction");
  if (targetId && !requestedHero)
    return res.status(400).json({ error: "Choose your active Core Hero for an encounter roll." });
  if (encounterReaction && body.matchingPool?.difficulty)
    return res.status(400).json({ error: "An encounter Reaction Roll uses the enemy’s Attack rating." });
  if (chaseId && (!requestedHero || targetId || body.matchingPool?.difficulty || hidden))
    return res
      .status(400)
      .json({ error: "A chase roll uses the active Hero, the current chase turn, and standard visibility." });
  const adrenaline = requestedHero?.adrenaline;
  const sacrifice = requestedHero?.sacrifice;
  const jamInput = requestedHero?.jamWeapon;
  const fullAutoRange = requestedHero?.shot?.fullAutoRange;
  const shotRange = requestedHero?.shot?.range;
  const carefree = requestedHero?.shot?.carefree;
  const second = requestedHero?.shot?.second;
  const shotInput = requestedHero?.shot ?? jamInput;
  const shootingRisk = body.matchingPool?.shootingRisk;
  if (shootingRisk && !shotInput)
    return res.status(400).json({ error: "Choose a shooting weapon before assigning risk to allies." });
  const coverInput = requestedHero?.coveringFire;
  const aimInput = requestedHero?.aimWeapon;
  const coverOnly = Boolean(coverInput && !shotInput);
  const reactionRequestId = requestedHero?.reactionRequestId;
  if ((jamInput && requestedHero?.shot) || (second && (!fullAutoRange || second.index === shotInput?.index)))
    return res.status(400).json({ error: "Choose one weapon, or two different weapons for Full Auto." });
  if (
    (shotRange && carefree) ||
    (fullAutoRange && ((shotRange && fullAutoRange !== shotRange) || (carefree && fullAutoRange !== "medium")))
  )
    return res.status(400).json({ error: "Use one range for the whole shot." });
  if (carefree === "two-handed" && (second || coverInput))
    return res.status(400).json({ error: "A two-handed weapon uses both hands in Carefree Bullets." });
  if (coverInput && ((shotRange && coverInput.range !== shotRange) || (carefree && coverInput.range !== "medium")))
    return res.status(400).json({ error: "Use the same range for the shot and Covering Fire." });
  if (coverInput?.carefree && (coverInput.range !== "medium" || (shotInput && !carefree)))
    return res.status(400).json({ error: "Use Carefree Bullets consistently for this action." });
  if (
    aimInput &&
    (!targetId ||
      encounterReaction ||
      requestedHero?.skill !== "shoot" ||
      shotInput ||
      coverInput ||
      adrenaline ||
      sacrifice)
  )
    return res
      .status(400)
      .json({ error: "Taking aim uses the Action Turn without an attack, Covering Fire, or dice resources." });
  const requestIds = [
    adrenaline?.requestId,
    sacrifice?.requestId,
    shotInput?.requestId,
    coverInput?.requestId,
    aimInput?.requestId,
    reactionRequestId
  ];
  const spendId = requestIds.find(Boolean);
  if (requestIds.some((id) => id && id !== spendId))
    return res.status(400).json({ error: "Use one request ID for the roll’s resources." });
  if (
    shotInput &&
    (!targetId ||
      encounterReaction ||
      requestedHero?.skill !== "shoot" ||
      sacrifice?.index === shotInput.index ||
      (second && sacrifice?.index === second.index))
  )
    return res.status(400).json({ error: "Choose an encounter target and use Shoot with the selected weapon." });
  if (
    coverInput &&
    (!targetId ||
      encounterReaction ||
      requestedHero?.skill !== "shoot" ||
      fullAutoRange ||
      sacrifice?.index === coverInput.index ||
      shotInput?.index === coverInput.index ||
      (coverOnly && (adrenaline || sacrifice)))
  )
    return res
      .status(400)
      .json({ error: "Covering Fire uses one weapon, and an accompanying regular shot uses a different weapon." });
  if (reactionRequestId && !encounterReaction)
    return res.status(400).json({ error: "This request must be a linked encounter Reaction Roll." });
  if (
    body.matchingPool &&
    (diceRules.matchingPool !== "directors-cut" ||
      (requestedHero || supportingInput
        ? body.count !== undefined
        : body.count === undefined || body.count < 2 || body.count > 9) ||
      body.expression ||
      body.customDie ||
      body.attack ||
      body.save ||
      body.check)
  )
    return res.status(400).json({ error: "Matching rolls require a supported room and a pool of 2–9 d6." });
  let heroPool: ReturnType<typeof coreHeroPool>;
  let gritHero = previous?.gritHero;
  let encounterAttack = combatRollsEnabled ? previous?.attack : undefined;
  let chase = previous?.chase;
  let treatment = previous?.treatment;
  let heroHealing = previous?.heroHealing;
  let repair = previous?.repair;
  let spendingCharacter: ActiveCoreRollCharacter | undefined;
  let shotWeapons: CoreRollWeapon[] = [];
  let shotModifier = 0;
  let shotGamble = false;
  let shootingGamble = combatRollsEnabled ? previous?.shootingGamble : undefined;
  let enemyAttackModifier = 0;
  let coverWeapon: CoreRollWeapon | undefined;
  let aimWeapon: CoreRollWeapon | undefined;
  let aimedAction: ReturnType<typeof coreAimAction>;
  let coverEffect: ReturnType<typeof coreCoverRoll> | undefined;
  let coveringReaction: ReturnType<typeof coreCoveringReaction> | undefined;
  const spend = adrenaline ? adrenaline.dice + (adrenaline.clearDistracted ? 2 : 0) : 0;
  const spendRequest = spendId ? JSON.stringify(body) : undefined;
  const priorSpend = () =>
    spendId
      ? one<{ request_json: string; response_json: string }>(
          "SELECT request_json, response_json FROM core_roll_spends WHERE room_id = ? AND account_id = ? AND request_id = ?",
          roomId,
          accountId,
          spendId
        )
      : undefined;
  const replaySpend = (prior: NonNullable<ReturnType<typeof priorSpend>>) => {
    if (prior.request_json !== spendRequest)
      return res.status(409).json({ error: "That resource request was already used for another roll." });
    const receipt = JSON.parse(prior.response_json);
    if (receipt.cleared)
      return res.status(409).json({ error: "The resources were already spent and the roll history has been cleared." });
    return res.json(receipt);
  };
  const prior = priorSpend();
  if (prior) return replaySpend(prior);
  if (body.matchingPool && pending)
    return res.status(409).json({ error: "Keep the pending roll before rolling again." });
  if (requestedHero) {
    const character = activeCoreRollCharacter(roomId, accountId);
    const hero = coreRollHero(character);
    if (!character || !hero || hero.id !== requestedHero.id)
      return res.status(409).json({ error: "The active Core Hero has changed. Reopen the dice roller." });
    if (adrenaline) {
      if (
        hero.adrenaline === undefined ||
        hero.adrenaline !== adrenaline.expected ||
        spend < 1 ||
        spend > hero.adrenaline
      )
        return res.status(409).json({ error: "Review the Hero’s available Adrenaline before rolling." });
      if (adrenaline.clearDistracted && (requestedHero.attribute !== "focus" || character.sheet.distracted !== true))
        return res.status(400).json({ error: "Clearing Distracted requires a Focus roll by a Distracted Hero." });
    }
    if (sacrifice && !hero.gear?.some(({ index, label }) => index === sacrifice.index && label === sacrifice.label))
      return res.status(409).json({ error: "The carried gear changed. Choose an item still in the Hero’s Gear." });
    if (shotInput || coverInput || aimInput) {
      const carried =
        character.sheet["left-for-dead"] === true
          ? []
          : coreCarriedWeapons(roomId, character.rules.sheetDefinition, character.sheet);
      const selected = shotInput ? (second ? [shotInput, second] : [shotInput]) : [];
      shotWeapons = carried.filter(({ index, label }) =>
        selected.some((slot) => slot.index === index && slot.label === label)
      );
      if (shotWeapons.length !== selected.length || (jamInput && !shotWeapons[0].jam))
        return res.status(409).json({ error: "Choose a weapon still in the Hero’s Gear." });
      if (shotWeapons.some(({ ammo }) => ("shots" in ammo ? ammo.shots === 0 : !ammo.loaded)))
        return res
          .status(409)
          .json({ error: "A selected weapon is out of ammunition. Update it on the Hero sheet before shooting." });
      if (
        fullAutoRange &&
        shotWeapons.some(
          (weapon) => !coreMayUseFullAuto(weapon, fullAutoRange, carefree) || Boolean(second && weapon.bulky)
        )
      )
        return res
          .status(400)
          .json({ error: "Choose loaded weapons that can use Full Auto at that range and can be wielded together." });
      for (const weapon of shotWeapons) {
        if (carefree === "one-handed" && weapon.bulky)
          return res.status(400).json({ error: "Use the two-handed Carefree Bullets option with this weapon." });
        const adjustment = coreShotRange(weapon, shotRange, carefree);
        if (!adjustment) return res.status(400).json({ error: "A selected weapon cannot Shoot at that range." });
        if (weapon.index === shotInput?.index) shotModifier = adjustment.modifier;
        shotGamble ||= adjustment.gamble;
      }
      if (coverInput) {
        coverWeapon = carried.find(({ index, label }) => index === coverInput.index && label === coverInput.label);
        if (
          !coverWeapon ||
          !("loaded" in coverWeapon.ammo) ||
          !coverWeapon.ammo.loaded ||
          !coreMayUseFullAuto(
            coverWeapon,
            coverInput.range,
            carefree ?? (coverInput.carefree ? "one-handed" : undefined)
          )
        )
          return res.status(409).json({ error: "Choose a loaded weapon that can lay Covering Fire at that range." });
        if (shotWeapons.length && (coverWeapon.bulky || shotWeapons[0].bulky))
          return res.status(400).json({ error: "Choose weapons the Hero can wield together." });
      }
      if (aimInput) {
        aimWeapon = carried.find(
          ({ index, label, accurate }) => accurate && index === aimInput.index && label === aimInput.label
        );
        if (!aimWeapon) return res.status(409).json({ error: "Choose a carried weapon with Accurate." });
      }
    }
    if (spendId) spendingCharacter = character;
    if (chaseId) {
      chase = isCoreCombatRoom(roomId, system) ? activeChaseRoll(roomId, system, accountId) : undefined;
      if (
        !chase ||
        chase.id !== chaseId ||
        chase.heroId !== hero.id ||
        chase.turn !== body.matchingPool?.turn ||
        chase.actionTurn !== body.matchingPool.chaseActionTurn ||
        chase.special?.id !== body.matchingPool.chaseSpecialId
      )
        return res.status(409).json({ error: "The chase turn changed. Reopen the dice roller." });
      if (
        chase.special &&
        (chase.special.attribute !== requestedHero.attribute || chase.special.skill !== requestedHero.skill)
      )
        return res.status(400).json({ error: "The Special Action determines the Attribute and Skill." });
    }
    if (treatmentInput) {
      if (requestedHero.attribute !== "focus" || requestedHero.skill !== "heal")
        return res.status(400).json({ error: "Use Focus + Heal to treat a Supporting Character." });
      treatment = isCoreCombatRoom(roomId, system)
        ? prepareCoreTreatment(roomId, system, accountId, hero.id, treatmentInput.sceneId, treatmentInput.targetId)
        : undefined;
      if (!treatment)
        return res.status(409).json({ error: "This treatment target or available Time-Out action changed." });
    }
    if (heroHealingInput) {
      heroHealing = isCoreCombatRoom(roomId, system)
        ? prepareCoreHeroHealing(
            roomId,
            system,
            accountId,
            hero.id,
            heroHealingInput.sceneId,
            heroHealingInput.targetId,
            heroHealingInput.condition
          )
        : undefined;
      if (!heroHealing) return res.status(409).json({ error: "The Condition or available Time-Out action changed." });
      if (requestedHero.attribute !== heroHealing.attribute || requestedHero.skill !== "heal")
        return res.status(400).json({ error: "Use the prescribed Attribute and Heal for this Condition." });
    }
    if (repairInput) {
      if (requestedHero.attribute !== "focus" || requestedHero.skill !== "fix")
        return res.status(400).json({ error: "Use Focus + Fix for this repair." });
      repair = isCoreCombatRoom(roomId, system)
        ? prepareCoreRepair(roomId, system, accountId, hero.id, repairInput.sceneId, repairInput.target)
        : undefined;
      if (!repair) return res.status(409).json({ error: "The repair or available Time-Out action changed." });
    }
    if (targetId) {
      encounterAttack = prepareCoreEncounterAttack(roomId, accountId, hero.id, targetId, encounterReaction);
      if (!encounterAttack)
        return res
          .status(409)
          .json({ error: "The enemy is no longer available to this Hero in an active Core encounter." });
      try {
        coverEffect = coreCoverRoll(roomId, accountId, encounterAttack);
        const explosive = shotWeapons.some(({ explosive }) => explosive);
        if (!encounterReaction && !coverOnly && !aimWeapon)
          enemyAttackModifier = coreEnemyAttackModifier(
            roomId,
            accountId,
            encounterAttack,
            requestedHero.skill === "shoot",
            explosive
          );
        if (shootingRisk) {
          if (shootingRisk.nearby.length && !explosive)
            return res.status(400).json({ error: "Only an Explosive weapon can expose nearby Heroes." });
          if (shootingRisk.melee.length || shootingRisk.nearby.length)
            shootingGamble = prepareShootingGamble(roomId, system, encounterAttack, shootingRisk);
        }
        if (encounterReaction) {
          if (!coverEffect.automatic) coveringReaction = coreCoveringReaction(roomId, accountId, encounterAttack);
          if (coverEffect.automatic || coveringReaction?.grants.length) spendingCharacter = character;
        } else if (!aimWeapon) {
          aimedAction = coreAimAction(
            roomId,
            accountId,
            encounterAttack,
            shotWeapons.filter(({ accurate }) => accurate)
          );
          spendingCharacter = character;
        }
      } catch (error) {
        if (error instanceof CoreCombatFeatError) return res.status(409).json({ error: error.message });
        throw error;
      }
    }
    heroPool = coreHeroPool(
      hero,
      requestedHero.attribute,
      requestedHero.skill,
      requestedHero.modifier +
        (chase?.modifier ?? 0) +
        (heroHealing?.modifier ?? 0) +
        Number(Boolean(sacrifice)) +
        (fullAutoRange ? shotWeapons.length : 0) +
        shotModifier +
        enemyAttackModifier +
        (coveringReaction?.dice ?? 0) +
        (aimedAction?.bonus ?? 0) +
        (coverEffect?.modifier ?? 0),
      requestedHero.reckless,
      adrenaline?.dice,
      adrenaline?.clearDistracted,
      chase?.ignoresNervous
    );
    if (!heroPool) return res.status(400).json({ error: "Choose an Attribute and Skill from your active Hero." });
    if (character && coreGritFields(character)) gritHero = { id: hero.id, name: hero.name };
  }
  const customDie = body.customDie
    ? systemOrThrow(system).dice3d?.dice?.find((die) => die.id === body.customDie)
    : undefined;
  if (body.customDie && !customDie)
    return res.status(400).json({ error: "That die is not declared by this room's system." });
  if (body.check && !diceRules.skillCheck)
    return res.status(400).json({ error: `${systemOrThrow(system).name} does not define skill checks.` });
  // Fixed presets are validated against their own difficulty by prepareCheckExpression.
  if (
    body.check &&
    !diceRules.skillCheck?.results &&
    !diceRules.skillCheck?.tiers &&
    (body.check.difficulty < 1 || body.check.difficulty > 30)
  )
    return res.status(400).json({ error: "Check difficulties must be between 1 and 30." });
  if (body.save && !diceRules.save)
    return res.status(400).json({ error: `${systemOrThrow(system).name} does not define saving throws.` });
  const savePool = body.save?.pool;
  const opposition = body.save?.opposition;
  if (opposition && (!diceRules.save?.opposedBest || body.matchingPool || body.attack || body.check || body.customDie))
    return res.status(400).json({ error: "Choose an opposed check supported by this system." });
  if (savePool && !diceRules.save?.poolLabels)
    return res.status(400).json({ error: "This system has no extra dice for saves." });
  let sourceSheet: Record<string, unknown> | undefined = crew
    ? { number: crew.target }
    : (declaredRoll?.sheet ?? resultSheet(roomId, accountId, system, diceRules));
  let opposingSheet: Record<string, unknown> | undefined;
  let conditionLabel: string | undefined;
  let opposingCondition: string | undefined;
  let opposingCharacter: string | undefined;
  for (const check of [body.save, opposition]) {
    if (!check?.source) continue;
    if (body.check || body.matchingPool || body.attack)
      return res.status(400).json({ error: "Roll the sheet check separately." });
    const source = check.source;
    const uses = diceRules.save?.push?.excludedUses[source.field];
    if (source.use && !(Array.isArray(uses) && uses.includes(source.use)))
      return res.status(400).json({ error: "Choose a listed use of this sheet check." });
    const access = findAccessibleCharacter(accountId, roomId, source.characterId);
    if (!access) return res.status(404).json({ error: "Character not found." });
    const sheet = characterSheet(access.row);
    if (check === body.save) sourceSheet = sheet;
    else opposingSheet = sheet;
    const fields = characterRules(access.row, roomId, sheet).sheetDefinition.sections.flatMap(
      (section) => section.fields
    );
    const field = fields.find((entry) => entry.key === source.field);
    const condition = fields.find((entry) => entry.key === field?.roll?.unfavorableWhen && entry.kind === "checkbox");
    if (!diceRules.save?.poolLabels || !field?.roll || !condition)
      return res.status(400).json({ error: "Choose a configured check on the character sheet." });
    if (field.roll.label !== check.label || Number(sheet[field.key]) !== check.target)
      return res.status(409).json({ error: "Reopen the check from the sheet to use its current rating." });
    const penalty = sheet[condition.key] === true ? condition.label : undefined;
    if (check === opposition) {
      opposingCondition = penalty;
      opposingCharacter = access.row.name;
    } else conditionLabel = penalty;
  }
  const opposingNet = (opposition?.netDice ?? 0) - (opposingCondition ? 1 : 0);
  if (Math.abs(opposingNet) > 19)
    return res.status(400).json({ error: "The opposing pool can contain up to 20 dice." });
  const unfavorableDice = (savePool?.unfavorable ?? 0) + (conditionLabel ? 1 : 0);
  const netSaveDice = (savePool?.favorable ?? 0) - unfavorableDice;
  if (Math.abs(netSaveDice) > 19)
    return res.status(400).json({ error: "The remaining pool can contain up to 20 dice." });
  const saveExpression = diceRules.save ? savePoolExpression(diceRules.save.success, netSaveDice) : "1d20";
  if (body.save && body.save.position !== "normal" && !diceRules.save?.outcomes[body.save.position])
    return res.status(400).json({
      error: `${systemOrThrow(system).name} does not define ${body.save.position} for saves.`
    });
  let attackExpression: string | undefined;
  if (body.attack && !body.save) {
    attackExpression = damageExpression(body.attack.damage, diceRules.damage?.multipleRolls);
    if (!attackExpression)
      return res.status(400).json({
        error: `${body.attack.damage} is not one roll; roll it in the dice builder.`
      });
  }
  let rolled: DiceResult & {
    matchingPool?: ReturnType<typeof evaluateMatchingPool>;
  };
  let saveOutcome;
  let recordedCheck: RecordedCheck | undefined;
  let opposedLabel: string | undefined;
  let checkOutcome;
  let matchingProgress: MatchingRollProgress | undefined;
  const matching = previous ?? body.matchingPool;
  const selfGamble = Boolean(
    previous?.selfGamble || body.matchingPool?.gamble || requestedHero?.reckless || chase?.gamble || shotGamble
  );
  const gamble = selfGamble || Boolean(shootingGamble?.melee.length);
  const manualDangerous = previous?.manualDangerous ?? body.matchingPool?.dangerous ?? false;
  const dangerous = manualDangerous || Boolean(encounterAttack?.reactionDifficulty || chase?.difficulty);
  const difficulty =
    encounterAttack?.reactionDifficulty ??
    chase?.difficulty ??
    heroHealing?.difficulty ??
    repair?.difficulty ??
    (treatment ? "critical" : matching?.difficulty);
  const supportingAttribute = supportingInput?.attribute;
  const sourceLabel = heroPool
    ? `${heroPool.attribute.label} + ${heroPool.skill.label}`
    : supporting && supportingAttribute
      ? `${supporting.name} · ${supportingAttribute[0].toUpperCase()}${supportingAttribute.slice(1)}`
      : previous?.sourceLabel;
  const kept = previous ? keepMatchedDice(previous.pool, previous.result) : [];
  const matchingCount = previous
    ? previous.pool.length - kept.length
    : supporting && supportingAttribute
      ? supporting.attributes[supportingAttribute]
      : (heroPool?.count ?? body.count);
  let jamCheck: DiceResult | undefined;
  let jammed = false;
  const jamWeapons = shotWeapons.filter(({ jam }) => jam);
  let coverCheck: DiceResult | undefined;
  let coverJammed = false;
  try {
    const expression =
      body.expression && !matching && !body.save && !body.attack && !body.resultMode
        ? prepareCheckExpression(body.expression, diceRules.skillCheck, body.check?.difficulty)
        : body.expression;
    if (coverWeapon?.jam) {
      coverCheck = await withRoomDice(roomId, accountId, () => rollDice("1d6"));
      coverJammed = coverCheck.total === 1;
    }
    if (jamWeapons.length) {
      jamCheck = await withRoomDice(roomId, accountId, () => rollDice(`${jamWeapons.length}d6`));
      jammed = jamCheck.rolls.includes(1);
    }
    rolled =
      coverOnly || aimWeapon || coverEffect?.automatic
        ? (coverCheck ?? {
            expression: "",
            total: 0,
            rolls: [],
            keptRolls: [],
            droppedRolls: [],
            modifier: 0,
            detail: "",
            dice: []
          })
        : jammed && jamCheck
          ? jamCheck
          : await withRoomDice(
              roomId,
              accountId,
              () =>
                customDie
                  ? rollCustomDie(system, customDie, body.count)
                  : rollDice(
                      matching ? `${matchingCount}d6` : body.save ? saveExpression : (attackExpression ?? expression!)
                    ),
              previous?.diceContinuation?.fixed
            );
    if (
      body.resultMode &&
      !matching &&
      !body.save &&
      !body.check &&
      !body.attack &&
      (body.resultMode === "separate" || customDie)
    )
      applyFreeRollResult(rolled, body.resultMode);
    if (coverEffect?.automatic) {
      rolled.detail = `Automatic success in Total Cover against ${encounterAttack!.targetName}`;
      rolled.matchingPool = { ...evaluateMatchingPool([]), label: "Automatic success" };
    } else if (aimWeapon) rolled.detail = "";
    else if (coverOnly) rolled.detail = coverCheck ? `Jam check ${coverCheck.total}` : "";
    else if (jammed) {
      const failed = jamWeapons.filter((_, index) => jamCheck?.rolls[index] === 1);
      const loss = second ? "the committed mags" : "shots" in failed[0].ammo ? "one munition" : "the loaded mag";
      rolled.detail += ` · ${failed.map(({ label }) => label).join(", ")} jammed · Lost the Action Roll and ${loss}`;
    } else if (matching) {
      const pool = [...kept, ...rolled.rolls];
      const resolution =
        followUp && previous ? resolveMatchingRoll(previous.result, pool, followUp.move, followUp.riskFace) : undefined;
      const result = resolution ?? evaluateMatchingPool(pool);
      const moves = matchingRollMoves(pool, result, followUp?.move, resolution?.improved);
      rolled.matchingPool = result;
      const assessment = difficulty ? assessCoreDifficulty(result, difficulty) : undefined;
      matchingProgress = {
        ...result,
        pool,
        moves,
        gamble,
        assessment,
        dangerous,
        nextToken: randomUUID(),
        expiresAt: Date.now() + matchingRollLifetimeSeconds * 1000,
        gambleHero: selfGamble ? gritHero?.name : undefined,
        dangerHero: dangerous ? gritHero?.name : undefined,
        shootingGamble: shootingGamble && {
          melee: shootingGamble.melee.map(({ name }) => name),
          nearby: selfGamble ? shootingGamble.nearby.map(({ name }) => name) : []
        }
      };
      if (encounterAttack) {
        matchingProgress.attackTarget = {
          id: encounterAttack.targetId,
          name: encounterAttack.targetName,
          defenseDifficulty: encounterAttack.defense
        };
        matchingProgress.combatFeats = coreCombatFeatHints(
          activeCoreRollCharacter(roomId, accountId),
          encounterAttack,
          result
        );
        const actionTurn = coverEffect?.actionTurn ?? previous?.coverTurn;
        if (
          actionTurn !== undefined &&
          !encounterAttack.reactionDifficulty &&
          !result.successes.some(({ count }) => count >= 6)
        ) {
          const options = coreCoverOptions(roomId, system, accountId, encounterAttack.heroId);
          if (options?.actionTurn === actionTurn)
            matchingProgress.coverMove = { actionTurn, budget: coreSuccessValue(result), options };
        }
      }
      if (encounterAttack?.reactionDifficulty) matchingProgress.encounterReaction = true;
      if (encounterAttack?.reactionRound && !hidden && gritHero) matchingProgress.protection = true;
      if (chase)
        matchingProgress.chase = { turn: chase.turn, actionTurn: chase.actionTurn, special: chase.special?.label };
      if (treatment) matchingProgress.treatment = { name: treatment.name };
      if (heroHealing) matchingProgress.heroHealing = { name: heroHealing.name, condition: heroHealing.label };
      if (repair) matchingProgress.repair = { name: repair.name };
      if (supporting) matchingProgress.supporting = { name: supporting.name };
      if (heroPool?.penalties.length) rolled.detail += ` · Conditions: ${heroPool.penalties.join(", ")}`;
      if (adrenaline?.dice) rolled.detail += ` · Spent ${adrenaline.dice} Adrenaline for dice`;
      if (adrenaline?.clearDistracted) rolled.detail += " · Spent 2 Adrenaline to clear Distracted";
      if (sacrifice) rolled.detail += ` · Sacrificed ${sacrifice.label} for +1 die`;
      if (jamCheck) rolled.detail += ` · Jam check ${jamCheck.rolls.join(", ")}`;
      if (shotWeapons.some(({ ammo }) => "shots" in ammo)) rolled.detail += " · Used one munition";
      if (fullAutoRange)
        rolled.detail += ` · Full Auto: +${shotWeapons.length} dice · Used ${shotWeapons.length} ${second ? "mags" : "mag"}`;
      if (shotRange || carefree)
        rolled.detail += ` · ${shotRange ? CORE_COMBAT_RANGE_LABELS[shotRange] : "Carefree Bullets"} (${shotModifier > 0 ? "+" : ""}${shotModifier} dice)`;
      if (coveringReaction?.dice) rolled.detail += ` · Covering Fire +${coveringReaction.dice}`;
      if (aimedAction?.bonus) rolled.detail += " · Accurate aim +1 die";
      if (coverEffect?.modifier)
        rolled.detail += ` · Combat Cover ${coverEffect.modifier > 0 ? "+" : ""}${coverEffect.modifier}`;
      if (enemyAttackModifier) rolled.detail += ` · Enemy Feats ${enemyAttackModifier}`;
      if (!followUp && heroHealing?.modifier) rolled.detail += " · −1 for treating your own Hurt";
      if (followUp) {
        rolled.detail = `Pool [${pool.join(", ")}] · Rolled ${rolled.detail}`;
        if (resolution?.lostFace) rolled.detail += ` · Lost success on ${resolution.lostFace}s`;
        if (followUp.move === "all-in" && !resolution?.improved) rolled.detail += " · Lost all successes";
      }
      if (gamble) rolled.detail += ` · Gamble: ${result.snakeEyes} Snake Eyes`;
      if (dangerous) rolled.detail += " · Dangerous Roll";
      if (assessment) rolled.detail += ` · ${coreDifficultyLabel(assessment.difficulty)}: ${assessment.label}`;
    }
    if (body.attack && !body.save) rolled.detail = `${rolled.detail} · ${body.attack.damage}`;
    if (body.save) {
      if ((savePool || conditionLabel) && diceRules.save?.poolLabels) {
        const labels = diceRules.save.poolLabels;
        rolled.detail += ` · ${labels.favorable} ${savePool?.favorable ?? 0}, ${labels.unfavorable} ${unfavorableDice}`;
        if (conditionLabel) rolled.detail += ` (${conditionLabel})`;
      }
      saveOutcome = evaluateSave(rolled.total, body.save.target, body.save.position, diceRules, sourceSheet);
      const push = diceRules.save?.push;
      if (
        push &&
        (body.save.source || opposition?.source) &&
        !customDie &&
        !matching &&
        !body.attack &&
        !body.check &&
        roomSystemConfiguration(roomId)?.resolved.moduleIds.includes(push.module)
      ) {
        recordedCheck = {
          first: {
            ...body.save.source,
            target: body.save.target,
            label: body.save.label,
            position: body.save.position,
            expression: rolled.expression,
            rolls: rolled.rolls,
            total: rolled.total,
            passed: saveOutcome.passed
          }
        };
      }
      Object.assign(rolled, {
        outcome: saveOutcome,
        detail: `${rolled.detail} · ${body.save.source?.use ?? body.save.label} ${body.save.target} · ${saveOutcome.label}`
      });
      if (opposition && diceRules.save?.opposedBest) {
        const expression = savePoolExpression(diceRules.save.success, opposingNet);
        const second = await withRoomDice(roomId, accountId, () => rollDice(expression));
        const secondOutcome = evaluateSave(second.total, opposition.target, "normal", diceRules, opposingSheet);
        if (recordedCheck) {
          recordedCheck.mode = opposition.mode;
          recordedCheck.second = {
            ...opposition.source,
            label: opposition.label,
            target: opposition.target,
            position: "normal",
            expression: second.expression,
            rolls: second.rolls,
            total: second.total,
            passed: secondOutcome.passed
          };
        }
        const winner = opposedWinner(
          { total: rolled.total, passed: saveOutcome.passed },
          { total: second.total, passed: secondOutcome.passed },
          opposition.mode,
          diceRules.save.opposedBest
        );
        const label =
          winner === "reroll" ? "Reroll both sides" : winner === "first" ? "First side wins" : "Opposing side wins";
        opposedLabel = label;
        Object.assign(rolled, {
          opposition: { ...opposition, netDice: opposingNet, roll: second, outcome: secondOutcome, winner, label }
        });
        rolled.detail += ` · ${opposition.mode === "open" ? "Open" : "Active"} opposed check · ${opposingCharacter ? opposingCharacter + " · " : ""}${opposition.source?.use ?? opposition.label} ${opposition.target}: ${second.detail} = ${second.total} (${secondOutcome.label})${opposingCondition ? " · " + opposingCondition : ""} · ${label}`;
      }
    } else if (!matching && !body.attack && !customDie) {
      const outcome = systemResult(
        rolled,
        system,
        diceRules,
        crew || declaredRoll ? "sheet" : body.check ? "skill" : rolled.separateValues ? "separate" : "free",
        sourceSheet
      );
      if (outcome) {
        checkOutcome = outcome;
        rolled.outcome = outcome;
      } else if (body.check) {
        checkOutcome = evaluateCheck(rolled.total, body.check.difficulty);
        Object.assign(rolled, {
          outcome: checkOutcome,
          detail: rolled.detail + " \u00b7 difficulty " + body.check.difficulty + " \u00b7 " + checkOutcome.label
        });
      }
    }
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  if (maintenanceBlocked(req, res)) return;
  // Physics can yield. Only the request that still owns the current roll may advance it.
  if (accountId !== callerId && roomRole(callerId, roomId) !== "gm")
    return res.status(403).json({ error: "Only the roller or Director can continue this roll." });
  if (followUp && (matchingRolls.get(matchingKey) !== previous || previous!.expires <= Date.now()))
    return res.status(409).json({ error: "This roll was already continued." });
  if (supportingId) {
    const current = coreSupportingRollSource(roomId, supportingId);
    if (!current || (!current.introduced && !hidden))
      return res.status(409).json({ error: "This Supporting Character roll is no longer available." });
  }
  const blocked = matchingRolls.get(matchingKey);
  if (body.matchingPool && blocked) {
    const concurrent = priorSpend();
    if (concurrent) return replaySpend(concurrent);
    return res.status(409).json({ error: "Keep the pending roll before rolling again." });
  }
  const finishMatchingStep = (message: ChatMessage, animation?: DicePresentation) => {
    if (!matching || !matchingProgress?.nextToken || !matchingProgress.expiresAt) return;
    const { nextToken, expiresAt, pool, moves } = matchingProgress;
    const entry: PendingRoll = {
      token: nextToken,
      expires: expiresAt,
      roomId,
      accountId,
      displayName: message.displayName,
      turn: matching.turn,
      gamble,
      selfGamble,
      shootingGamble,
      dangerous,
      manualDangerous,
      private: hidden,
      invisible,
      privateToRoller: hidden && (invisible || role === "gm"),
      sourceLabel,
      gritHero,
      difficulty,
      attack: encounterAttack,
      coverTurn: coverEffect?.actionTurn ?? previous?.coverTurn,
      shotWeapon:
        shotWeapons[0] && !fullAutoRange && "loaded" in shotWeapons[0].ammo
          ? { index: shotWeapons[0].index, label: shotWeapons[0].label }
          : previous?.shotWeapon,
      chase,
      treatment,
      heroHealing,
      repair,
      supportingId,
      pool,
      result: rolled.matchingPool!,
      moves,
      diceContinuation: moves.length ? keepDiceOnTray(animation, matchingProgress) : undefined
    };
    matchingRolls.set(matchingKey, entry);
    scheduleMatchingKeep(
      expiresAt,
      () => matchingRolls.get(matchingKey)?.token === nextToken,
      () => autoKeepMatchingRoll(matchingKey, nextToken)
    );
    publishMatchingRoll(entry, previous?.token);
  };
  const rollLabel = coverEffect?.automatic
    ? "Reaction in Total Cover"
    : aimWeapon
      ? "Take aim"
      : coverOnly
        ? "Covering Fire"
        : jammed
          ? "Jam check"
          : matching
            ? `${matching.turn === "action" ? "Action" : "Reaction"} Roll (${matchingProgress!.pool.length}d6)${sourceLabel ? ` · ${sourceLabel}` : ""}${encounterAttack ? ` · ${encounterAttack.targetName}` : ""}${chase ? ` · ${chase.special?.label ?? chase.name}` : ""}${followUp ? ` · ${matchingRollNames[followUp.move]}` : ""}`
            : body.save
              ? `${body.save.label} save${body.save.position === "normal" ? "" : ` (${body.save.position === "advantage" ? "ADV" : "DIS"})`}`
              : body.check
                ? body.check.label
                : body.attack
                  ? body.attack.label
                  : crew
                    ? crewRollLabel(crew.name, body.crewApproach)
                    : declaredRoll
                      ? declaredRoll.label + " \u00b7 " + rolled.expression
                      : rolled.expression;
  const verifyAim = () => {
    if (followUp || aimWeapon || !encounterAttack || encounterReaction) return;
    const current = coreAimAction(
      roomId,
      accountId,
      encounterAttack,
      shotWeapons.filter(({ accurate }) => accurate)
    );
    if (current?.id !== aimedAction?.id || current?.bonus !== aimedAction?.bonus)
      throw new CoreCombatFeatError("The Hero’s aim changed while the dice were rolling. Roll again.");
  };
  const linkedAction = !followUp && encounterAttack && !encounterReaction ? encounterAttack : undefined;
  if (spendingCharacter && (spendId || coveringReaction?.grants.length || linkedAction || coverEffect?.automatic)) {
    let message: ReturnType<typeof postRollMessage>;
    const writeSheet =
      !coverEffect?.automatic && Boolean(shotWeapons.length || coverWeapon || aimWeapon || adrenaline || sacrifice);
    db.exec("BEGIN IMMEDIATE");
    try {
      const concurrent = priorSpend();
      if (concurrent) {
        db.exec("ROLLBACK");
        return replaySpend(concurrent);
      }
      const { row, sheet } = spendingCharacter;
      verifyAim();
      if (encounterAttack && coverEffect) {
        const current = coreCoverRoll(roomId, accountId, encounterAttack);
        if (
          current.automatic !== coverEffect.automatic ||
          current.modifier !== coverEffect.modifier ||
          current.actionTurn !== coverEffect.actionTurn
        )
          throw new CoreCombatFeatError("Combat Cover or the Action Turn changed. Roll again.");
      }
      if (aimedAction) useCoreAim(aimedAction);
      if (
        (linkedAction || encounterReaction) &&
        (!encounterAttack || !currentCoreReaction(roomId, accountId, encounterAttack))
      ) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "The encounter target changed before the action resolved." });
      }
      if (adrenaline && !jammed && !coverEffect?.automatic) {
        sheet.adrenaline = adrenaline.expected - spend;
        if (adrenaline.clearDistracted) sheet.distracted = false;
      }
      if (sacrifice && !jammed && !coverEffect?.automatic) removeCoreGear(sheet, "inventory", sacrifice.index);
      if (coverWeapon && encounterAttack) {
        const note = layCoreCoveringFire(
          roomId,
          system,
          accountId,
          encounterAttack,
          coverWeapon.rapidFire,
          coverJammed
        );
        spendCoreWeaponAmmo(sheet, coverWeapon);
        rolled.detail = [
          rolled.detail,
          !coverOnly && coverCheck ? `Covering Fire Jam check ${coverCheck.total}` : "",
          note
        ]
          .filter(Boolean)
          .join(" · ");
        if (coverOnly)
          rolled.matchingPool = { ...evaluateMatchingPool([]), label: coverJammed ? "Jammed" : "Used one mag" };
      }
      if (aimWeapon && encounterAttack) {
        recordCoreAim(roomId, accountId, encounterAttack, aimWeapon);
        rolled.detail = `${aimWeapon.label} · +1 die against ${encounterAttack.targetName} on the next Action Turn`;
        rolled.matchingPool = { ...evaluateMatchingPool([]), label: encounterAttack.targetName };
      }
      if (linkedAction) recordCoreEncounterAction(roomId, accountId, linkedAction);
      if (coveringReaction?.grants.length && encounterAttack)
        useCoreCoveringReaction(roomId, accountId, encounterAttack, coveringReaction);
      for (const weapon of shotWeapons) {
        if (fullAutoRange || jammed || "shots" in weapon.ammo) spendCoreWeaponAmmo(sheet, weapon);
      }
      const updated = writeSheet
        ? db
            .prepare(
              `UPDATE characters SET sheet_json = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
         WHERE id = ? AND sheet_json = ? AND owner_account_id = ?
         AND EXISTS (SELECT 1 FROM memberships WHERE room_id = ? AND account_id = ? AND active_character_id = characters.id)`
            )
            .run(JSON.stringify(sheet), row.id, row.sheet_json, accountId, roomId, accountId)
        : undefined;
      if (updated && !updated.changes) {
        db.exec("ROLLBACK");
        return res
          .status(409)
          .json({ error: "The active Hero or sheet changed. Reopen the dice roller before spending resources." });
      }
      message = postRollMessage(roomId, accountId, role, rollLabel, rolled, {
        private: hidden,
        invisible,
        broadcast: false
      });
      const receipt = { roll: rolled, matchingProgress, message, private: hidden };
      if (spendId)
        db.prepare(
          "INSERT INTO core_roll_spends (room_id, account_id, request_id, request_json, response_json) VALUES (?, ?, ?, ?, ?)"
        ).run(roomId, accountId, spendId, spendRequest!, JSON.stringify(receipt));
      db.exec("COMMIT");
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      if (error instanceof CoreCombatFeatError) return res.status(409).json({ error: error.message });
      throw error;
    }
    if (!hidden) broadcastRoom(roomId, { type: "message", message });
    else {
      if (!invisible) broadcastRoom(roomId, { type: "message", message: rollNotice(roomId, accountId) });
      if (role !== "gm") sendToRoomGms(roomId, { type: "message", message });
    }
    if (writeSheet) broadcastCharacterChange(spendingCharacter.row);
    if (coverWeapon || coveringReaction?.grants.length || linkedAction)
      broadcastRoom(roomId, { type: "encounters-updated" });
    const diceAnimations = presentDice(
      roomId,
      accountId,
      rolled,
      hidden ? (role === "gm" ? "roller" : "roller-and-gms") : "room",
      rollLabel,
      previous?.diceContinuation
    );
    finishMatchingStep(message, diceAnimations[0]);
    return res.status(201).json({
      roll: rolled,
      matchingProgress,
      message,
      private: hidden,
      diceAnimations
    });
  }
  try {
    verifyAim();
  } catch (error) {
    if (error instanceof CoreCombatFeatError) return res.status(409).json({ error: error.message });
    throw error;
  }
  if (recordedCheck)
    recordedCheck.review =
      eligiblePushSide(recordedCheck.first, diceRules.save?.automaticFailure) ||
      (recordedCheck.mode === "open" && eligiblePushSide(recordedCheck.second, diceRules.save?.automaticFailure));
  const animation = prepareDicePresentation(roomId, accountId, rolled, rollLabel, previous?.diceContinuation);
  const message = postRollMessage(roomId, accountId, role, rollLabel, rolled, {
    private: hidden,
    invisible,
    dicePair:
      hidden || matching || body.attack || body.save ? undefined : publicDicePair(animation, Boolean(body.check)),
    rollClass: rolled.outcome && "style" in rolled.outcome ? rolled.outcome.style : undefined,
    outcomeLabel: crew
      ? (checkOutcome?.label ?? crewRollHelp(rolled.total, crew.target, body.crewApproach))
      : (opposedLabel ?? saveOutcome?.label ?? checkOutcome?.label),
    saveCheck: recordedCheck
  });
  if (hidden && accountId !== callerId) sendToRoomAccount(roomId, accountId, { type: "message", message });
  const diceAnimations = publishDicePresentation(
    animation,
    hidden ? (role === "gm" ? "roller" : "roller-and-gms") : "room"
  );
  finishMatchingStep(message, diceAnimations[0]);
  res.status(201).json({
    roll: rolled,
    matchingProgress,
    message,
    private: hidden,
    diceAnimations
  });
});

function pushContext(roomId: number, accountId: number, id: number, visibility: string) {
  const role = roomRole(accountId, roomId);
  const room = role && roomSystemConfiguration(roomId);
  const save = room?.definition.dice.save;
  if (!role || !room || room.archived || !save?.push || !room.resolved.moduleIds.includes(save.push.module)) return;
  const hidden = visibility === "private";
  if (!hidden && visibility !== "public") return;
  const record = hidden
    ? one<{ original: string; roller: number; invisible: number }>(
        `SELECT json_extract(result,'$.saveCheck') AS original,
        account_id AS roller,json_extract(result,'$.visibility')='invisible' AS invisible FROM private_rolls
        WHERE id=? AND room_id=? AND (account_id=? OR ?='gm')`,
        id,
        roomId,
        accountId,
        role
      )
    : one<{ original: string; roller: number; invisible: number }>(
        "SELECT save_check_json AS original,account_id AS roller,0 AS invisible FROM messages WHERE id=? AND room_id=?",
        id,
        roomId
      );
  if (!record?.original) return;
  const original: RecordedCheck = JSON.parse(record.original);
  const options = [];
  for (const key of ["first", "second"] as const) {
    const side = original[key];
    if (
      !side?.characterId ||
      (key === "second" && original.mode !== "open") ||
      !eligiblePushSide(side, save.automaticFailure)
    )
      continue;
    const actor = findAccessibleCharacter(accountId, roomId, side.characterId);
    if (!actor) continue;
    const sheet = characterSheet(actor.row);
    const fields = characterRules(actor.row, roomId, sheet).sheetDefinition.sections.flatMap((s) => s.fields);
    const conditions = fields
      .filter((f) => f.kind === "checkbox" && save.push!.conditions.includes(f.key) && sheet[f.key] !== true)
      .map(({ key, label }) => ({ key, label }));
    if (conditions.length) options.push({ key, side, actor, sheet, conditions });
  }
  return {
    options,
    original,
    hidden,
    invisible: Boolean(record.invisible),
    roller: record.roller,
    role,
    rules: room.definition.dice
  };
}

const pushPath = "/api/rooms/:roomId/rolls/:visibility/:messageId/push";
app.get(pushPath, requireAuth, (req: AuthedRequest, res) => {
  const state = pushContext(
    Number(req.params.roomId),
    req.account!.id,
    Number(req.params.messageId),
    String(req.params.visibility)
  );
  if (!state) return res.status(404).json({ error: "This check is unavailable." });
  res.json({
    options: state.options.map(({ key, side, actor, conditions }) => ({
      key,
      label: actor.row.name + " · " + side.label,
      conditions
    }))
  });
});

app.post(pushPath, requireAuth, (req: AuthedRequest, res) => {
  const input = z
    .object({
      side: z.enum(["first", "second"]),
      condition: z.string().min(1),
      reason: z.string().trim().min(1).max(300)
    })
    .strict()
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a side and a condition, and explain the push." });
  const roomId = Number(req.params.roomId),
    id = Number(req.params.messageId),
    accountId = req.account!.id;
  db.exec("BEGIN IMMEDIATE");
  try {
    const state = pushContext(roomId, accountId, id, String(req.params.visibility));
    const option = state?.options.find((o) => o.key === input.data.side);
    const cost = option?.conditions.find((c) => c.key === input.data.condition);
    if (!state || !option || !cost) {
      db.exec("ROLLBACK");
      return res.status(state ? 409 : 404).json({ error: "This check or condition is no longer available to push." });
    }
    const { side, actor, sheet } = option;
    const roll = rollDice(side.expression);
    const outcome = evaluateSave(roll.total, side.target, side.position, state.rules, sheet);
    roll.outcome = outcome;
    let label = outcome.label;
    const { first, second, mode } = state.original;
    if (second && mode && state.rules.save?.opposedBest) {
      const replacement = { total: roll.total, passed: outcome.passed };
      const winner = opposedWinner(
        option.key === "first" ? replacement : (first.pushResult ?? first),
        option.key === "second" ? replacement : (second.pushResult ?? second),
        mode,
        state.rules.save.opposedBest
      );
      label = winner === "reroll" ? "Reroll both sides" : winner === "first" ? "First side wins" : "Opposing side wins";
    }
    roll.detail += ` · ${side.label} ${side.target} · ${outcome.label}${mode ? " · " + label : ""} · ${cost.label} · ${input.data.reason}`;
    const message = postRollMessage(roomId, accountId, state.role, `${actor.row.name} pushed #${id}`, roll, {
      privateRecipientId: state.hidden ? state.roller : undefined,
      private: state.hidden,
      invisible: state.invisible,
      broadcast: false,
      outcomeLabel: label,
      rollClass: outcome.style,
      pushSourceId: id
    });
    side.pushResult = { messageId: message.id, total: roll.total, passed: outcome.passed, condition: cost.key };
    state.original.review =
      eligiblePushSide(first, state.rules.save?.automaticFailure) ||
      (mode === "open" && eligiblePushSide(second, state.rules.save?.automaticFailure));
    const json = JSON.stringify(state.original);
    if (state.hidden)
      db.prepare("UPDATE private_rolls SET result=json_set(result,'$.saveCheck',json(?)) WHERE id=?").run(json, id);
    else db.prepare("UPDATE messages SET save_check_json=? WHERE id=?").run(json, id);
    const change = prepareLinkedSheetWrite(actor.row.id, { ...sheet, [cost.key]: true });
    db.prepare("UPDATE characters SET sheet_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(
      JSON.stringify(change.sheet),
      actor.row.id
    );
    saveLinkedSheetWrite(change);
    db.exec("COMMIT");
    broadcastCharacterChange(actor.row);
    if (state.hidden) {
      sendToRoomAccount(roomId, state.roller, { type: "message", message });
      sendToRoomGms(roomId, { type: "message", message });
      if (!state.invisible) broadcastRoom(roomId, { type: "message", message: rollNotice(roomId, accountId) });
    } else broadcastRoom(roomId, { type: "message", message });
    res.status(201).json({ message, roll, outcome, label });
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
});

app.get("/api/rooms/:roomId/private-rolls", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  if (roomRole(req.account!.id, roomId) !== "gm")
    return res.status(403).json({ error: "Only the room GM can view private rolls." });
  const rolls = all<{ id: number; expression: string; result: string; created_at: string }>(gmRollLogQuery, roomId).map(
    (row) => ({
      id: row.id,
      expression: row.expression,
      result: JSON.parse(row.result),
      createdAt: row.created_at
    })
  );
  res.json({ rolls });
});

app.get("/api/rooms/:roomId/rules", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const role = roomRole(req.account!.id, roomId);
  if (!role) return res.status(404).json({ error: "Room not found." });
  const system = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId)!.system;
  res.type("text/markdown").send(rulesMarkdown(system, role, roomSystemConfiguration(roomId)?.resolved.configuration));
});

const clientDist = projectFile("client", "dist");
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get("/{*splat}", (_req, res) => res.sendFile("index.html", { root: clientDist }));
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof DicePhysicsError) return res.status(400).json({ error: error.message });
  logger.error("Request failed", { error: error instanceof Error ? error.message : String(error) });
  res.status(500).json({ error: "The server could not complete that request." });
});

const server = http.createServer(app);
attachRealtime(server);
server.listen(config.port, process.env.HOST ?? "0.0.0.0", () =>
  logger.info("The Devil's Toys is ready", { port: config.port, dataDir: config.dataDir })
);
