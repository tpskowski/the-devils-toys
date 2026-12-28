import { throwMercurialDice } from "./dcc-mercurial-dice.js";
import { manualDccBuild } from "./dcc-manual-build.js";
import type { DccAdvancement } from "@devils-toys/shared";
import { createHash, randomInt } from "node:crypto";
import { tablesForSystem } from "./table-sets.js";
import { finishFunnelLanguages, rollFunnelCharacter } from "./dcc-funnel.js";
import { belongsToRoom, characterRoomLinks } from "./character-rooms.js";
import { characterSheetDefaults, refuseSheetChoices } from "./sheet-choices.js";
import { systemForRoom } from "./system-composition.js";
import {
  CREATION_CHOICE_MAX,
  CREATION_ENTRY_MAX,
  CREATION_SELECTION_MAX,
  weaponOverrideKey,
  ratingSelectionError,
  recoveryOption,
  eligibleCreationEntries,
  creationMarkLimit,
  chosenCreationEntries,
  entryMarkLimit,
  entryMarkState
} from "@devils-toys/shared";
import {
  characterAdmission,
  characterRules,
  availableCharacterContexts,
  newRoomCharacterRules,
  removeIncompatibleActivations,
  gmCharacterScope,
  roomCharacterScope
} from "./character-context.js";
import { characterRuleContextSchema } from "./system-schema.js";
import {
  characterSheet,
  publicCharacterLink,
  characterLink,
  missingSharedField,
  linkedCharacterIds,
  prepareLinkedSheetWrite,
  saveLinkedSheetWrite,
  detachCharacterForDeletion,
  LinkedCharacterConflict
} from "./character-links.js";
import { roomSystemConfiguration } from "./system-composition.js";
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import multer from "multer";
import { checkUploadedFile, readMaintenance, maintenanceResponse } from "./maintenance.js";
import { z } from "zod";
import {
  CREATION_NAME_KEY,
  dccCopper,
  catalogGear,
  initializeDccInventory,
  readGear,
  gearPatch,
  validInventory,
  dccStartingStock,
  dccPurse,
  dccWallet,
  characterEntryChoices,
  concurrentCharacterFields,
  coreStartingSheet,
  creationEntryFrom,
  creationStepEntryField,
  type CharacterCreationDefinition,
  type CharacterEntry,
  type CreationDraft,
  type CreationStep,
  type CreationStepRecord,
  type CreationWrite,
  type RoomRole,
  type SystemId
} from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth, roomRole } from "./auth.js";
import { config } from "./config.js";
import { redirectPreviewImage } from "./image-cache.js";
import { storedUploadBytes } from "./upload-usage.js";
import { characterItemsFor } from "./character-items.js";
import { coreCarriedWeapons } from "./core-gear.js";
import { placeCrewKit } from "./crew-kit.js";
import { all, db, one } from "./db.js";
import { inGameDisplayName } from "./display-name.js";
import {
  portraitImageTypes,
  PORTRAIT_UPLOAD_LIMIT_BYTES,
  removeStoredPortrait,
  removeUploadedPortrait,
  validPortraitFile
} from "./portrait-files.js";
import { broadcastRoom, refreshRoomPresence } from "./realtime.js";
import { presentDice, withRoomDice } from "./dice-3d.js";
import { PendingPhysics } from "./dice-physics.js";
import type { DiceResult } from "./dice.js";
import { advanceRating, rollDice } from "./dice.js";
import { characterWarningsFor, rulesMarkdown, systemOrThrow } from "./systems.js";
import { characterVicesFor } from "./character-vices.js";
import {
  applyCreationWrite,
  availableCreationSteps,
  stowEditableResult,
  guidedCreationIssues,
  changedDerivedRatings,
  creationRatingReview,
  creationTotals,
  matchCatalogueItem,
  performCreationStep,
  readCreationDraft,
  refuseScoreAssignment,
  resolveCreationDefinition,
  replaceCreationEntries,
  revertCreationWrite,
  scoreAssignment
} from "./character-creation.js";

function funnelTables(system: string, roomId: number, role: RoomRole) {
  const rules = systemOrThrow(system).dccAdvancement?.creation;
  if (!rules) return [];
  const required = new Set([
    rules.occupationTable,
    rules.equipmentTable,
    rules.augurTable,
    ...Object.values(rules.languageTables)
  ]);
  const tables = tablesForSystem(system, roomSystemConfiguration(roomId)?.resolved.configuration).filter(
    (table) => required.has(table.id) && (role === "gm" || table.classification === "player")
  );
  return tables.length === required.size ? tables : [];
}

export const characterRouter = express.Router();

export interface CharacterRow {
  rule_context_json?: string | null;
  id: number;
  system: SystemId;
  owner_account_id: number | null;
  owner_username: string | null;
  pool_room_id: number | null;
  name: string;
  sheet_json: string;
  portrait_filename: string | null;
  portrait_stored_name: string | null;
  portrait_mime_type: string | null;
  portrait_size: number | null;
  /** The creation draft, or NULL for a character that was never built or has finished being built. */
  creation_json: string | null;
  updated_at: string;
}

const sheetSchema = z.record(z.unknown()).refine((value) => JSON.stringify(value).length <= 250_000, {
  message: "Character data is too large."
});

const coreHeroChoices = z
  .object({
    role: z.string().min(1).max(160),
    trope: z.string().min(1).max(160),
    tropeAttribute: z.string().min(1).max(40),
    age: z.enum(["Young", "Adult", "Old"]),
    job: z.string().trim().max(160),
    catchphrase: z.string().trim().max(240),
    flaw: z.string().trim().max(240),
    freeSkills: z.array(z.string().min(1).max(40)).length(2),
    roleFeats: z.array(z.string().min(1).max(160)).min(1).max(2),
    tropeFeat: z.string().min(1).max(160),
    oldFeat: z.string().min(1).max(160).optional(),
    experience: z.string().trim().max(160).optional(),
    gear: z
      .array(z.object({ choice: z.number().int().nonnegative(), name: z.string().trim().max(120).optional() }).strict())
      .max(16)
  })
  .strict();

function coreCreationForRoom(roomId: number, system: SystemId) {
  const definition = systemOrThrow(system).coreHeroCreation;
  if (!definition) return;
  const configuration = roomSystemConfiguration(roomId)?.resolved;
  if (
    configuration &&
    (configuration.base.id !== "core" ||
      configuration.mechanics["recovery-resource"] !== "adrenaline" ||
      configuration.mechanics["end-of-hero"] !== "death-roulette")
  )
    return;
  return definition;
}

const uploadsDir = path.join(config.dataDir, "uploads");
const portraitUpload = multer({
  defParamCharset: "utf8",
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename(_req, file, callback) {
      callback(null, `${crypto.randomUUID()}${portraitImageTypes.get(file.mimetype) ?? ""}`);
    }
  }),
  limits: { fileSize: PORTRAIT_UPLOAD_LIMIT_BYTES, files: 1 },
  fileFilter(_req, file, callback) {
    if (portraitImageTypes.has(file.mimetype)) callback(null, true);
    else callback(new Error("Only PNG, JPEG, and WebP portraits are supported."));
  }
});

function roomContext(accountId: number, roomId: number) {
  const role = roomRole(accountId, roomId);
  if (!role) return;
  const room = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId);
  return room && { role, system: room.system };
}

function parseSheet(json: string) {
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function crewRollSource(accountId: number, roomId: number, characterId: number) {
  const row = findAccessibleCharacter(accountId, roomId, characterId)?.row;
  if (!row || row.system !== "boy-problems" || row.owner_account_id !== accountId) return;
  return { name: row.name, target: Number(parseSheet(row.sheet_json).number) };
}

export function publicCharacter(row: CharacterRow, roomId: number) {
  const system = systemForRoom(roomId);
  const advancement = system.dccAdvancement;
  const sheet = characterSheet(row);
  const creation = readCreationDraft(row.system, row.creation_json) ?? null;
  const ratingReview =
    creation && system.characterCreation
      ? creationRatingReview(system.characterCreation, creation, creationTarget(row))
      : {};
  const rules = characterRules(row, roomId, sheet);
  const activeBy = all<{ account_id: number; username: string }>(
    `SELECT m.account_id, a.username FROM memberships m
       JOIN accounts a ON a.id = m.account_id
       WHERE m.room_id = ? AND m.active_character_id = ? ORDER BY a.username`,
    roomId,
    row.id
  ).map((item) => ({
    accountId: item.account_id,
    username: item.username,
    displayName: inGameDisplayName(item.username, row.name)
  }));
  return {
    id: row.id,
    system: row.system,
    ownerAccountId: row.owner_account_id,
    ownerUsername: row.owner_username,
    poolRoomId: row.pool_room_id,
    name: row.name,
    sheet,
    ...(advancement && {
      coinUnits: Object.keys(advancement.creation.coinValues),
      abilityTable: { order: advancement.creation.abilityOrder, modifiers: advancement.modifiers }
    }),
    ...(advancement?.combat && {
      combatTraining: advancement.combat.classWeapons[String(sheet.class)] ?? [],
      backstabWeapons: advancement.combat.backstabClasses.includes(String(sheet.class))
        ? advancement.combat.backstabWeapons
        : undefined
    }),
    link: publicCharacterLink(row.id),
    lockedResolutions: rules.lockedResolutions,
    ...(rules.context
      ? { ruleContext: rules.context, requiredModules: rules.requiredModules, sheetDefinition: rules.sheetDefinition }
      : {}),
    portraitUrl: row.portrait_stored_name
      ? `/api/rooms/${roomId}/characters/${row.id}/portrait?v=${encodeURIComponent(row.portrait_stored_name)}`
      : null,
    portraitPreset: portraitPreset(row.system, sheet),
    portraitFilename: row.portrait_filename,
    warnings: characterWarningsFor(row.system, sheet),
    // What the builder has done so far, so a half-built character resumes where
    // it was left rather than starting again on a new phone. A draft naming
    // steps the system no longer declares comes back as a plain sheet.
    creation,
    ...(system.characterCreation?.guidedFinish && {
      creationIssues: guidedCreationIssues(system.characterCreation, creation ?? undefined, creationTarget(row))
    }),
    ...(usesCreationRevision(row.system, system.characterCreation?.guidedFinish) && {
      creationRevision: creationRevision(row)
    }),
    ...(Object.keys(ratingReview).length ? { ratingReview } : {}),
    activeBy,
    updatedAt: row.updated_at
  };
}

export function findVisibleCharacter(accountId: number, roomId: number, characterId: number) {
  const context = roomContext(accountId, roomId);
  if (!context) return;
  const row = one<CharacterRow>(
    `SELECT c.*, a.username AS owner_username FROM characters c
       LEFT JOIN accounts a ON a.id = c.owner_account_id
       JOIN rooms r ON r.id = ? WHERE c.id = ? AND c.system = ? AND ${roomCharacterScope}
       ${context.role === "gm" ? `AND ${gmCharacterScope}` : ""}`,
    roomId,
    characterId,
    context.system,
    ...(context.role === "gm" ? [accountId] : [])
  );
  if (!row || !characterAdmission(row, roomId).allowed) return;
  if (context.role === "player") {
    const activeInRoom = Boolean(
      one("SELECT 1 FROM memberships WHERE room_id = ? AND active_character_id = ?", roomId, row.id)
    );
    const visible =
      row.owner_account_id === accountId ||
      (row.owner_account_id === null && row.pool_room_id === roomId) ||
      activeInRoom;
    return visible ? { context, row } : undefined;
  }
  const ownerInRoom =
    row.owner_account_id !== null &&
    Boolean(one("SELECT 1 FROM memberships WHERE room_id = ? AND account_id = ?", roomId, row.owner_account_id));
  return row.pool_room_id === roomId || ownerInRoom ? { context, row } : undefined;
}

export function findAccessibleCharacter(accountId: number, roomId: number, characterId: number) {
  const visible = findVisibleCharacter(accountId, roomId, characterId);
  if (!visible) return;
  if (visible.context.role === "player" && visible.row.owner_account_id !== accountId) return;
  return visible;
}

export function broadcastCharacterChange(row: Pick<CharacterRow, "system" | "owner_account_id" | "pool_room_id">) {
  const roomIds = new Set<number>();
  if (row.pool_room_id) roomIds.add(row.pool_room_id);
  if (row.owner_account_id) {
    for (const item of all<{ room_id: number }>(
      `SELECT m.room_id FROM memberships m JOIN rooms r ON r.id = m.room_id
         WHERE m.account_id = ? AND r.system = ?`,
      row.owner_account_id,
      row.system
    ))
      roomIds.add(item.room_id);
  }
  for (const roomId of roomIds) {
    broadcastRoom(roomId, { type: "characters-updated" });
    refreshRoomPresence(roomId);
  }
}

function packetSettings(system: string) {
  const creation = systemOrThrow(system).characterCreation;
  const guide = creation?.packetGuide;
  if (!creation || !guide) return;
  const packet = creation.steps.find((step) => step.id === guide.packetStep);
  if (packet?.kind !== "packet" || !packet.into?.field) return;
  return { ...guide, field: packet.into.field, steps: creation.steps };
}
function portraitPreset(system: string, sheet: Record<string, unknown>) {
  const library = systemOrThrow(system).portraits;
  const guide = library ? undefined : packetSettings(system);
  const field = library?.field ?? guide?.field;
  const profile = field && (library ?? guide?.presentation)?.profiles.find((p) => p.name === sheet[field]);
  return profile ? (profile.mirror ? ("mirror" as const) : profile.portrait) : undefined;
}

function reservation(system: string) {
  const definition = systemOrThrow(system);
  const rule = definition.classReservation;
  if (rule) {
    if (rule.exclusive === false) return;
    const field = definition.characterSheet.sections.flatMap((s) => s.fields).find((f) => f.key === rule.field);
    return { field: rule.field, values: rule.values ?? field?.options?.map((o) => o.value) ?? [], label: rule.label };
  }
  const guide = packetSettings(system);
  if (guide?.exclusive) return { field: guide.field, packetStep: guide.packetStep, label: "Choice" };
}

// Only expose declared public options, even for sheets the player cannot open.
function reservedChoices(roomId: number, self: number, system: string) {
  const guide = reservation(system);
  if (!guide) return new Map<string, string>();
  const allowed = new Set(
    guide.values ??
      resolveCreationDefinition(system, roomId)
        ?.steps.find(({ step }) => step.id === guide.packetStep)
        ?.options?.map((o) => o.name)
  );
  const occupied = new Map<string, string>();
  const rows = all<CharacterRow>(
    `SELECT c.* FROM characters c
     JOIN (${characterRoomLinks}) link ON link.character_id = c.id
     WHERE link.room_id = ? AND c.system = ? AND c.id <> ?
       AND (c.pool_room_id = ? OR c.owner_account_id IN
         (SELECT account_id FROM memberships WHERE room_id = ?))`,
    roomId,
    system,
    self,
    roomId,
    roomId
  );
  for (const row of rows) {
    const name = parseSheet(row.sheet_json)[guide.field];
    if (typeof name !== "string" || !allowed.has(name) || !characterAdmission(row, roomId).allowed) continue;
    const draft = readCreationDraft(row.system, row.creation_json);
    if (!draft || !occupied.has(name)) occupied.set(name, draft ? "In progress" : "Taken");
  }
  return occupied;
}

function choiceConflict(system: string) {
  const label = reservation(system)?.label ?? "Choice";
  return label + " already taken in this room.";
}

function choiceTaken(
  system: string,
  roomId: number,
  self: number,
  sheet: Record<string, unknown>,
  includeLinkedRooms = false,
  previous?: Record<string, unknown>
) {
  const guide = reservation(system);
  if (!guide || (previous && previous[guide.field] === sheet[guide.field])) return false;
  const name = sheet[guide.field];
  if (typeof name !== "string" || !name) return false;
  const rooms = new Set([roomId]);
  if (includeLinkedRooms) {
    for (const link of all<{ room_id: number }>(
      `SELECT room_id FROM (${characterRoomLinks}) WHERE character_id = ?`,
      self
    ))
      rooms.add(link.room_id);
  }
  return [...rooms].some((id) => reservedChoices(id, self, system).has(name));
}

// Remove only the old packet's contributions. Preserve manual cards and shared story fields.
function resetPacket(
  guide: NonNullable<ReturnType<typeof packetSettings>>,
  sheet: Record<string, unknown>,
  draft: CreationDraft
) {
  for (const id of guide.resetSteps) {
    const step = guide.steps.find((s) => s.id === id);
    const record = draft.steps[id];
    if (step?.kind === "grant" && record?.applied && !record.skipped)
      Object.assign(sheet, revertCreationWrite(sheet, record.applied));
    if (step?.kind === "text") sheet[step.field] = "";
    delete draft.steps[id];
  }
}

characterRouter.get("/rooms/:roomId/characters", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = roomContext(req.account!.id, roomId);
  if (!context) return res.status(404).json({ error: "Room not found." });
  if (req.query.reservedFor !== undefined) {
    const self = Number(req.query.reservedFor);
    if (!Number.isSafeInteger(self) || !findAccessibleCharacter(req.account!.id, roomId, self))
      return res.status(404).json({ error: "Character not found." });
    return res.json({ occupied: [...reservedChoices(roomId, self, context.system)] });
  }
  const select = `SELECT c.*, a.username AS owner_username FROM characters c
    LEFT JOIN accounts a ON a.id = c.owner_account_id JOIN rooms r ON r.id = ?`;
  const rows =
    context.role === "gm"
      ? all<CharacterRow>(
          `${select} WHERE ${roomCharacterScope} AND ${gmCharacterScope} AND c.system = ? AND (c.pool_room_id = ? OR c.owner_account_id IN
            (SELECT account_id FROM memberships WHERE room_id = ?)) ORDER BY c.owner_account_id IS NULL, a.username, c.name`,
          roomId,
          req.account!.id,
          context.system,
          roomId,
          roomId
        )
      : all<CharacterRow>(
          `${select} WHERE ${roomCharacterScope} AND c.system = ? AND (c.owner_account_id = ? OR
            (c.owner_account_id IS NULL AND c.pool_room_id = ?) OR
            c.id IN (SELECT active_character_id FROM memberships
              WHERE room_id = ? AND active_character_id IS NOT NULL))
            ORDER BY c.owner_account_id IS NULL, a.username, c.name`,
          roomId,
          context.system,
          req.account!.id,
          roomId,
          roomId
        );
  const activeCharacterId = one<{ active_character_id: number | null }>(
    "SELECT active_character_id FROM memberships WHERE room_id = ? AND account_id = ?",
    roomId,
    req.account!.id
  )?.active_character_id;
  const admitted: CharacterRow[] = [];
  const unavailableCharacters = [];
  for (const row of rows) {
    const admission = characterAdmission(row, roomId);
    if (admission.allowed) {
      admitted.push(row);
    } else if (
      context.role === "gm" ||
      row.owner_account_id === req.account!.id ||
      (row.owner_account_id === null && row.pool_room_id === roomId)
    ) {
      unavailableCharacters.push({ id: row.id, name: row.name, reason: admission.reason });
    }
  }
  res.json({
    dccFunnel: funnelTables(context.system, roomId, context.role).length > 0,
    dccAdvancement: systemOrThrow(context.system).dccAdvancement,
    coreHeroCreation: coreCreationForRoom(roomId, context.system),
    coreAdvancements: all(
      "SELECT id, character_id AS characterId, milestone, label FROM core_advancement_grants WHERE room_id = ? AND result_json IS NULL",
      roomId
    ),
    characters: admitted.map((row) => publicCharacter(row, roomId)),
    unavailableCharacters,
    ruleContextChoices: availableCharacterContexts(roomId),
    newCharacterContext: newRoomCharacterRules(context.system, roomId),
    entryCatalogues: characterEntryChoices(
      systemOrThrow(context.system),
      roomSystemConfiguration(roomId)?.resolved.configuration
    ),
    characterLinkChoices: roomSystemConfiguration(roomId)?.resolved.characterLinks,
    activeCharacterId:
      activeCharacterId && admitted.some((row) => row.id === activeCharacterId) ? activeCharacterId : null,
    partyLabel: systemOrThrow(context.system).partyLabel,
    sheetDefinition: systemForRoom(roomId).characterSheet,
    portraits: systemOrThrow(context.system).portraits,
    classReservation: systemOrThrow(context.system).classReservation,
    nameGenerator: systemOrThrow(context.system).nameGenerator,
    itemCatalogue: characterItemsFor(context.system, roomId),
    viceCatalogue: systemOrThrow(context.system).viceCatalog ? characterVicesFor(context.system) : [],
    // Null for a system that declares no creation, which is a system whose New
    // character button is the only door there has ever been and still works.
    creationDefinition: resolveCreationDefinition(context.system, roomId)
  });
});

function prepareStartingSheet(sheet: Record<string, unknown>, rules: DccAdvancement, target: 0 | 1 | 2) {
  sheet.dccBuildLevel = target;
  if (!target) return;
  if (
    !Object.values(rules.classes).every(
      (cls) => cls.startingGold && (target === 1 || cls.startingGold.levelTwoBonus !== undefined)
    )
  )
    throw new Error(`Install starting gold rules for level ${target} to build this character.`);
  sheet.xp = rules.xp[0];
  // Retain occupational trade goods when class wealth replaces the funnel purse.
  if (rules.creation.levelOneStart.replaceStartingPurse)
    sheet.treasure = String(sheet.treasure).split(" + ").slice(1).join(" + ");
  if (rules.creation.levelOneStart.omitRandomEquipment)
    sheet.equipment = String(sheet.equipment).split("\n").slice(1).join("\n");
}

characterRouter.post("/rooms/:roomId/instafunnel", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = roomContext(req.account!.id, roomId);
  if (!context) return res.status(404).json({ error: "Room not found." });
  const rules = systemOrThrow(context.system).dccAdvancement;
  const tables = funnelTables(context.system, roomId, context.role);
  if (!rules?.creation.instafunnel || !tables.length)
    return res.status(403).json({ error: "Instafunnel is unavailable in this room." });
  const alignments = Object.keys(rules.creation.alignmentDescriptions);
  try {
    const target = z
      .union([z.literal(1), z.literal(2)])
      .default(1)
      .parse(req.body?.level);
    const candidates = Array.from({ length: 4 }, () => {
      const sheet = rollFunnelCharacter(rules, tables, alignments[randomInt(alignments.length)]);
      prepareStartingSheet(sheet, rules, target);
      return sheet;
    });
    res.json({ candidates });
  } catch (cause) {
    res.status(400).json({ error: (cause as Error).message });
  }
});

const buildTarget = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const manualAnswers = z.record(z.string().max(200), z.union([z.string().max(200), z.number().int().safe()]));
function manualRoomBuild(
  room: number,
  context: { system: SystemId; role: RoomRole },
  target: 0 | 1 | 2,
  answers: Record<string, string | number>
) {
  const rules = systemOrThrow(context.system).dccAdvancement;
  if (!rules) throw new Error("This room has no DCC creation rules.");
  const classField = systemForRoom(room)
    .characterSheet.sections.flatMap((section) => section.fields)
    .find((field) => field.key === "class");
  return manualDccBuild(
    rules,
    funnelTables(context.system, room, context.role),
    target,
    answers,
    characterItemsFor(context.system, room),
    target === 2 ? rulesMarkdown(context.system, "player", roomSystemConfiguration(room)?.resolved.configuration) : "",
    classField?.options?.map((option) => option.value)
  );
}
characterRouter.post("/rooms/:roomId/manual-build-preview", requireAuth, async (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId);
  const context = roomContext(req.account!.id, room);
  if (!context) return res.status(404).json({ error: "Room not found." });
  const input = z
    .object({
      level: buildTarget,
      answers: manualAnswers,
      rollMercurialAt: z.union([z.literal(1), z.literal(2)]).optional()
    })
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid manual choices." });
  try {
    const { level, answers, rollMercurialAt } = input.data;
    let build = manualRoomBuild(room, context, level, answers);
    const rolled: Record<string, number> = {};
    const rolls: DiceResult[] = [];
    if (rollMercurialAt) {
      // Resolving 99 or 00 introduces follow-up dice. Keep resolving that batch in this request.
      for (;;) {
        const pending = build.fields.filter(
          (f) =>
            f.level === rollMercurialAt &&
            /^Mercurial (magic|extra): /.test(f.label) &&
            answers[f.key] === undefined &&
            rolled[f.key] === undefined
        );
        if (!pending.length) break;
        const batch = await throwMercurialDice(room, req.account!.id, new Map(pending.map((f) => [f.key, f.max!])));
        Object.assign(rolled, Object.fromEntries(batch.values));
        rolls.push(...batch.rolls);
        build = manualRoomBuild(room, context, level, { ...answers, ...rolled });
      }
    }
    res.json({
      fields: build.fields,
      mercurial: build.mercurial,
      rolled,
      diceAnimations: rolls.flatMap((roll) => presentDice(room, req.account!.id, roll, "roller", "Mercurial magic"))
    });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

characterRouter.post("/rooms/:roomId/characters", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = roomContext(req.account!.id, roomId);
  if (!context) return res.status(404).json({ error: "Room not found." });
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(80),
      sheet: sheetSchema.default({}),
      startCreation: z.boolean().optional(),
      dccFunnel: z.boolean().optional(),
      dccBuildLevel: buildTarget.optional(),
      dccManual: manualAnswers.optional(),
      dccAlignment: z.string().trim().min(1).max(160).optional(),
      coreHero: coreHeroChoices.optional(),
      unassigned: z.boolean().default(false),
      ruleContext: characterRuleContextSchema.optional()
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid character." });
  if (parsed.data.unassigned && context.role !== "gm")
    return res.status(403).json({ error: "Only the room GM can create an unassigned character." });
  let contextRules;
  let requestedSheet = parsed.data.sheet;
  try {
    const buildLevel = parsed.data.dccBuildLevel;
    if (parsed.data.dccManual) {
      if (
        buildLevel === undefined ||
        parsed.data.dccFunnel ||
        parsed.data.coreHero ||
        Object.keys(requestedSheet).length
      )
        throw new Error("Choose a starting level for manual creation.");
      const built = manualRoomBuild(roomId, context, buildLevel, parsed.data.dccManual);
      if (built.fields.some((field) => parsed.data.dccManual![field.key] !== field.value))
        throw new Error("Review the current choices before continuing.");
      requestedSheet = built.sheet;
    } else if (parsed.data.dccFunnel || parsed.data.dccAlignment || buildLevel !== undefined) {
      const advancement = systemOrThrow(context.system).dccAdvancement;
      if (!advancement || parsed.data.coreHero || Object.keys(requestedSheet).length)
        return res.status(400).json({ error: "The level 0 roller requires a new DCC character." });
      if (
        parsed.data.dccAlignment &&
        !Object.hasOwn(advancement.creation.alignmentDescriptions, parsed.data.dccAlignment)
      )
        return res.status(400).json({ error: "Unknown starting alignment." });
      const tables = funnelTables(context.system, roomId, context.role);
      if (!tables.length) return res.status(403).json({ error: "The starting tables are unavailable in this room." });
      requestedSheet = rollFunnelCharacter(advancement, tables, parsed.data.dccAlignment);
      if (buildLevel !== undefined) prepareStartingSheet(requestedSheet, advancement, buildLevel);
    }
    if (parsed.data.coreHero) {
      const creation = coreCreationForRoom(roomId, context.system);
      if (!creation || parsed.data.ruleContext || Object.keys(requestedSheet).length)
        return res.status(400).json({ error: "Guided Core creation requires a Core room and its default Hero rules." });
      const startingSheet = coreStartingSheet(creation, parsed.data.coreHero, (inventory) => {
        const definition = systemForRoom(roomId).characterSheet;
        return new Set(
          coreCarriedWeapons(roomId, definition, { inventory })
            .filter(({ singleShot }) => !singleShot)
            .map(({ index }) => index)
        );
      });
      const feats =
        systemOrThrow(context.system).entryCatalogues?.find(({ fieldKey }) => fieldKey === "feats")?.options ?? [];
      requestedSheet = {
        ...startingSheet,
        feats: startingSheet.feats.map((feat) => {
          const option = feats.find(({ id }) => id === feat.catalogueId);
          if (!option) throw new Error(`The Feat catalogue is missing ${feat.title}.`);
          return { ...feat, text: option.text };
        })
      };
    }
    if (parsed.data.ruleContext && !systemOrThrow(context.system).composition)
      return res.status(400).json({ error: "This system does not offer character rule contexts." });
    const requested = parsed.data.ruleContext ?? newRoomCharacterRules(context.system, roomId);
    contextRules = characterRules(
      { id: 0, system: context.system, sheet_json: "{}" },
      roomId,
      requestedSheet,
      requested
    );
    if (contextRules.missingModules.length)
      return res.status(409).json({
        error: "Enable this character’s required rules before creating it.",
        missingModules: contextRules.missingModules
      });
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  const definition = { ...systemForRoom(roomId), characterSheet: contextRules.sheetDefinition };
  const initialSheet = { ...characterSheetDefaults(definition.characterSheet), ...requestedSheet };
  // Make the first screen resumable even if the tab closes before its first action.
  let creation: CreationDraft | undefined;
  if (parsed.data.startCreation) {
    if (!definition.characterCreation || Object.keys(requestedSheet).length || parsed.data.unassigned)
      return res.status(400).json({ error: "Start the builder with a new character." });
    creation = newCreationDraft(context.system, definition.characterCreation);
  }
  if (choiceTaken(context.system, roomId, 0, initialSheet))
    return res.status(409).json({ error: choiceConflict(context.system) });
  const gearError = initializeDccInventory(initialSheet, definition.dccAdvancement);
  if (gearError) return res.status(400).json({ error: gearError });
  const choiceError = refuseSheetChoices(definition.characterSheet, initialSheet);
  if (choiceError) return res.status(400).json({ error: choiceError });
  const ownerId = parsed.data.unassigned ? null : req.account!.id;
  const poolRoomId = parsed.data.unassigned ? roomId : null;
  db.exec("BEGIN");
  try {
    const result = db
      .prepare(
        `INSERT INTO characters (system, owner_account_id, pool_room_id, origin_room_id, created_by, name, sheet_json, rule_context_json, creation_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        context.system,
        ownerId,
        poolRoomId,
        roomId,
        req.account!.id,
        parsed.data.name,
        JSON.stringify(initialSheet),
        contextRules.context ? JSON.stringify(contextRules.context) : null,
        creation ? JSON.stringify(creation) : null
      );
    const characterId = Number(result.lastInsertRowid);
    if (context.role === "player" && ownerId === req.account!.id)
      db.prepare(
        `UPDATE memberships SET active_character_id = ?
         WHERE room_id = ? AND account_id = ? AND active_character_id IS NULL`
      ).run(characterId, roomId, req.account!.id);
    db.exec("COMMIT");
    const row = one<CharacterRow>(
      `SELECT c.*, a.username AS owner_username FROM characters c
       LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
      characterId
    )!;
    broadcastCharacterChange(row);
    res.status(201).json({ character: publicCharacter(row, roomId) });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

characterRouter.post(
  [
    "/rooms/:roomId/characters/:characterId/finish-build",
    "/rooms/:roomId/characters/:characterId/shop",
    "/rooms/:roomId/characters/:characterId/possessions"
  ],
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = Number(req.params.roomId),
      characterId = Number(req.params.characterId);
    const account = req.account!.id;
    const access = findAccessibleCharacter(account, roomId, characterId);
    const rules = access && systemOrThrow(access.row.system).dccAdvancement?.creation;
    if (!access || !rules) return res.status(404).json({ error: "Character builder unavailable." });
    const sheet = characterSheet(access.row);
    const adding = /\/possessions\/?$/.test(req.path);
    const shopping = adding || /\/shop\/?$/.test(req.path);
    const building = [0, 1, 2].some((level) => sheet.dccBuildLevel === level);
    if (sheet.dccPendingAlignment || (shopping ? building : !building || sheet.dccBuildLevel !== sheet.level))
      return res
        .status(409)
        .json({ error: "Complete the alignment and class steps before outfitting this character." });
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        purchases: z.record(z.number().int().positive().safe())
      })
      .safeParse(req.body);
    if (!input.success || (!shopping && !input.data.name))
      return res.status(400).json({ error: "Invalid character name or purchase quantities." });
    if (shopping && !Object.keys(input.data.purchases).length)
      return res.status(400).json({ error: "Select at least one item." });
    const wallet = dccWallet(String(sheet.treasure ?? ""), rules);
    let copper = wallet.copper;
    const patch: Record<string, unknown> = shopping ? {} : { dccBuildLevel: undefined };
    const stock = characterItemsFor(access.row.system, roomId);
    const catalog = dccStartingStock(stock, rules);
    const advancement = systemOrThrow(access.row.system).dccAdvancement!;
    const inventory = advancement.inventory ? [...readGear(sheet, stock.equipment ?? [], advancement)] : undefined;
    for (const [id, quantity] of Object.entries(input.data.purchases)) {
      const item = catalog.find((entry) => entry.id === id);
      const price = item && dccCopper(item.cost, rules);
      if (!item) return res.status(400).json({ error: "That item is unavailable." });
      if (!adding) {
        if (!price || copper === undefined || price * quantity > copper)
          return res.status(400).json({ error: "A purchase is unavailable or exceeds the character’s purse." });
        copper -= price * quantity;
      }
      if (inventory) {
        inventory.push(catalogGear(item, advancement, crypto.randomUUID(), quantity));
        continue;
      }
      const field = item.weapon ? "weapons" : "equipment";
      const entry = item.label + (quantity > 1 ? " × " + quantity : "");
      patch[field] = [patch[field] ?? sheet[field], entry].filter(Boolean).join("\n");
    }
    if (inventory) patch.dccInventory = inventory;
    if (!adding && Object.keys(input.data.purchases).length && copper !== undefined)
      patch.treasure = [dccPurse(copper, rules), wallet.other].filter(Boolean).join(" + ");
    const result = updateCharacter(account, roomId, characterId, {
      name: shopping ? undefined : input.data.name,
      expectedSheetJson: access.row.sheet_json,
      sheetPatch: patch
    });
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    res.json(result);
  }
);

characterRouter.post("/rooms/:roomId/characters/:characterId/spend", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId),
    characterId = Number(req.params.characterId);
  const accountId = req.account!.id;
  const access = findAccessibleCharacter(accountId, roomId, characterId);
  if (!access) return res.status(404).json({ error: "Character not found." });
  const input = z
    .object({
      field: z.string(),
      option: z.string(),
      expected: z.number().int().nonnegative().safe(),
      requestId: z.string().uuid()
    })
    .strict()
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a resource cost on the sheet." });
  const { field, option, expected, requestId } = input.data;
  const requestJson = JSON.stringify([roomId, accountId, field, option, expected]);
  const prior = one<{ request_json: string }>(
    "SELECT request_json FROM character_resource_spends WHERE character_id=? AND request_id=?",
    characterId,
    requestId
  );
  if (prior)
    return prior.request_json === requestJson
      ? res.json({ character: publicCharacter(access.row, roomId) })
      : res.status(409).json({ error: "This request was used for a different expenditure." });
  const sheet = characterSheet(access.row);
  const resource = characterRules(access.row, roomId, sheet)
    .sheetDefinition.sections.flatMap((s) => s.fields)
    .find((f) => f.key === field);
  const choice = resource?.spendOptions?.find((item) => item.label === option);
  if (!choice) return res.status(400).json({ error: "Choose a listed cost." });
  if (expected !== Number(sheet[field]))
    return res.status(409).json({ error: "Resource balance changed. Reopen the sheet." });
  if (choice.cost > expected) return res.status(400).json({ error: "Insufficient points for this cost." });
  const result = updateCharacter(accountId, roomId, characterId, {
    sheetPatch: { [field]: expected - choice.cost },
    expectedSheetJson: access.row.sheet_json,
    spendReceipt: { requestId, requestJson }
  });
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  return res.json(result);
});

characterRouter.post("/rooms/:roomId/characters/:characterId/recovery", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId),
    characterId = Number(req.params.characterId);
  const accountId = req.account!.id;
  const access = findAccessibleCharacter(accountId, roomId, characterId);
  if (!access) return res.status(404).json({ error: "Character not found." });
  const input = z
    .object({
      section: z.string(),
      option: z.string(),
      condition: z.string().optional(),
      bonuses: z.array(z.string()),
      lastReport: z.string(),
      requestId: z.string().uuid()
    })
    .strict()
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a recovery option." });
  const { section, option, condition, bonuses, lastReport, requestId } = input.data;
  const requestJson = JSON.stringify(["recovery", roomId, accountId, section, option, condition, bonuses, lastReport]);
  const prior = one<{ request_json: string }>(
    "SELECT request_json FROM character_resource_spends WHERE character_id=? AND request_id=?",
    characterId,
    requestId
  );
  if (prior)
    return prior.request_json === requestJson
      ? res.json({ character: publicCharacter(access.row, roomId) })
      : res.status(409).json({ error: "The request was already used." });
  const sheet = characterSheet(access.row);
  const sections = characterRules(access.row, roomId, sheet).sheetDefinition.sections;
  const recovery = sections.find((s) => s.id === section)?.recovery;
  const partial = recovery?.partial;
  const selected = partial?.options.find((c) => c.usedField === option);
  const choice = recovery && selected && recoveryOption(recovery, selected, sheet);
  if (!recovery || !partial || !choice) return res.status(400).json({ error: "Unknown recovery option." });
  if (sheet[choice.usedField] === true || String(sheet[partial.reportField] ?? "") !== lastReport)
    return res.status(409).json({ error: "Recovery usage changed. Review the sheet." });
  const allowed = choice.rolls.flatMap((r) => r.bonusDice ?? []);
  if (new Set(bonuses).size !== bonuses.length || bonuses.some((label) => !allowed.includes(label)))
    return res.status(400).json({ error: "Choose listed bonus dice." });
  const active = choice.clearOne ? recovery.clear.filter((key) => sheet[key] === true) : [];
  if (active.length ? !condition || !active.includes(condition) : condition !== undefined)
    return res.status(400).json({ error: "Choose one current condition to clear." });
  const fields = sections.flatMap((s) => s.fields);
  const label = (key: string) => fields.find((f) => f.key === key)?.label ?? key;
  const patch: Record<string, unknown> = { [choice.usedField]: true };
  const report = [choice.label, ...bonuses];
  for (const roll of choice.rolls) {
    const pool = recovery.pools.find((p) => p.current === roll.current)!;
    const current = sheet[pool.current],
      maximum = sheet[pool.maximum];
    if (
      [current, maximum].some(
        (n) =>
          (typeof n !== "number" && typeof n !== "string") ||
          !String(n).trim() ||
          !Number.isSafeInteger(Number(n)) ||
          Number(n) < 0
      ) ||
      Number(current) > Number(maximum)
    )
      return res.status(400).json({ error: "Check the current and maximum values before recovery." });
    const count = 1 + (roll.bonusDice ?? []).filter((b) => bonuses.includes(b)).length;
    const dice = rollDice(count + "d" + roll.sides);
    patch[pool.current] = Math.min(Number(maximum), Number(current) + dice.total);
    report.push(`${label(pool.current)}: ${dice.rolls.join(" + ")} · ${current} → ${patch[pool.current]}`);
  }
  if (condition) {
    patch[condition] = false;
    report.push(label(condition));
  }
  patch[partial.reportField] = report.join("\n");
  const result = updateCharacter(accountId, roomId, characterId, {
    sheetPatch: patch,
    expectedSheetJson: access.row.sheet_json,
    spendReceipt: { requestId, requestJson }
  });
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  return res.json(result);
});

characterRouter.post("/rooms/:roomId/characters/:characterId/entry-marks", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId),
    characterId = Number(req.params.characterId);
  const access = findAccessibleCharacter(req.account!.id, roomId, characterId);
  if (!access) return res.status(404).json({ error: "Character not found." });
  const input = z
    .object({ field: z.string(), expected: z.array(z.unknown()), marked: z.array(z.number().int().nonnegative()) })
    .strict()
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose entries from this sheet." });
  const sheet = characterSheet(access.row);
  const field = characterRules(access.row, roomId, sheet)
    .sheetDefinition.sections.flatMap((s) => s.fields)
    .find((f) => f.key === input.data.field);
  const rule = field?.entryMarking;
  if (!rule || !field) return res.status(400).json({ error: "This field has no marking action." });
  const entries = sheet[field.key];
  if (!Array.isArray(entries) || JSON.stringify(entries) !== JSON.stringify(input.data.expected))
    return res.status(409).json({ error: "The entries changed. Reopen the sheet." });
  const selected = new Set(input.data.marked);
  if (
    selected.size !== input.data.marked.length ||
    selected.size > entryMarkLimit(rule, sheet) ||
    [...selected].some(
      (i) =>
        typeof entries[i]?.title !== "string" ||
        !entries[i].title.trim() ||
        typeof entries[i]?.text !== "string" ||
        !entryMarkState(entries[i].text, rule).category
    )
  )
    return res.status(400).json({ error: "Choose eligible entries within the current limit." });
  const next = entries.map((entry, i) => {
    if (typeof entry?.text !== "string") return entry;
    const { category, marked } = entryMarkState(entry.text, rule);
    if (!category || marked === selected.has(i)) return entry;
    return {
      ...entry,
      text: entry.text.replace(/^[^\r\n]*/, () => category + (selected.has(i) ? " · " + rule.label : ""))
    };
  });
  const result = updateCharacter(req.account!.id, roomId, characterId, {
    sheetPatch: { [field.key]: next },
    expectedSheetJson: access.row.sheet_json
  });
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  return res.json(result);
});

characterRouter.post(
  "/rooms/:roomId/characters/:characterId/advancement",
  requireAuth,
  (req: AuthedRequest, res, next) => {
    // Existing clients use this URL for both sheet sections and Core milestone grants.
    if (req.body?.section === undefined) return next("route");
    const roomId = Number(req.params.roomId),
      characterId = Number(req.params.characterId);
    const access = findAccessibleCharacter(req.account!.id, roomId, characterId);
    if (!access) return res.status(404).json({ error: "Character not found." });
    const input = z
      .object({ section: z.string(), ratings: z.record(z.string(), z.number()), lastReport: z.string() })
      .strict()
      .safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Choose the marked skills to advance." });
    const sheet = characterSheet(access.row);
    const sections = characterRules(access.row, roomId, sheet).sheetDefinition.sections;
    const rule = sections.find((section) => section.id === input.data.section)?.advancement;
    if (!rule) return res.status(400).json({ error: "This sheet has no advancement action here." });
    const marked = rule.ratings.filter((key) => sheet[key + rule.markSuffix] === true);
    if (
      !marked.length ||
      marked.length !== Object.keys(input.data.ratings).length ||
      marked.some((key) => input.data.ratings[key] !== Number(sheet[key] ?? 0)) ||
      input.data.lastReport !== String(sheet[rule.reportField] ?? "")
    )
      return res.status(409).json({ error: "Marks or ratings changed. Reopen the sheet before advancing." });
    if (
      marked.some(
        (key) => !Number.isInteger(Number(sheet[key])) || Number(sheet[key]) < 1 || Number(sheet[key]) > rule.maximum
      )
    )
      return res.status(400).json({ error: "Each marked skill needs a learned rating within its allowed range." });
    const patch: Record<string, unknown> = {};
    const report: string[] = [];
    const fields = sections.flatMap((section) => section.fields);
    let rewards = 0;
    for (const key of marked) {
      const before = Number(sheet[key]);
      const face = rollDice("1d" + rule.sides).total;
      const { after, earned } = advanceRating(face, before, rule.maximum);
      patch[key] = after;
      patch[key + rule.markSuffix] = false;
      if (earned) rewards++;
      report.push(
        `${fields.find((field) => field.key === key)?.label ?? key}: ${face} · ${before} → ${after}${earned ? " (reward earned)" : ""}`
      );
    }
    patch[rule.reportField] = report.join("\n");
    if (rewards) patch[rule.rewardField] = (Number(sheet[rule.rewardField]) || 0) + rewards;
    const result = updateCharacter(req.account!.id, roomId, characterId, {
      sheetPatch: patch,
      expectedSheetJson: access.row.sheet_json
    });
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  }
);

// Merge ordinary field edits with the stored sheet on the server. Run the full
// sheet checks, including inventory revisions and linked character validation.
characterRouter.patch("/rooms/:roomId/characters/:characterId/fields", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const access = findAccessibleCharacter(req.account!.id, roomId, characterId);
  if (access?.context.role !== "gm") return res.status(404).json({ error: "Character not found." });
  const fields = sheetSchema.safeParse(req.body);
  if (!fields.success || !Object.keys(fields.data).length)
    return res.status(400).json({ error: "Supply one or more sheet fields." });
  const current = characterSheet(access.row);
  if (Object.keys(fields.data).some((key) => !Object.hasOwn(current, key)))
    return res.status(400).json({ error: "Choose existing fields from this character's sheet." });
  const sheet = { ...current, ...fields.data };
  // Overrides belong to the item in a slot. Do not transfer them to a
  // replacement item when a partial edit only supplies the list.
  for (const { key } of characterRules(access.row, roomId, current).sheetDefinition.lists) {
    const records = weaponOverrideKey(key);
    if (!Object.hasOwn(fields.data, key) || Object.hasOwn(fields.data, records)) continue;
    const previous = current[key];
    const next = sheet[key];
    const overrides = current[records];
    if (!Array.isArray(overrides)) continue;
    const kept = overrides.map((record, index) =>
      Array.isArray(previous) && Array.isArray(next) && index < next.length && next[index] === previous[index]
        ? record
        : null
    );
    while (kept.length && kept[kept.length - 1] == null) kept.pop();
    if (kept.length) sheet[records] = kept;
    else delete sheet[records];
  }
  const result = updateCharacter(req.account!.id, roomId, characterId, {
    sheet,
    expectedSharedFields: current,
    expectedSheetJson: access.row.sheet_json
  });
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

characterRouter.patch("/rooms/:roomId/characters/:characterId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(80).optional(),
      sheet: sheetSchema.optional(),
      dccArmorTotalsApplied: z.boolean().optional(),
      startingAlignment: z.string().trim().min(1).max(160).optional(),
      expectedMeterCounts: sheetSchema.optional(),
      expectedEncounterValues: sheetSchema.optional(),
      expectedSharedFields: sheetSchema.optional(),
      ruleContext: characterRuleContextSchema.optional(),
      expectedRuleContext: characterRuleContextSchema.optional()
    })
    .refine(
      (value) =>
        value.startingAlignment !== undefined ||
        value.name !== undefined ||
        value.sheet !== undefined ||
        value.ruleContext !== undefined
    )
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid character." });
  const result = updateCharacter(req.account!.id, roomId, characterId, parsed.data);
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

export function updateCharacter(
  accountId: number,
  roomId: number,
  characterId: number,
  changes: {
    name?: string;
    sheet?: Record<string, unknown>;
    sheetPatch?: Record<string, unknown>;
    dccArmorTotalsApplied?: boolean;
    startingAlignment?: string;
    expectedSheetJson?: string;
    spendReceipt?: { requestId: string; requestJson: string };
    expectedMeterCounts?: Record<string, unknown>;
    expectedEncounterValues?: Record<string, unknown>;
    expectedSharedFields?: Record<string, unknown>;
    ruleContext?: import("@devils-toys/shared").CharacterRuleContext;
    expectedRuleContext?: import("@devils-toys/shared").CharacterRuleContext;
  },
  // Synchronous writes that must commit with the sheet (for example, a Luck spend in chat).
  beforeCommit?: () => boolean
): { character: ReturnType<typeof publicCharacter> } | { error: string; status: number } {
  const accessible = findAccessibleCharacter(accountId, roomId, characterId);
  if (!accessible) return { error: "Character not found.", status: 404 };
  if (changes.startingAlignment !== undefined) {
    const current = characterSheet(accessible.row);
    if (!systemOrThrow(accessible.row.system).dccAdvancement || !current.dccPendingAlignment)
      return { error: "This character has no pending starting alignment.", status: 409 };
    changes = {
      ...changes,
      sheetPatch: { alignment: changes.startingAlignment },
      expectedSheetJson: accessible.row.sheet_json
    };
  }

  const name = changes.name === undefined ? undefined : changes.name.trim();
  if (name !== undefined && (!name || name.length > 80))
    return { error: "Character names must be between 1 and 80 characters.", status: 400 };

  let sheet: Record<string, unknown> | undefined;
  if (changes.sheet !== undefined && !sheetSchema.safeParse(changes.sheet).success)
    return { error: "Invalid character data.", status: 400 };
  if (changes.sheetPatch !== undefined && !sheetSchema.safeParse(changes.sheetPatch).success)
    return { error: "Invalid character data.", status: 400 };
  if (changes.sheet !== undefined) sheet = changes.sheet;
  if (changes.sheetPatch !== undefined) sheet = { ...characterSheet(accessible.row), ...changes.sheetPatch };
  let updatedDraft: CreationDraft | undefined;
  const guide = packetSettings(accessible.row.system);
  if (sheet && choiceTaken(accessible.row.system, roomId, characterId, sheet, true, characterSheet(accessible.row)))
    return { error: choiceConflict(accessible.row.system), status: 409 };
  if (sheet && guide) {
    const previous = characterSheet(accessible.row)[guide.field];
    if (previous !== sheet[guide.field]) {
      updatedDraft = readCreationDraft(accessible.row.system, accessible.row.creation_json);
      if (updatedDraft) {
        if (previous) resetPacket(guide, sheet, updatedDraft);
        delete updatedDraft.steps[guide.packetStep];
        updatedDraft.stepId = guide.packetStep;
      }
    }
  }
  const gearRules = sheet && systemOrThrow(accessible.row.system).dccAdvancement;
  if (sheet && gearRules?.inventory) {
    const previous = characterSheet(accessible.row);
    if (changes.sheet && previous.dccGearRevision !== sheet.dccGearRevision)
      return {
        error: "Inventory or treasure changed in another view. Reload the character before saving.",
        status: 409
      };
    if (previous.dccInventory !== undefined && sheet.dccInventory === undefined)
      return { error: "Reload this character before replacing its inventory.", status: 409 };
    const gearChanged = JSON.stringify(previous.dccInventory) !== JSON.stringify(sheet.dccInventory);
    if (gearChanged && sheet.dccInventory !== undefined) {
      if (!validInventory(sheet.dccInventory))
        return { error: "Check your inventory values and equipped armor.", status: 400 };
      const before = readGear(previous, characterItemsFor(accessible.row.system, roomId).equipment ?? [], gearRules);
      const patch = gearPatch(previous, before, sheet.dccInventory, gearRules);
      // Older clients echo the previous totals when swapping gear. Preserve explicit
      // edits independently, including an editor adjustment that exactly offsets the gear.
      for (const key of ["armorClass", "speed"]) {
        if (
          changes.sheet &&
          Object.hasOwn(changes.sheet, key) &&
          (changes.dccArmorTotalsApplied || changes.sheet[key] !== previous[key])
        )
          delete patch[key];
      }
      sheet = { ...sheet, ...patch };
    }
    if (gearChanged || previous.treasure !== sheet.treasure) sheet.dccGearRevision = crypto.randomUUID();
  }
  let rules;
  let currentRules;
  try {
    currentRules = characterRules(accessible.row, roomId);
    if (changes.ruleContext || changes.expectedRuleContext) {
      const key = (value: import("@devils-toys/shared").CharacterRuleContext | undefined) =>
        value && JSON.stringify([value.profile, [...value.modules].sort(), Object.entries(value.resolutions).sort()]);
      if (!changes.expectedRuleContext || key(currentRules.context) !== key(changes.expectedRuleContext))
        return { error: "Character rules changed. Reload before saving this character.", status: 409 };
    }
    if (changes.ruleContext) {
      const requested = changes.ruleContext.resolutions;
      if (
        Object.entries(currentRules.lockedResolutions ?? {}).some(
          ([mechanic, value]) => requested[mechanic] !== undefined && requested[mechanic] !== value
        )
      )
        return { error: "This avatar’s linked play mode fixes some of its rules.", status: 409 };
    }
  } catch (error) {
    return { error: (error as Error).message, status: 400 };
  }
  if (sheet !== undefined && changes.expectedEncounterValues) {
    const saved = characterSheet(accessible.row);
    sheet = { ...sheet };
    const core =
      accessible.row.system === "outgunned" && (!currentRules.context || currentRules.context.profile === "core");
    const fields = concurrentCharacterFields(currentRules.sheetDefinition, core);
    for (const field of fields) {
      const { key, label } = field;
      const current = JSON.stringify(saved[key] ?? null);
      const proposed = JSON.stringify(sheet[key] ?? null);
      if (!Object.hasOwn(changes.expectedEncounterValues, key)) {
        // A client opened before a supplement was enabled might not know this field.
        if (
          current !== proposed &&
          (currentRules.sheetDefinition.protectedFields?.some((field) => field.key === key) ||
            currentRules.sheetDefinition.sections.some((section) =>
              section.fields.some((field) => field.key === key && field.entryMarking)
            ))
        )
          return { error: `Reload the character before editing ${label}.`, status: 409 };
        continue;
      }
      const baseline = JSON.stringify(changes.expectedEncounterValues[key] ?? null);
      if (proposed === baseline) {
        if (Object.hasOwn(saved, key)) sheet[key] = saved[key];
        else delete sheet[key];
      } else if (current !== baseline && current !== proposed) {
        return { error: `${label} changed in another view. Reload before editing it.`, status: 409 };
      }
    }
  }
  // Resolve dependencies from the merged sheet, not the stale client snapshot.
  if (sheet !== undefined && !sheetSchema.safeParse(sheet).success)
    return { error: "Invalid character data.", status: 400 };
  try {
    rules = characterRules(
      accessible.row,
      roomId,
      sheet ?? characterSheet(accessible.row),
      changes.ruleContext ?? currentRules.context
    );
    if (rules.missingModules.length)
      return { error: "Enable this character’s required rules before saving it.", status: 409 };
  } catch (error) {
    return { error: (error as Error).message, status: 400 };
  }
  if (sheet !== undefined && changes.expectedMeterCounts !== undefined) {
    const currentSheet = characterSheet(accessible.row);
    sheet = { ...sheet };
    for (const field of rules.sheetDefinition.sections.flatMap((section) => section.fields)) {
      if (!field.meter?.check) continue;
      if (!Object.hasOwn(changes.expectedMeterCounts, field.key))
        return { error: "Reload the character before saving its check counters.", status: 400 };
      const expected = changes.expectedMeterCounts[field.key];
      const unchanged = JSON.stringify(sheet[field.key] ?? null) === JSON.stringify(expected);
      if (unchanged) {
        // A full-sheet autosave must not undo a check made by another client.
        if (Object.hasOwn(currentSheet, field.key)) sheet[field.key] = currentSheet[field.key];
        else delete sheet[field.key];
      } else if (
        JSON.stringify(currentSheet[field.key] ?? null) !== JSON.stringify(expected) &&
        JSON.stringify(currentSheet[field.key] ?? null) !== JSON.stringify(sheet[field.key] ?? null)
      ) {
        return { error: "The bullet count changed. Reload the character before correcting it.", status: 409 };
      }
    }
  }
  if (sheet !== undefined) {
    const choiceError = refuseSheetChoices(rules.sheetDefinition, sheet);
    if (choiceError) return { error: choiceError, status: 400 };
  }
  const link = characterLink(characterId);
  if (link && (sheet !== undefined || changes.ruleContext)) {
    const key = missingSharedField(
      JSON.parse(link.shared_fields_json),
      systemOrThrow(accessible.row.system).characterSheet,
      rules.sheetDefinition
    );
    if (key) return { error: `The linked sheet must keep its shared field "${key}".`, status: 409 };
  }
  if (name === undefined && sheet === undefined && changes.ruleContext === undefined)
    return { error: "Give the character a name or sheet data.", status: 400 };

  let row: CharacterRow;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (
      changes.expectedSheetJson !== undefined &&
      changes.expectedSheetJson !==
        one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id=?", characterId)?.sheet_json
    ) {
      db.exec("ROLLBACK");
      return { error: "The sheet changed. Reload before applying this action.", status: 409 };
    }
    if (changes.spendReceipt)
      db.prepare("INSERT INTO character_resource_spends(character_id,request_id,request_json) VALUES(?,?,?)").run(
        characterId,
        changes.spendReceipt.requestId,
        changes.spendReceipt.requestJson
      );
    if (systemOrThrow(accessible.row.system).dccAdvancement && sheet !== undefined) {
      const stored = one<{ sheet_json: string }>("SELECT sheet_json FROM characters WHERE id = ?", characterId);
      const saved = stored && parseSheet(stored.sheet_json);
      // A pending full-sheet autosave must never undo a completed creation or advancement.
      const stale =
        !stored ||
        (changes.expectedSheetJson !== undefined && !changes.sheet
          ? stored.sheet_json !== changes.expectedSheetJson
          : JSON.stringify(saved?.dccLastAdvancement) !== JSON.stringify(sheet.dccLastAdvancement) ||
            JSON.stringify(saved?.dccPendingAlignment) !== JSON.stringify(sheet.dccPendingAlignment) ||
            saved?.dccLastLuckBurn !== sheet.dccLastLuckBurn ||
            saved?.dccBuildLevel !== sheet.dccBuildLevel);
      if (stale) {
        db.exec("ROLLBACK");
        return { error: "The character advanced or changed in another view. Reload before saving.", status: 409 };
      }
      const advancement = systemOrThrow(accessible.row.system).dccAdvancement;
      if (advancement && saved?.dccPendingAlignment && sheet.alignment) {
        const alignment = z.string().trim().min(1).max(160).safeParse(sheet.alignment);
        const pending = z
          .object({
            race: z.string().min(1).max(160),
            extra: z.number().int().nonnegative()
          })
          .safeParse(saved.dccPendingAlignment);
        if (
          !alignment.success ||
          !Object.hasOwn(advancement.creation.alignmentDescriptions, alignment.data) ||
          !pending.success ||
          !Object.hasOwn(advancement.creation.ancestries, pending.data.race)
        ) {
          db.exec("ROLLBACK");
          return { error: "Invalid starting alignment or language roll.", status: 400 };
        }
        const tables = funnelTables(accessible.row.system, roomId, accessible.context.role);
        if (!tables.length) {
          db.exec("ROLLBACK");
          return { error: "The starting tables are unavailable in this room.", status: 403 };
        }
        sheet = {
          ...sheet,
          languages: finishFunnelLanguages(advancement, tables, sheet, pending.data.race, alignment.data)
        };
        delete sheet.dccPendingAlignment;
      }
    }
    const linkedWrite =
      sheet === undefined ? undefined : prepareLinkedSheetWrite(characterId, sheet, changes.expectedSharedFields);
    db.prepare(
      `UPDATE characters SET name = COALESCE(?, name), sheet_json = COALESCE(?, sheet_json), creation_json = COALESCE(?, creation_json), rule_context_json = ?,
       updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(
      name ?? null,
      linkedWrite ? JSON.stringify(linkedWrite.sheet) : null,
      updatedDraft ? JSON.stringify(updatedDraft) : null,
      rules.context ? JSON.stringify(rules.context) : null,
      characterId
    );
    if (linkedWrite) saveLinkedSheetWrite(linkedWrite);
    row = one<CharacterRow>(
      `SELECT c.*, a.username AS owner_username FROM characters c
     LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
      characterId
    )!;
    removeIncompatibleActivations(row);
    if (beforeCommit && !beforeCommit()) {
      db.exec("ROLLBACK");
      return { error: "This roll has already been resolved.", status: 409 };
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    if (error instanceof LinkedCharacterConflict) return { error: error.message, status: 409 };
    throw error;
  }
  broadcastCharacterChange(row);
  return { character: publicCharacter(row, roomId) };
}

/* -------------------------------------------------------------------------- */
/* The character builder                                                        */
/* -------------------------------------------------------------------------- */

type CreationResult = { character: ReturnType<typeof publicCharacter> } | { error: string; status: number };

type CreationAccess =
  | { row: CharacterRow; definition: CharacterCreationDefinition; draft: CreationDraft }
  | { error: string; status: number };

function newCreationDraft(system: CreationDraft["system"], definition: CharacterCreationDefinition): CreationDraft {
  const first = definition.steps.find((step) => !("automatic" in step && step.automatic)) ?? definition.steps[0];
  return { system, stepId: first.id, steps: {} };
}

/**
 * All three creation routes go through `findAccessibleCharacter`, which is the
 * owner check the sheet's own PATCH already uses: a player may build their own
 * character, and a GM may build one in their room's pool. A builder is a second
 * door onto the same room and not a new permission surface, so it gets no check
 * of its own to keep in step with that one.
 */
function creationAccess(accountId: number, roomId: number, characterId: number): CreationAccess {
  const accessible = findAccessibleCharacter(accountId, roomId, characterId);
  if (!accessible) return { error: "Character not found.", status: 404 };
  if (characterLink(characterId)) return { error: "Use the sheet editor for linked characters.", status: 409 };
  const definition = systemForRoom(roomId).characterCreation;
  if (!definition) return { error: "This system has no character creation.", status: 404 };
  const draft = readCreationDraft(accessible.row.system, accessible.row.creation_json) ?? {
    ...newCreationDraft(accessible.row.system, definition),
    existingCharacter: true
  };
  return { row: accessible.row, definition, draft };
}

/** The sheet plus the character's own name, which is the one target a step may write that the sheet has not got. */
function creationTarget(row: CharacterRow): Record<string, unknown> {
  return { ...parseSheet(row.sheet_json), [CREATION_NAME_KEY]: row.name };
}

function usesCreationRevision(system: string, guidedFinish?: boolean) {
  return !!guidedFinish || system === "boy-problems" || !!packetSettings(system);
}

function creationRevision(row: CharacterRow) {
  return createHash("sha256")
    .update(JSON.stringify([row.id, row.name, row.sheet_json, row.creation_json, row.portrait_stored_name]))
    .digest("hex");
}

function staleCreation(row: CharacterRow, revision?: string) {
  // Guided packet and crew creation always starts with an explicit draft. A stale tab cannot
  // turn a finished character back into a draft, even without a revision.
  if ((row.system === "boy-problems" || packetSettings(row.system)) && (!row.creation_json || !revision)) return true;
  return revision !== undefined && revision !== creationRevision(row);
}

/**
 * Writes the sheet, the name, and the ledger in one statement, so a step that
 * rolled cannot land half-recorded. A character built by the wizard is
 * indistinguishable from one built by hand — decision 4 — so this writes the
 * ordinary columns and nothing else.
 */
function commitCreation(
  row: CharacterRow,
  roomId: number,
  target: Record<string, unknown>,
  draft: CreationDraft,
  original: Record<string, unknown>,
  deferIfFull = false
): CreationResult {
  const definition = systemForRoom(roomId).characterCreation;
  if (definition)
    for (const step of availableCreationSteps(definition, draft)) {
      if (step.kind !== "grant" || !step.entryChoices || !step.entryInto) continue;
      const record = draft.steps[step.id];
      if (!record?.selectedEntries || !record.applied) continue;
      const eligible = eligibleCreationEntries(step.entryChoices, target, draft.steps) ?? [];
      const selected = record.selectedEntries.filter((name) => eligible.includes(name));
      const marked = (record.markedEntries ?? [])
        .filter((name) => selected.includes(name))
        .slice(0, creationMarkLimit(step.entryChoices, target));
      if (selected.length === record.selectedEntries.length && marked.length === (record.markedEntries?.length ?? 0))
        continue;
      const items = chosenCreationEntries(step.entryChoices, selected, marked);
      const write = { stow: [{ key: step.entryInto.field, items }] };
      const next = { ...record, selectedEntries: selected, markedEntries: marked, applied: write };
      target = replaceCreationEntries(target, step, record, next, creationMarkLimit(step.entryChoices, target));
      draft.steps[step.id] = next;
    }
  const { [CREATION_NAME_KEY]: name, ...sheet } = target;
  if (row.system === "boy-problems" && draft.stepId === "kit" && target.gear !== original.gear) {
    const previous = readCreationDraft(row.system, row.creation_json)?.steps.kit;
    const capacity = systemForRoom(roomId).characterSheet.lists.find((list) => list.key === "gear")?.slots.length;
    if (capacity !== undefined) {
      const placement = placeCrewKit(original, previous, draft.steps.kit, capacity);
      if (placement) {
        Object.assign(sheet, placement.sheet);
        draft.steps.kit.gearSlots = placement.slots;
      } else if (deferIfFull) {
        // Keep the new choice on Back / Keep draft. Finish retries the full grant.
        sheet.gear = original.gear;
        draft.steps.kit.applied = previous?.applied;
        draft.steps.kit.gearSlots = previous?.gearSlots;
      } else return { error: "Make room in Gear for your kit, then resume creation.", status: 409 };
    }
  }
  if (choiceTaken(row.system, roomId, row.id, sheet, true, original))
    return { error: choiceConflict(row.system), status: 409 };
  const guide = packetSettings(row.system);
  if (guide) {
    const previous = original[guide.field];
    const recorded = readCreationDraft(row.system, row.creation_json)?.steps[guide.packetStep]?.chosen;
    if (
      (previous && previous !== sheet[guide.field]) ||
      (recorded && recorded !== sheet[guide.field] && draft.stepId === guide.packetStep)
    )
      resetPacket(guide, sheet, draft);
  }
  return saveCreation(row, roomId, name, sheet, draft);
}

function saveCreation(
  row: CharacterRow,
  roomId: number,
  name: unknown,
  sheet: Record<string, unknown>,
  draft: CreationDraft | null
): CreationResult {
  if (!sheetSchema.safeParse(sheet).success) return { error: "Invalid character data.", status: 400 };
  const named = typeof name === "string" ? name.trim().slice(0, 80) : "";
  const proposed = { ...row, sheet_json: JSON.stringify(sheet), creation_json: draft ? JSON.stringify(draft) : null };
  const admission = characterAdmission(proposed, roomId);
  if (!admission.allowed)
    return { error: admission.reason ?? "The room does not support these character choices.", status: 409 };
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `UPDATE characters SET name = COALESCE(?, name), sheet_json = ?, creation_json = ?,
         updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(named || null, proposed.sheet_json, proposed.creation_json, row.id);
    removeIncompatibleActivations(proposed);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const updated = one<CharacterRow>(
    `SELECT c.*, a.username AS owner_username FROM characters c
     LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
    row.id
  )!;
  broadcastCharacterChange(updated);
  return { character: publicCharacter(updated, roomId) };
}

/**
 * Rolls one step.
 *
 * Rerolling a step that already has a result is allowed — decision 7 warns
 * rather than bars, because tables house-rule this constantly — and the ledger
 * records that it happened in `runs`. The step's previous contribution is taken
 * back out as the new one goes in, so a second roll replaces the first rather
 * than appending beside it.
 */
export function rollCreationStep(
  accountId: number,
  roomId: number,
  characterId: number,
  request: {
    stepId?: string;
    deferIfFull?: boolean;
    revision?: string;
    choice?: string;
    expectedRuns?: number;
    reviewedRatings?: Record<string, number | null>;
    selectedRatings?: string[];
    selectedEntries?: string[];
    markedEntries?: string[];
  } = {},
  onRoll?: (roll: DiceResult) => void
): CreationResult {
  const access = creationAccess(accountId, roomId, characterId);
  if ("error" in access) return access;
  const { row, definition, draft } = access;

  const available = availableCreationSteps(definition, draft);
  if (staleCreation(row, request.revision)) return { error: "The draft changed. Reopen it to continue.", status: 409 };
  const stepId = request.stepId ?? draft.stepId;
  const step = available.find((candidate) => candidate.id === stepId);
  if (!step) return { error: "That is not a step this character can be on.", status: 400 };

  if (step.kind === "roll-scores" && step.sequential && request.expectedRuns !== (draft.steps[step.id]?.runs ?? 0))
    return { error: "This score has changed. Reopen the draft to see the pending roll.", status: 409 };
  if (step.kind === "grant" && step.loadouts && request.expectedRuns !== (draft.steps[step.id]?.runs ?? 0))
    return { error: "The equipment selection has changed. Reopen the step.", status: 409 };
  const target = creationTarget(row);
  const previous = draft.steps[step.id]?.applied;
  const savedRecord = draft.steps[step.id];
  if (step.kind === "grant" && step.entryChoices && request.expectedRuns !== (savedRecord?.runs ?? 0))
    return { error: "Reopen this step to review the current entries.", status: 409 };
  if ((request.selectedEntries || request.markedEntries) && !(step.kind === "grant" && step.entryChoices))
    return { error: "This step does not accept entry choices.", status: 400 };
  const selectedRatings = request.selectedRatings ?? savedRecord?.selectedRatings;
  if (request.selectedRatings && request.expectedRuns !== (savedRecord?.runs ?? 0))
    return { error: "Reopen this step to review the current selections.", status: 409 };
  if (selectedRatings) {
    const error =
      step.kind === "derive"
        ? ratingSelectionError(step, target, selectedRatings)
        : "This step has no selectable ratings.";
    if (error) return { error, status: 400 };
  }
  const records = request.selectedRatings
    ? { ...draft.steps, [step.id]: { ...savedRecord, selectedRatings } }
    : draft.steps;
  const changed =
    step.kind === "derive" && step.reviewChanges && previous && !draft.steps[step.id].skipped
      ? changedDerivedRatings(step, savedRecord, target)
      : {};
  if (Object.values(changed).includes(null))
    return { error: "Restore the missing input before recalculating these ratings.", status: 400 };
  const reviewed = request.reviewedRatings;
  if (
    reviewed &&
    (!Object.keys(changed).length ||
      Object.keys(changed).length !== Object.keys(reviewed).length ||
      Object.entries(changed).some(([key, value]) => reviewed[key] !== value))
  )
    return { error: "These ratings have changed. Reopen the draft to review the current values.", status: 409 };
  let outcome;
  try {
    // Editing a draft directly on the sheet can leave the earlier role packet behind.
    if (
      row.system === "boy-problems" &&
      step.id === "kit" &&
      typeof target.role === "string" &&
      target.role &&
      draft.steps.role?.chosen !== target.role
    ) {
      const role = available.find((entry) => entry.id === "role");
      if (role?.kind === "packet") {
        const refreshed = performCreationStep(role, { system: row.system, roomId, sheet: target, choice: target.role });
        draft.steps.role = {
          ...draft.steps.role,
          chosen: refreshed.chosen,
          candidates: refreshed.candidates,
          applied: refreshed.applied
        };
      }
    }
    outcome = performCreationStep(step, {
      system: row.system,
      roomId,
      sheet: target,
      totals: creationTotals(draft),
      records,
      selectedEntries: request.selectedEntries,
      markedEntries: request.markedEntries,
      onRoll,
      ...(request.choice !== undefined ? { choice: request.choice } : {})
    });
  } catch (cause) {
    if (cause instanceof PendingPhysics) throw cause;
    return { error: cause instanceof Error ? cause.message : "That step could not be rolled.", status: 400 };
  }

  const record: CreationStepRecord = {
    ...(request.selectedEntries
      ? { selectedEntries: request.selectedEntries, markedEntries: request.markedEntries ?? [] }
      : {}),
    ...(selectedRatings ? { selectedRatings } : {}),
    ...(outcome.total !== undefined ? { total: outcome.total } : {}),
    rolled: outcome.rolled,
    ...(outcome.scores ? { scores: outcome.scores } : {}),
    ...(outcome.source ? { source: outcome.source } : {}),
    ...(outcome.chosen !== undefined ? { chosen: outcome.chosen } : {}),
    ...(outcome.candidates?.length ? { candidates: outcome.candidates } : {}),
    ...(outcome.save ? { save: outcome.save } : {}),
    ...(outcome.skipped ? { skipped: true } : { applied: outcome.applied }),
    runs: (draft.steps[step.id]?.runs ?? 0) + 1
  };
  draft.steps[step.id] = record;
  draft.stepId = step.id;

  if (step.kind === "grant" && step.entryChoices && step.entryInto) {
    return commitCreation(row, roomId, replaceCreationEntries(target, step, savedRecord, record), draft, target);
  }

  // A rerun can offer new candidates before writing anything to the old list.
  // Remove every previous contribution while the ledger still identifies it.
  const reverted = previous && !savedRecord?.skipped ? revertCreationWrite(target, previous) : target;
  let write = Object.keys(changed).length ? { set: changed } : outcome.applied;
  if (request.selectedRatings) {
    const calculated = outcome.applied.set ?? {};
    if (request.selectedRatings.some((key) => calculated[key] === undefined))
      return { error: "Enter the base attributes for all selected ratings first.", status: 400 };
    const replacements = Object.fromEntries(
      Object.entries(calculated).filter(([key, value]) => previous?.set?.[key] !== value)
    );
    for (const key of savedRecord?.selectedRatings ?? [])
      if (calculated[key] === undefined && !request.selectedRatings.includes(key)) replacements[key] = "";
    write = { set: replacements };
  }
  let next = outcome.skipped ? reverted : applyCreationWrite(reverted, write);

  // A rerolled save that lands the other way takes its branch back with it.
  // Leaving the vice a failure wrote on the sheet after a success would make
  // the sheet disagree with the ledger that produced it.
  if (step.kind === "save" && !outcome.save?.matched) {
    for (const nested of step.then) {
      const wrote = draft.steps[nested.id];
      if (!wrote?.applied) continue;
      next = revertCreationWrite(next, wrote.applied);
      draft.steps[nested.id] = { ...wrote, applied: undefined, skipped: true };
    }
  }

  return commitCreation(row, roomId, next, draft, target, request.deferIfFull);
}

export interface CreationChange {
  revision?: string;
  stepId: string;
  /** Where the rolled numbers go, for a `roll-scores` that lets the player rearrange them. */
  assign?: number[];
  /** Where the declared array's numbers go, for a `roll-scores` that offers one instead of rolling. */
  array?: number[];
  /** What the player typed, for a `text` step. */
  text?: string;
  /** The gear candidates the player kept, by the book's own wording. */
  take?: string[];
  /** The reviewed candidates the player filed as character description instead. */
  describe?: string[];
  /** The reviewed candidates the player filed into the step's `entries` field — a talent rather than gear. */
  entry?: string[];
  /** Passing on a step, or taking that back. A skipped step writes nothing. */
  skip?: boolean;
}

/** Records a choice, a score assignment, a skip, or a move between steps. */
export function updateCreationDraft(
  accountId: number,
  roomId: number,
  characterId: number,
  change: CreationChange
): CreationResult {
  const access = creationAccess(accountId, roomId, characterId);
  if ("error" in access) return access;
  const { row, definition, draft } = access;

  const step = availableCreationSteps(definition, draft).find((candidate) => candidate.id === change.stepId);
  if (staleCreation(row, change.revision)) return { error: "The draft changed. Reopen it to continue.", status: 409 };
  if (!step) return { error: "That is not a step this character can be on.", status: 400 };

  const target = creationTarget(row);
  const record: CreationStepRecord = { ...draft.steps[step.id] };
  const previous = record.applied;
  let next = target;
  draft.stepId = step.id;

  if (change.skip !== undefined) {
    // A skipped step writes nothing, which for one that has already written
    // means taking what it wrote back out again — and taking the skip back puts
    // it in again. The ledger keeps the write through both, because it is the
    // record of what the step decided rather than a copy of the sheet: a
    // `roll-scores` step that came back without one would have its numbers
    // sitting on the sheet and nothing anywhere saying it put them there.
    if (
      previous &&
      change.skip !== Boolean(record.skipped) &&
      step.kind === "grant" &&
      step.entryChoices &&
      step.entryInto
    ) {
      record.skipped = change.skip;
      next = replaceCreationEntries(
        target,
        step,
        draft.steps[step.id],
        record,
        creationMarkLimit(step.entryChoices, target)
      );
    } else if (change.skip && !record.skipped && previous) next = revertCreationWrite(target, previous);
    else if (!change.skip && record.skipped && previous) next = applyCreationWrite(target, previous);
    record.skipped = change.skip;
  }

  // The two ways a `roll-scores` step may be filled in. Placing the dice needs
  // dice to have been thrown; taking the array needs no roll at all, which is
  // the whole of what makes it the other way rather than a third rearrangement.
  const placed = change.assign ? ("rolled" as const) : change.array ? ("array" as const) : undefined;
  const values = change.assign ?? change.array;
  if (placed && values) {
    if (step.kind !== "roll-scores") return { error: "Only a step that rolls scores assigns them.", status: 400 };
    const rolled = (record.scores ?? []).map((score) => score.total);
    if (step.sequential && rolled.length !== step.scores.length)
      return { error: "Assign every score before rearranging them.", status: 400 };
    if (placed === "rolled" && !rolled.length)
      return { error: "Roll this step's scores before placing them.", status: 400 };
    const refusal = refuseScoreAssignment(step, placed, rolled, values);
    if (refusal) return { error: refusal, status: 400 };
    const write = { set: scoreAssignment(step, values) };
    next = applyCreationWrite(next, write, previous);
    record.applied = write;
    record.source = placed;
    // Taking the array puts the dice away: the numbers on the sheet are the
    // book's, and a `substitute` offered on the rolled path is not on this one.
    if (placed === "array") record.scores = undefined;
    record.skipped = false;
  }

  if (change.text !== undefined) {
    if (step.kind !== "text" && !(step.kind === "roll-table" && step.editable && step.joinInto))
      return { error: "This step does not accept a custom value.", status: 400 };
    const write: CreationWrite =
      step.kind === "text"
        ? { set: { [step.field]: change.text } }
        : {
            ...record.applied,
            join: [
              ...(record.applied?.join ?? []).filter((entry) => entry.field !== step.joinInto!.field),
              {
                field: step.joinInto!.field,
                separator: step.joinInto!.separator,
                lines: step.editable!.multiline
                  ? change.text
                      .split(/\r?\n/)
                      .map((line) => line.trim())
                      .filter(Boolean)
                  : [change.text.trim()]
              }
            ]
          };
    const edited = step.kind === "roll-table" ? stowEditableResult(step, write) : write;
    next = applyCreationWrite(next, edited, record.skipped ? undefined : previous);
    record.applied = edited;
    record.chosen = change.text;
    record.skipped = false;
  }

  if (change.take !== undefined || change.describe !== undefined || change.entry !== undefined) {
    // One result goes to one place. The three destinations are drawn as one
    // choice, so a payload naming the same line twice is a client that has lost
    // track of what the player pressed rather than something to reconcile here.
    const destinations: [string, readonly string[] | undefined][] = [
      ["inventory", change.take],
      ["description", change.describe],
      ["talents", change.entry]
    ];
    for (const [name, chosen] of destinations)
      for (const [other, against] of destinations) {
        if (chosen === against || !chosen || !against) continue;
        const overlap = chosen.find((text) => against.includes(text));
        if (overlap) return { error: `"${overlap}" cannot be added to both ${name} and ${other}.`, status: 400 };
      }

    const stowed = change.take === undefined ? undefined : takeCandidates(record, change.take);
    if (stowed && "error" in stowed) return { error: stowed.error, status: 400 };
    const described = change.describe === undefined ? undefined : describeCandidates(step, record, change.describe);
    if (described && "error" in described) return { error: described.error, status: 400 };
    const entered = change.entry === undefined ? undefined : entryCandidates(step, record, change.entry);
    if (entered && "error" in entered) return { error: entered.error, status: 400 };

    const candidateItems = new Set((record.candidates ?? []).map((candidate) => candidate.label ?? candidate.text));
    // An entry is a record rather than a line, so it is recognised by its
    // content the way `applyCreationWrite` removes one. Comparing `String(item)`
    // would call every one of them "[object Object]" and leave a talent on the
    // sheet after the player had moved it somewhere else.
    const candidateEntries = new Set(
      (record.candidates ?? []).map((candidate) => JSON.stringify(creationEntryFrom(candidate.text)))
    );
    const fixedItems = new Set(
      step.kind === "grant"
        ? (step.items ?? []).map(
            (item) => matchCatalogueItem(characterItemsFor(row.system, roomId), item, step.listKey)?.item.label ?? item
          )
        : []
    );
    const byList = new Map<string, unknown[]>();
    for (const entry of record.applied?.stow ?? [])
      byList.set(
        entry.key,
        entry.items.filter(
          (item) =>
            fixedItems.has(String(item)) ||
            (!candidateItems.has(String(item)) && !candidateEntries.has(JSON.stringify(item)))
        )
      );
    for (const stow of [...(stowed?.stow ?? []), ...(entered?.stow ?? [])])
      byList.set(stow.key, [...(byList.get(stow.key) ?? []), ...stow.items]);

    const joins = [...(record.applied?.join ?? [])];
    if (described) {
      const retained = joins.filter((entry) => entry.field !== described.join.field);
      joins.splice(0, joins.length, ...retained, described.join);
    }
    const write: CreationWrite = {
      ...record.applied,
      ...(change.take !== undefined || change.entry !== undefined
        ? { stow: [...byList].map(([key, items]) => ({ key, items })) }
        : {}),
      ...(described ? { join: joins } : {})
    };
    next = applyCreationWrite(next, write, previous);
    record.applied = write;
    record.skipped = false;
  }

  draft.steps[step.id] = record;
  return commitCreation(row, roomId, next, draft, target);
}

/**
 * The gear a player kept out of what the book's prose offered.
 *
 * Each candidate already knows where it would go: the step's own `listKey`, or
 * the list the catalogue entry it matched belongs to. One that knows neither is
 * refused rather than filed somewhere plausible — the sheet's first list is a
 * guess, and a guess is wrong on any sheet with two, which Monolith's equipment
 * and augmentations already are.
 */
function takeCandidates(
  record: CreationStepRecord,
  taken: readonly string[]
): { stow: { key: string; items: string[] }[] } | { error: string } {
  const byList = new Map<string, string[]>();
  for (const text of taken) {
    const candidate = (record.candidates ?? []).find((entry) => entry.text === text);
    if (!candidate) return { error: `"${text}" is not one of the things this step offered.` };
    if (!candidate.listKey)
      return { error: `"${text}" matches nothing in the catalogue, so put it in a slot in your own words.` };
    byList.set(candidate.listKey, [...(byList.get(candidate.listKey) ?? []), candidate.label ?? candidate.text]);
  }
  return { stow: [...byList].map(([key, items]) => ({ key, items })) };
}

/** Files reviewed results as prose, using the same authored text the player saw. */
function describeCandidates(
  step: CreationStep,
  record: CreationStepRecord,
  selected: readonly string[]
): { join: { field: string; separator: string; lines: string[] } } | { error: string } {
  const target = step.kind === "grant" ? step.describeInto : step.kind === "roll-table" ? step.joinInto : undefined;
  if (!target) return { error: "This step does not offer a description destination." };
  const lines: string[] = [];
  for (const text of selected) {
    const candidate = (record.candidates ?? []).find((entry) => entry.text === text);
    if (!candidate) return { error: `"${text}" is not one of the things this step offered.` };
    lines.push(candidate.description ?? candidate.text);
  }
  return { join: { field: target.field, separator: target.separator, lines } };
}

/**
 * Files reviewed results in the sheet's own `entries` field — Monolith's
 * Talents panel, for the talent its backgrounds roll.
 *
 * The split into a name and what it does is `creationEntryFrom`, which is
 * shared so the title the player was shown before they pressed the button is
 * the title that lands on the sheet. The book's own words are what is parsed:
 * a joined line carries the table's name in front of it, and a talent called
 * "Pilot - Other Talents" is the caption rather than the talent.
 */
function entryCandidates(
  step: CreationStep,
  record: CreationStepRecord,
  selected: readonly string[]
): { stow: { key: string; items: CharacterEntry[] }[] } | { error: string } {
  const field = creationStepEntryField(step);
  if (!field) return { error: "This step does not offer an entries destination." };
  const items: CharacterEntry[] = [];
  for (const text of selected) {
    const candidate = (record.candidates ?? []).find((entry) => entry.text === text);
    if (!candidate) return { error: `"${text}" is not one of the things this step offered.` };
    items.push(creationEntryFrom(candidate.text));
  }
  return { stow: [{ key: field, items }] };
}

/** Drops the draft. What remains is a sheet, which is decision 4 in one statement. */
export function finishCreation(
  accountId: number,
  roomId: number,
  characterId: number,
  request: { manual?: boolean; revision?: string } = {}
): CreationResult {
  const accessible = findAccessibleCharacter(accountId, roomId, characterId);
  if (!accessible) return { error: "Character not found.", status: 404 };
  const definition = systemForRoom(roomId).characterCreation;
  const draft = readCreationDraft(accessible.row.system, accessible.row.creation_json);
  let target = creationTarget(accessible.row);
  if (staleCreation(accessible.row, request.revision) || (definition?.guidedFinish && !request.revision))
    return { error: "Reopen the draft to finish its latest revision.", status: 409 };
  if (choiceTaken(accessible.row.system, roomId, characterId, target, true))
    return { error: choiceConflict(accessible.row.system), status: 409 };
  if (definition?.guidedFinish) {
    if (!request.manual) {
      const issues = guidedCreationIssues(definition, draft, target);
      const first = Object.keys(issues)[0];
      if (first)
        return {
          error: `${definition.steps.find((step) => step.id === first)?.label ?? first}: ${issues[first]}`,
          status: 400
        };
    }
  }
  for (const step of definition?.steps ?? []) {
    if (!("automatic" in step && step.automatic)) continue;
    const outcome = performCreationStep(step, {
      system: accessible.row.system,
      roomId,
      sheet: target,
      totals: creationTotals(draft),
      records: draft?.steps
    });
    target = applyCreationWrite(target, outcome.applied);
  }
  const { [CREATION_NAME_KEY]: name, ...sheet } = target;
  return saveCreation(accessible.row, roomId, name, sheet, null);
}

const creationRollSchema = z
  .object({
    revision: z.string().length(64).optional(),
    stepId: z.string().max(80).optional(),
    choice: z.string().max(CREATION_CHOICE_MAX).optional(),
    expectedRuns: z.number().int().nonnegative().optional(),
    reviewedRatings: z.record(z.number().finite().nullable()).optional(),
    selectedRatings: z.array(z.string().max(120)).max(100).optional(),
    selectedEntries: z.array(z.string().max(120)).max(100).optional(),
    markedEntries: z.array(z.string().max(120)).max(100).optional(),
    deferIfFull: z.boolean().optional()
  })
  .default({});

const creationChangeSchema = z
  .object({
    revision: z.string().length(64).optional(),
    stepId: z.string().max(80),
    assign: z.array(z.number().int().min(-100).max(1000)).max(20).optional(),
    array: z.array(z.number().int().min(-100).max(1000)).max(20).optional(),
    text: z.string().max(2000).optional(),
    take: z.array(z.string().max(CREATION_ENTRY_MAX)).max(CREATION_SELECTION_MAX).optional(),
    describe: z.array(z.string().max(CREATION_ENTRY_MAX)).max(CREATION_SELECTION_MAX).optional(),
    entry: z.array(z.string().max(CREATION_ENTRY_MAX)).max(CREATION_SELECTION_MAX).optional(),
    skip: z.boolean().optional()
  })
  .strict();

characterRouter.post(
  "/rooms/:roomId/characters/:characterId/creation/roll",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = creationRollSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid creation step." });
    const access = creationAccess(req.account!.id, Number(req.params.roomId), Number(req.params.characterId));
    if ("error" in access) return res.status(access.status).json({ error: access.error });
    const rolls: DiceResult[] = [];
    const result = await withRoomDice(Number(req.params.roomId), req.account!.id, () => {
      rolls.length = 0;
      // Physical dice can rerun this callback after a pause has begun.
      const state = readMaintenance();
      if (state.enabled && !req.account!.isAdmin) return { maintenance: state };
      return rollCreationStep(
        req.account!.id,
        Number(req.params.roomId),
        Number(req.params.characterId),
        parsed.data,
        (roll) => rolls.push(roll)
      );
    });
    if ("maintenance" in result) return maintenanceResponse(res, result.maintenance);
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    res.json({
      ...result,
      diceAnimations: rolls.flatMap((roll) =>
        presentDice(Number(req.params.roomId), req.account!.id, roll, "roller", "Character creation")
      )
    });
  }
);

characterRouter.patch("/rooms/:roomId/characters/:characterId/creation", requireAuth, (req: AuthedRequest, res) => {
  const parsed = creationChangeSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid change." });
  const result = updateCreationDraft(
    req.account!.id,
    Number(req.params.roomId),
    Number(req.params.characterId),
    parsed.data
  );
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

characterRouter.post(
  "/rooms/:roomId/characters/:characterId/creation/finish",
  requireAuth,
  (req: AuthedRequest, res) => {
    const parsed = z
      .object({ manual: z.boolean().optional(), revision: z.string().max(64).optional() })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid finish request." });
    const result = finishCreation(
      req.account!.id,
      Number(req.params.roomId),
      Number(req.params.characterId),
      parsed.data
    );
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    res.json(result);
  }
);

characterRouter.get("/rooms/:roomId/characters/:characterId/portrait", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const visible = findVisibleCharacter(req.account!.id, roomId, characterId);
  if (!visible?.row.portrait_stored_name || !visible.row.portrait_mime_type)
    return res.status(404).json({ error: "Character portrait not found." });
  if (path.basename(visible.row.portrait_stored_name) !== visible.row.portrait_stored_name)
    return res.status(404).json({ error: "Character portrait not found." });
  if (req.query.v === visible.row.portrait_stored_name && redirectPreviewImage(req, res)) return;
  res.type(visible.row.portrait_mime_type);
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.setHeader(
    "Content-Disposition",
    `inline; filename*=UTF-8''${encodeURIComponent(visible.row.portrait_filename ?? "portrait")}`
  );
  res.sendFile(visible.row.portrait_stored_name, { root: uploadsDir });
});

// Check after multipart parsing, immediately before the synchronous write.
// A stale wizard must not acquire a newer revision through a portrait response.
function stalePortrait(row: CharacterRow, roomId: number, revision: string | undefined) {
  if (revision !== undefined) return revision !== creationRevision(row);
  return !!row.creation_json && usesCreationRevision(row.system, systemForRoom(roomId).characterCreation?.guidedFinish);
}
const portraitConflict = "This character changed. Reopen it before changing the portrait.";

characterRouter.post(
  "/rooms/:roomId/characters/:characterId/portrait",
  requireAuth,
  portraitUpload.single("file"),
  checkUploadedFile,
  (req: AuthedRequest, res) => {
    const roomId = Number(req.params.roomId);
    const characterId = Number(req.params.characterId);
    const accessible = findAccessibleCharacter(req.account!.id, roomId, characterId);
    if (!accessible) {
      removeUploadedPortrait(req.file);
      return res.status(404).json({ error: "Character not found." });
    }
    if (!req.file) return res.status(400).json({ error: "Choose a PNG, JPEG, or WebP portrait." });
    if (stalePortrait(accessible.row, roomId, req.get("X-Creation-Revision"))) {
      removeUploadedPortrait(req.file);
      return res.status(409).json({ error: portraitConflict });
    }
    if (!validPortraitFile(req.file)) {
      removeUploadedPortrait(req.file);
      return res.status(415).json({ error: "The file contents do not match a supported image format." });
    }
    const used = storedUploadBytes();
    const replacedBytes = accessible.row.portrait_size ?? 0;
    if (used - replacedBytes + req.file.size > config.uploadLimitMb * 1024 * 1024) {
      removeUploadedPortrait(req.file);
      return res.status(413).json({ error: "The server upload-storage allowance has been reached." });
    }

    const previousStoredName = accessible.row.portrait_stored_name;
    try {
      db.prepare(
        `UPDATE characters
         SET portrait_filename = ?, portrait_stored_name = ?, portrait_mime_type = ?, portrait_size = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(
        path.basename(req.file.originalname).slice(0, 200) || `portrait${portraitImageTypes.get(req.file.mimetype)}`,
        req.file.filename,
        req.file.mimetype,
        req.file.size,
        characterId
      );
    } catch (error) {
      removeUploadedPortrait(req.file);
      throw error;
    }
    if (previousStoredName !== req.file.filename) removeStoredPortrait(previousStoredName);

    const row = one<CharacterRow>(
      `SELECT c.*, a.username AS owner_username FROM characters c
       LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
      characterId
    )!;
    broadcastCharacterChange(row);
    res.status(201).json({ character: publicCharacter(row, roomId) });
  }
);

characterRouter.delete("/rooms/:roomId/characters/:characterId/portrait", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const accessible = findAccessibleCharacter(req.account!.id, roomId, characterId);
  if (!accessible) return res.status(404).json({ error: "Character not found." });
  if (stalePortrait(accessible.row, roomId, req.get("X-Creation-Revision")))
    return res.status(409).json({ error: portraitConflict });
  const previousStoredName = accessible.row.portrait_stored_name;
  db.prepare(
    `UPDATE characters
       SET portrait_filename = NULL, portrait_stored_name = NULL, portrait_mime_type = NULL, portrait_size = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
  ).run(characterId);
  removeStoredPortrait(previousStoredName);
  const row = one<CharacterRow>(
    `SELECT c.*, a.username AS owner_username FROM characters c
       LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
    characterId
  )!;
  broadcastCharacterChange(row);
  res.json({ character: publicCharacter(row, roomId) });
});

// Only a deliberate discard may remove an unfinished character. Never treat a
// lost connection or a creation request on a completed sheet as permission.
characterRouter.delete("/rooms/:roomId/characters/:characterId/creation", requireAuth, (req: AuthedRequest, res) => {
  const accountId = req.account!.id;
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const accessible = findAccessibleCharacter(accountId, roomId, characterId);
  if (!accessible) return res.status(404).json({ error: "Character not found." });
  const { row } = accessible;
  if (row.owner_account_id !== accountId)
    return res.status(403).json({ error: "Only your own draft can be discarded." });
  if (req.body?.discard !== true)
    return res.status(400).json({ error: "Confirm that you want to discard this draft." });
  if (staleCreation(row, req.body.revision))
    return res.status(409).json({ error: "The draft changed. Reopen it before discarding." });
  const draft = readCreationDraft(row.system, row.creation_json);
  const sheet = parseSheet(row.sheet_json);
  const dcc =
    systemOrThrow(row.system).dccAdvancement &&
    (sheet.dccPendingAlignment || [0, 1, 2].some((level) => sheet.dccBuildLevel === level));
  if (characterLink(row.id) || (!dcc && (!draft || draft.existingCharacter)))
    return res
      .status(409)
      .json({ error: "This character is no longer an unfinished draft. Reopen the sheet to check it." });
  deleteCharacterRow(row);
  res.status(204).end();
});

characterRouter.delete("/rooms/:roomId/characters/:characterId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const accessible = findAccessibleCharacter(req.account!.id, roomId, characterId);
  if (!accessible) return res.status(404).json({ error: "Character not found." });
  if (accessible.context.role !== "gm")
    return res.status(403).json({ error: "Only the room GM can delete a character." });
  if (linkedCharacterIds(characterId).some((id) => !belongsToRoom(id, roomId)))
    return res.status(403).json({ error: "Only the home room can delete a character." });
  if (req.body?.confirmation !== "DELETE") return res.status(400).json({ error: "Type DELETE to confirm." });
  deleteCharacterRow(accessible.row);
  res.status(204).end();
});

function deleteCharacterRow(row: CharacterRow) {
  const characterId = row.id;
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE memberships SET active_character_id = NULL WHERE active_character_id = ?").run(characterId);
    detachCharacterForDeletion(characterId);
    db.prepare("DELETE FROM characters WHERE id = ?").run(characterId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  removeStoredPortrait(row.portrait_stored_name);
  broadcastCharacterChange(row);
}

characterRouter.post("/rooms/:roomId/characters/:characterId/claim", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const context = roomContext(req.account!.id, roomId);
  if (!context) return res.status(404).json({ error: "Room not found." });
  if (context.role !== "player") return res.status(403).json({ error: "Only players can claim pool characters." });
  const original = one<CharacterRow>(
    `SELECT c.*, NULL AS owner_username FROM characters c
     WHERE c.id = ? AND c.system = ? AND c.owner_account_id IS NULL AND c.pool_room_id = ?`,
    characterId,
    context.system,
    roomId
  );
  if (!original) return res.status(409).json({ error: "That character is no longer available to claim." });
  const admission = characterAdmission(original, roomId);
  if (!admission.allowed) return res.status(409).json({ error: admission.reason });
  if (choiceTaken(context.system, roomId, characterId, characterSheet(original)))
    return res.status(409).json({ error: choiceConflict(context.system) });
  const claimIds = linkedCharacterIds(characterId);
  for (const id of claimIds) {
    const linked = one<CharacterRow>(
      "SELECT * FROM characters WHERE id = ? AND owner_account_id IS NULL AND pool_room_id = ?",
      id,
      roomId
    );
    if (!linked || !characterAdmission(linked, roomId).allowed)
      return res
        .status(409)
        .json({ error: "Both linked sheets must be available and compatible before claiming them." });
  }
  db.exec("BEGIN");
  try {
    for (const id of claimIds) {
      const changed = db
        .prepare(
          `UPDATE characters SET owner_account_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND owner_account_id IS NULL AND pool_room_id = ?`
        )
        .run(req.account!.id, id, roomId);
      if (!changed.changes) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "That character was just claimed by someone else." });
      }
    }
    db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = ?").run(
      characterId,
      roomId,
      req.account!.id
    );
    db.exec("COMMIT");
    const row = one<CharacterRow>(
      `SELECT c.*, a.username AS owner_username FROM characters c
       LEFT JOIN accounts a ON a.id = c.owner_account_id WHERE c.id = ?`,
      characterId
    )!;
    broadcastCharacterChange(original);
    broadcastCharacterChange(row);
    res.json({ character: publicCharacter(row, roomId), activeCharacterId: characterId });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

characterRouter.post("/rooms/:roomId/characters/:characterId/unassign", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const characterId = Number(req.params.characterId);
  const accessible = findAccessibleCharacter(req.account!.id, roomId, characterId);
  if (!accessible || accessible.context.role !== "gm")
    return res.status(403).json({ error: "Only the room GM can unassign characters." });
  const unassignIds = linkedCharacterIds(characterId);
  if (unassignIds.some((id) => !belongsToRoom(id, roomId)))
    return res.status(403).json({ error: "Only the home room can unassign a character." });
  if (unassignIds.some((id) => !findAccessibleCharacter(req.account!.id, roomId, id)))
    return res.status(409).json({ error: "Both linked sheets must be compatible before unassigning them." });
  db.exec("BEGIN");
  try {
    for (const id of unassignIds) {
      db.prepare("UPDATE memberships SET active_character_id = NULL WHERE active_character_id = ?").run(id);
      db.prepare(
        `UPDATE characters SET owner_account_id = NULL, pool_room_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(roomId, id);
    }
    db.exec("COMMIT");
    const row = one<CharacterRow>(`SELECT c.*, NULL AS owner_username FROM characters c WHERE c.id = ?`, characterId)!;
    broadcastCharacterChange(accessible.row);
    broadcastCharacterChange(row);
    res.json({ character: publicCharacter(row, roomId) });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

characterRouter.patch("/rooms/:roomId/active-character", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = roomContext(req.account!.id, roomId);
  if (!context) return res.status(404).json({ error: "Room not found." });
  const parsed = z.object({ characterId: z.number().int().positive().nullable() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid character." });
  if (parsed.data.characterId !== null) {
    const character = one<CharacterRow>(
      `SELECT c.* FROM characters c JOIN rooms r ON r.id = ? WHERE c.id = ? AND c.system = ? AND c.owner_account_id = ? AND ${roomCharacterScope}`,
      roomId,
      parsed.data.characterId,
      context.system,
      req.account!.id
    );
    if (!character)
      return res.status(403).json({ error: "You can only activate one of your own compatible characters." });
    if (choiceTaken(context.system, roomId, character.id, characterSheet(character)))
      return res.status(409).json({ error: choiceConflict(context.system) });
    const admission = characterAdmission(character, roomId);
    if (!admission.allowed) return res.status(409).json({ error: admission.reason });
  }
  db.prepare("UPDATE memberships SET active_character_id = ? WHERE room_id = ? AND account_id = ?").run(
    parsed.data.characterId,
    roomId,
    req.account!.id
  );
  broadcastRoom(roomId, { type: "characters-updated" });
  refreshRoomPresence(roomId);
  res.json({ activeCharacterId: parsed.data.characterId });
});

characterRouter.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error instanceof multer.MulterError) {
    return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      error: error.code === "LIMIT_FILE_SIZE" ? "Character portraits may be at most 5 MB." : error.message
    });
  }
  if (error instanceof Error && error.message.includes("PNG, JPEG, and WebP portraits"))
    return res.status(415).json({ error: error.message });
  next(error);
});
