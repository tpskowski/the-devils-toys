import path from "node:path";
import express from "express";
import multer from "multer";
import { checkUploadedFile } from "./maintenance.js";
import { z } from "zod";
import {
  DIRECTOR_GROUP_PREFIX,
  CORE_HEAT_EVENTS,
  CORE_PLAN_B_LABELS,
  CORE_PLAN_B_OPTIONS,
  groupAssetDefinitions,
  groupStateForReader,
  groupDefinitionForReader,
  groupAssetSheet,
  startingGroupAssetSheet,
  type GroupAssetDefinition,
  type SystemId
} from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth } from "./auth.js";
import { characterItemsFor } from "./character-items.js";
import { broadcastCharacterChange, type CharacterRow } from "./characters.js";
import { isCoreCombatRoom } from "./core-combat.js";
import { CORE_HEAT_STATE, coreHeatEnabled, coreHeatStatus, HeatError, raiseCoreHeat } from "./core-heat.js";
import { applyCoreFeat, CORE_FEAT_STATE, CoreFeatError, coreFeatInput, coreFeatView } from "./core-hero-feats.js";
import {
  applyCorePlanB,
  CORE_PLAN_B_STATE,
  corePlanBView,
  planBInput,
  PlanBError,
  syncCorePlanBFlags
} from "./core-plan-b.js";
import { publicMessage } from "./chat-messages.js";
import {
  applyChaseCommand,
  ChaseError,
  coreChaseInput,
  coreChaseSetup,
  coreChaseViews,
  preserveChaseState
} from "./core-chase.js";
import {
  applyCoreTimeOut,
  coreRestingHeroes,
  coreTimeOutView,
  recoverCoreParty,
  timeOutInput,
  TimeOutError
} from "./core-time-out.js";
import {
  applyCoreSupporting,
  CORE_SUPPORTING_STATE,
  coreSupportingInput,
  coreSupportingView,
  recoverSupportingParty,
  SupportingError
} from "./core-supporting.js";
import { config } from "./config.js";
import { redirectPreviewImage } from "./image-cache.js";
import { all, db, one } from "./db.js";
import {
  assetsFor,
  groupRow,
  groupSheetSchema,
  groupStateSchema,
  hirelingsFor,
  nextSortOrder,
  obligationsFor,
  publicAsset,
  publicHireling,
  publicObligation,
  reorderRows,
  staleWrite,
  type AssetRow,
  type GroupRowTable,
  type ObligationRow,
  type SheetRow
} from "./group-rows.js";
import {
  portraitImageTypes,
  PORTRAIT_UPLOAD_LIMIT_BYTES,
  removeStoredPortrait,
  removeUploadedPortrait,
  validPortraitFile
} from "./portrait-files.js";
import { broadcastRoom } from "./realtime.js";
import { roomAccessRole } from "./room-config-permissions.js";
import { starshipPartsFor } from "./starship-parts.js";
import { rollHirelingCreation } from "./character-creation.js";
import { hasSystem } from "./systems.js";
import { roomSystemConfiguration, systemForRoom } from "./system-composition.js";
import { roomHasFeature } from "./system-rules.js";
import { storedUploadBytes } from "./upload-usage.js";

export const groupRouter = express.Router();

/**
 * `group_json` no longer holds the roster — hirelings, ships, and obligations are
 * rows — but it still holds the group's own definition-driven fields, so the
 * schema that bounds it stays.
 */
export { groupStateSchema } from "./group-rows.js";

const uploadsDir = path.join(config.dataDir, "uploads");
const groupImageUpload = multer({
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
    else callback(new Error("Only PNG, JPEG, and WebP group images are supported."));
  }
});

function groupContext(account: AuthedRequest["account"], roomId: number) {
  const role = roomAccessRole(account!, roomId);
  if (!role) return;
  const room = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId);
  if (!room) return;
  if (!hasSystem(room.system)) return;
  const completeDefinition = systemForRoom(roomId).groupPage;
  if (!completeDefinition) return;
  const core = isCoreCombatRoom(roomId, room.system);
  const coreHeat = core && coreHeatEnabled(roomId);
  const corePlanB = core && roomHasFeature(roomId, "core-plan-b", true);
  const hiddenFields = new Set<string>();
  if (core && !coreHeat) hiddenFields.add("heat");
  if (core && !corePlanB) {
    for (const option of CORE_PLAN_B_OPTIONS) {
      hiddenFields.add(option);
      hiddenFields.add(`planB.${option}`);
    }
    for (const section of completeDefinition.sections) {
      if (section.id === "plan-b") for (const field of section.fields) hiddenFields.add(field.key);
    }
  }
  const definition = groupDefinitionForReader(completeDefinition, role);
  const sections = definition.sections
    .filter((section) => !core || corePlanB || section.id !== "plan-b")
    .map((section) => ({ ...section, fields: section.fields.filter(({ key }) => !hiddenFields.has(key)) }));
  // The parts on offer come from the system's own book, so each asset sheet is
  // sent out with them rather than the package restating the list.
  const configuration = roomSystemConfiguration(roomId)?.resolved.configuration;
  const withParts = (sheet: GroupAssetDefinition["sheet"]) =>
    sheet.partsList ? { ...sheet, parts: starshipPartsFor(room.system, configuration, role) } : sheet;
  const groupAssets = groupAssetDefinitions(definition).map((asset) => ({
    ...asset,
    sheet: withParts(asset.sheet),
    ...(asset.profiles
      ? { profiles: asset.profiles.map((profile) => ({ ...profile, sheet: withParts(profile.sheet) })) }
      : {})
  }));
  const starshipSheet = groupAssets.find((asset) => asset.kind === "starship")?.sheet;
  return {
    role,
    system: room.system,
    core,
    coreHeat,
    corePlanB,
    hiddenFields,
    definition: { ...definition, sections, starshipSheet, groupAssets }
  };
}

function visibleGroupState(context: NonNullable<ReturnType<typeof groupContext>>, state: Record<string, unknown>) {
  const visible = groupStateForReader(state, context.role);
  for (const field of context.hiddenFields) delete visible[field];
  return visible;
}

function availableAsset(context: NonNullable<ReturnType<typeof groupContext>>, row: AssetRow) {
  const definition = context.definition.groupAssets.find((asset) => asset.kind === row.kind);
  if (!definition) return undefined;
  try {
    groupAssetSheet(definition, parseGroupState(row.sheet_json));
    return definition;
  } catch {
    return undefined;
  }
}

function requireGroupGm(req: AuthedRequest, res: express.Response, roomId: number) {
  const context = groupContext(req.account, roomId);
  if (!context) {
    res.status(404).json({ error: "Group page not found." });
    return;
  }
  if (context.role !== "gm") {
    res.status(403).json({ error: "The group page is maintained by the room GM." });
    return;
  }
  return context;
}

export function parseGroupState(json: string | null | undefined) {
  try {
    const parsed: unknown = JSON.parse(json ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function stateRow(roomId: number) {
  return one<{ group_json: string; group_revision: number; updated_at: string }>(
    "SELECT group_json, group_revision, updated_at FROM room_state WHERE room_id = ?",
    roomId
  );
}

function changed(roomId: number, res: express.Response, body: unknown, status = 200) {
  broadcastRoom(roomId, { type: "group-updated" });
  res.status(status).json(body);
}

groupRouter.get("/rooms/:roomId/group", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context) return res.status(404).json({ error: "Group page not found." });
  const row = stateRow(roomId);
  const fullState = parseGroupState(row?.group_json);
  const { core } = context;
  res.json({
    state: visibleGroupState(context, fullState),
    definition: context.definition,
    coreRecovery: context.role === "gm" && core,
    coreTimeOut: core,
    coreHeat: context.coreHeat ? coreHeatStatus(roomId, fullState) : undefined,
    corePlanB: context.corePlanB
      ? corePlanBView(roomId, context.system, req.account!.id, context.role === "gm", fullState)
      : undefined,
    coreChase: core,
    // Hirelings fill the same slots out of the same tables a character does, so
    // the page is given the same gear rather than a second, thinner copy of it.
    itemCatalogue: characterItemsFor(context.system, roomId),
    hirelings: context.definition.hirelings ? hirelingsFor(roomId).map(publicHireling) : [],
    assets: assetsFor(roomId)
      .filter((row) => availableAsset(context, row))
      .map(publicAsset),
    obligations: context.definition.obligations ? obligationsFor(roomId).map(publicObligation) : [],
    updatedAt: row?.updated_at ?? null,
    revision: row?.group_revision ?? 0
  });
});

groupRouter.get("/rooms/:roomId/group/core-chase", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core chases are unavailable here." });
  const director = context.role === "gm";
  const chases = coreChaseViews(roomId, context.system, req.account!.id, director);
  res.json({
    chase: chases.find(({ result }) => !result) ?? chases.at(-1),
    chases,
    setup: director ? coreChaseSetup(roomId, context.system) : undefined
  });
});

groupRouter.post("/rooms/:roomId/group/core-chase", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core chases are unavailable here." });
  const input = coreChaseInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose valid chase settings." });
  const director = context.role === "gm";
  let affected: ReturnType<typeof applyChaseCommand>;
  db.exec("BEGIN IMMEDIATE");
  try {
    affected = applyChaseCommand(roomId, context.system, req.account!.id, director, input.data);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof ChaseError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  for (const row of affected) broadcastCharacterChange(row);
  const chases = coreChaseViews(roomId, context.system, req.account!.id, director);
  changed(roomId, res, {
    chase: chases.find(({ result }) => !result) ?? chases.at(-1),
    chases,
    setup: director ? coreChaseSetup(roomId, context.system) : undefined
  });
});

groupRouter.get("/rooms/:roomId/group/core-plan-b", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context?.corePlanB) return res.status(404).json({ error: "Core Plan B is unavailable here." });
  const row = stateRow(roomId);
  const view = corePlanBView(
    roomId,
    context.system,
    req.account!.id,
    context.role === "gm",
    parseGroupState(row?.group_json)
  );
  res.json({ view, revision: row?.group_revision ?? 0 });
});

groupRouter.post("/rooms/:roomId/group/core-plan-b", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context?.corePlanB) return res.status(404).json({ error: "Core Plan B is unavailable here." });
  const input = planBInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a Plan B and describe what it does." });
  const accountId = req.account!.id;
  const director = context.role === "gm";
  let result: ReturnType<typeof applyCorePlanB>;
  let message: ReturnType<typeof publicMessage> | undefined;
  db.exec("BEGIN IMMEDIATE");
  try {
    result = applyCorePlanB(roomId, context.system, accountId, director, input.data);
    if (result.activated) {
      const { option, description, beneficiary } = result.activated;
      const text = `Plan B — ${CORE_PLAN_B_LABELS[option]} activated for ${beneficiary ?? "the group"}.`;
      const posted = db
        .prepare("INSERT INTO messages (room_id, account_id, kind, body, detail) VALUES (?, ?, 'system', ?, ?)")
        .run(roomId, accountId, text, description);
      message = publicMessage(
        one<Parameters<typeof publicMessage>[0]>(
          `SELECT m.id, m.room_id, m.account_id, a.username, m.kind, m.body, m.detail, m.created_at
         FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
          Number(posted.lastInsertRowid)
        )!
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof PlanBError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  if (message) broadcastRoom(roomId, { type: "message", message });
  changed(roomId, res, {
    view: corePlanBView(roomId, context.system, accountId, director, result.group),
    revision: input.data.revision + 1
  });
});

groupRouter.post("/rooms/:roomId/group/core-heat", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.coreHeat) return res.status(404).json({ error: "Core Heat is unavailable here." });
  const input = z
    .object({ event: z.enum(["start", ...CORE_HEAT_EVENTS]), revision: z.number().int().nonnegative() })
    .strict()
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a valid Heat event." });
  let affected: CharacterRow[];
  db.exec("BEGIN IMMEDIATE");
  try {
    affected = raiseCoreHeat(roomId, context.system, input.data.event, { revision: input.data.revision });
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof HeatError) return res.status(409).json({ error: error.message });
    throw error;
  }
  for (const row of affected) broadcastCharacterChange(row);
  broadcastRoom(roomId, { type: "encounters-updated" });
  changed(roomId, res, coreHeatStatus(roomId, parseGroupState(stateRow(roomId)?.group_json)));
});

groupRouter.post("/rooms/:roomId/group/core-recovery", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core recovery is unavailable here." });
  const input = z
    .object({ reason: z.enum(["break", "shot"]).default("shot"), revision: z.number().int().nonnegative().optional() })
    .strict()
    .safeParse(req.body ?? {});
  if (!input.success || (input.data.reason === "break" && input.data.revision === undefined))
    return res.status(400).json({ error: "Choose a recovery occasion against the current group state." });
  let recovered: ReturnType<typeof recoverCoreParty>;
  let supporting: ReturnType<typeof recoverSupportingParty> = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    if (input.data.revision !== undefined && input.data.revision !== (stateRow(roomId)?.group_revision ?? 0)) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "The group changed. Review Grit and try again." });
    }
    recovered = recoverCoreParty(coreRestingHeroes(roomId, context.system));
    if (input.data.reason === "break") supporting = recoverSupportingParty(roomId);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
  for (const { row } of recovered) broadcastCharacterChange(row);
  const result = { recovered: recovered.map(({ row, grit }) => ({ name: row.name, grit })), supporting };
  if (supporting.length) return changed(roomId, res, result);
  res.json(result);
});

groupRouter.get("/rooms/:roomId/group/core-supporting", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "No Core Supporting Character roster here." });
  res.json(coreSupportingView(roomId, context.system, req.account!.id, context.role === "gm"));
});

groupRouter.post("/rooms/:roomId/group/core-supporting", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "No Core Supporting Character roster here." });
  const input = coreSupportingInput.safeParse(req.body);
  if (!input.success)
    return res
      .status(400)
      .json({ error: input.error.issues[0]?.message ?? "Choose a valid Supporting Character action." });
  const accountId = req.account!.id;
  const director = context.role === "gm";
  let result: ReturnType<typeof applyCoreSupporting>;
  let message: ReturnType<typeof publicMessage> | undefined;
  db.exec("BEGIN IMMEDIATE");
  try {
    result = applyCoreSupporting(roomId, context.system, accountId, director, input.data);
    if (result.note) {
      const posted = db
        .prepare("INSERT INTO messages (room_id, account_id, kind, body) VALUES (?, ?, 'system', ?)")
        .run(roomId, accountId, result.note);
      message = publicMessage(
        one<Parameters<typeof publicMessage>[0]>(
          `SELECT m.id, m.room_id, m.account_id, a.username, m.kind, m.body, m.detail, m.created_at
         FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
          Number(posted.lastInsertRowid)
        )!
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof SupportingError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  for (const row of result.affected) broadcastCharacterChange(row);
  if (message) broadcastRoom(roomId, { type: "message", message });
  if (input.data.type === "left-for-dead" || input.data.type === "sacrifice")
    broadcastRoom(roomId, { type: "encounters-updated" });
  changed(roomId, res, coreSupportingView(roomId, context.system, accountId, director));
});

groupRouter.get("/rooms/:roomId/group/core-feats", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core Feats are unavailable here." });
  res.json(coreFeatView(roomId, context.system, req.account!.id, context.role === "gm"));
});

groupRouter.post("/rooms/:roomId/group/core-feats", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core Feats are unavailable here." });
  const input = coreFeatInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a valid session or Feat action." });
  const accountId = req.account!.id;
  const director = context.role === "gm";
  let result: ReturnType<typeof applyCoreFeat>;
  let message: ReturnType<typeof publicMessage>;
  db.exec("BEGIN IMMEDIATE");
  try {
    result = applyCoreFeat(roomId, context.system, accountId, director, input.data);
    const posted = db
      .prepare("INSERT INTO messages (room_id, account_id, kind, body) VALUES (?, ?, 'system', ?)")
      .run(roomId, accountId, result.note);
    message = publicMessage(
      one<Parameters<typeof publicMessage>[0]>(
        `SELECT m.id, m.room_id, m.account_id, a.username, m.kind, m.body, m.detail, m.created_at
       FROM messages m JOIN accounts a ON a.id = m.account_id WHERE m.id = ?`,
        Number(posted.lastInsertRowid)
      )!
    );
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof CoreFeatError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
  for (const row of result.affected) broadcastCharacterChange(row);
  broadcastRoom(roomId, { type: "message", message });
  changed(roomId, res, coreFeatView(roomId, context.system, accountId, director));
});

groupRouter.get("/rooms/:roomId/group/core-time-out", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core Time-Out is unavailable here." });
  res.json(coreTimeOutView(roomId, context.system, req.account!.id, context.role === "gm"));
});

groupRouter.post("/rooms/:roomId/group/core-time-out", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  if (!context || !isCoreCombatRoom(roomId, context.system))
    return res.status(404).json({ error: "Core Time-Out is unavailable here." });
  const input = timeOutInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose a valid Time-Out action." });
  let result: ReturnType<typeof applyCoreTimeOut>;
  db.exec("BEGIN IMMEDIATE");
  try {
    result = applyCoreTimeOut(roomId, context.system, req.account!.id, context.role === "gm", input.data);
    db.exec("COMMIT");
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    if (error instanceof TimeOutError || error instanceof HeatError)
      return res.status(error instanceof TimeOutError ? error.status : 409).json({ error: error.message });
    throw error;
  }
  for (const portrait of result.soldPortraits) {
    const stillUsed = one(
      `SELECT 1 FROM media WHERE stored_name = ?
      UNION ALL SELECT 1 FROM characters WHERE portrait_stored_name = ?
      UNION ALL SELECT 1 FROM group_hirelings WHERE portrait_stored_name = ?
      UNION ALL SELECT 1 FROM group_assets WHERE portrait_stored_name = ? LIMIT 1`,
      portrait,
      portrait,
      portrait,
      portrait
    );
    if (!stillUsed) removeStoredPortrait(portrait);
  }
  for (const row of result.changed) broadcastCharacterChange(row);
  if (input.data.type === "extend") broadcastRoom(roomId, { type: "encounters-updated" });
  changed(roomId, res, coreTimeOutView(roomId, context.system, req.account!.id, context.role === "gm"));
});

/** The group's own fields. The roster has its own routes, one per row. */
groupRouter.patch("/rooms/:roomId/group", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  const parsed = z
    .object({
      state: groupStateSchema,
      revision: z.number().int().nonnegative().optional(),
      updatedAt: z.string().nullable().optional()
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid group data." });
  // An already-open older client must reload, rather than silently losing its
  // conflict check when its timestamp is no longer the group's revision.
  if (parsed.data.revision === undefined && parsed.data.updatedAt !== undefined)
    return res.status(409).json({ error: "Reload this page before saving group changes." });
  let state: Record<string, unknown>;
  let result: { group_revision: number; updated_at: string };
  db.exec("BEGIN IMMEDIATE");
  try {
    const previous = stateRow(roomId);
    if (parsed.data.revision !== undefined && parsed.data.revision !== (previous?.group_revision ?? 0)) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "The group changed elsewhere. Reload before saving." });
    }
    const previousState = parseGroupState(previous?.group_json);
    const privateValues = Object.fromEntries(
      Object.entries(previousState).filter(([key]) => key.startsWith(DIRECTOR_GROUP_PREFIX))
    );
    delete parsed.data.state[CORE_HEAT_STATE];
    delete parsed.data.state[CORE_PLAN_B_STATE];
    delete parsed.data.state[CORE_SUPPORTING_STATE];
    delete parsed.data.state[CORE_FEAT_STATE];
    for (const field of context.hiddenFields) {
      delete parsed.data.state[field];
      if (field in previousState) privateValues[field] = previousState[field];
    }
    if (context.coreHeat && CORE_HEAT_STATE in previousState) parsed.data.state.heat = previousState.heat;
    // CLI edits are partial. Browser saves still replace the visible form.
    const proposed = { ...(res.locals.cliKeyId ? previousState : privateValues), ...parsed.data.state };
    if (context.corePlanB) syncCorePlanBFlags(proposed);
    if (context.core) preserveChaseState(previousState, proposed);
    const merged = groupStateSchema.safeParse(proposed);
    if (!merged.success) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: merged.error.issues[0]?.message ?? "Invalid group data." });
    }
    state = merged.data;
    result = db
      .prepare(
        `INSERT INTO room_state (room_id, group_json, group_revision, updated_at)
       VALUES (?, ?, 1, CURRENT_TIMESTAMP)
       ON CONFLICT(room_id) DO UPDATE SET group_json = excluded.group_json,
         group_revision = room_state.group_revision + 1, updated_at = CURRENT_TIMESTAMP
       RETURNING group_revision, updated_at`
      )
      .get(roomId, JSON.stringify(state)) as typeof result;
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  changed(roomId, res, {
    state: visibleGroupState(context, state),
    updatedAt: result.updated_at,
    revision: result.group_revision
  });
});

/* -------------------------------------------------------------------------- */
/* Hirelings                                                                   */
/* -------------------------------------------------------------------------- */

const sheetWriteSchema = z.object({
  name: z.string().trim().max(120).optional(),
  sheet: groupSheetSchema.optional(),
  /** Omit to write regardless; send the one you read to be told about a clash. */
  revision: z.number().int().min(0).optional()
});

groupRouter.post("/rooms/:roomId/group/hirelings", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.definition.hirelings) return res.status(404).json({ error: "This system has no hirelings." });
  const parsed = sheetWriteSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid hireling." });
  const result = db
    .prepare("INSERT INTO group_hirelings (room_id, name, sort_order, sheet_json) VALUES (?, ?, ?, ?)")
    .run(
      roomId,
      parsed.data.name ?? "",
      nextSortOrder("group_hirelings", roomId),
      JSON.stringify(parsed.data.sheet ?? {})
    );
  const row = groupRow<SheetRow>("group_hirelings", roomId, Number(result.lastInsertRowid))!;
  changed(roomId, res, { hireling: publicHireling(row) }, 201);
});

groupRouter.patch("/rooms/:roomId/group/hirelings/:hirelingId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.definition.hirelings) return res.status(404).json({ error: "Group roster not available." });
  const row = groupRow<SheetRow>("group_hirelings", roomId, Number(req.params.hirelingId));
  if (!row) return res.status(404).json({ error: "Hireling not found." });
  const parsed = sheetWriteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid hireling." });
  if (staleWrite(row, parsed.data.revision))
    return res.status(409).json({ error: "That hireling changed elsewhere. Reload before saving." });
  db.prepare(
    `UPDATE group_hirelings SET name = COALESCE(?, name), sheet_json = COALESCE(?, sheet_json),
       revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(parsed.data.name ?? null, parsed.data.sheet === undefined ? null : JSON.stringify(parsed.data.sheet), row.id);
  changed(roomId, res, { hireling: publicHireling(groupRow<SheetRow>("group_hirelings", roomId, row.id)!) });
});

/**
 * Deleting a hireling takes its portrait and its combatants with it. The
 * combatants go by foreign key now rather than by a hand-written DELETE, which
 * is the whole point of the id being a real reference.
 */
groupRouter.delete("/rooms/:roomId/group/hirelings/:hirelingId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.definition.hirelings) return res.status(404).json({ error: "Group roster not available." });
  const row = groupRow<SheetRow>("group_hirelings", roomId, Number(req.params.hirelingId));
  if (!row) return res.status(404).json({ error: "Hireling not found." });
  db.prepare("DELETE FROM group_hirelings WHERE id = ?").run(row.id);
  removeStoredPortrait(row.portrait_stored_name);
  broadcastRoom(roomId, { type: "encounters-updated" });
  changed(roomId, res, { deleted: row.id });
});

groupRouter.post("/rooms/:roomId/group/hirelings/roll", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = groupContext(req.account, roomId);
  const creationRoll = context?.definition.hirelings?.creationRoll;
  if (!context || !creationRoll) return res.status(404).json({ error: "Hireling creation is not available." });

  try {
    res.json({
      hireling: rollHirelingCreation(
        creationRoll,
        { kind: "system", system: context.system },
        undefined,
        context.definition.hirelings?.sheet.lists[0]?.key
      )
    });
  } catch (cause) {
    res.status(500).json({ error: cause instanceof Error ? cause.message : "Hireling creation failed." });
  }
});

/* -------------------------------------------------------------------------- */
/* Group assets: ships today, whatever a system declares later                  */
/* -------------------------------------------------------------------------- */

groupRouter.post("/rooms/:roomId/group/assets", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  const parsed = sheetWriteSchema
    .extend({ kind: z.string().trim().min(1).max(40).default("starship") })
    .safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid group asset." });
  const definition = context.definition.groupAssets.find((asset) => asset.kind === parsed.data.kind);
  if (!definition) return res.status(404).json({ error: "This system has no shared property of that kind." });
  let sheet;
  try {
    sheet = groupSheetSchema.parse(startingGroupAssetSheet(definition, parsed.data.sheet));
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  const result = db
    .prepare("INSERT INTO group_assets (room_id, kind, name, sort_order, sheet_json) VALUES (?, ?, ?, ?, ?)")
    .run(
      roomId,
      parsed.data.kind,
      parsed.data.name ?? "",
      nextSortOrder("group_assets", roomId),
      JSON.stringify(sheet)
    );
  const row = groupRow<AssetRow>("group_assets", roomId, Number(result.lastInsertRowid))!;
  changed(roomId, res, { asset: publicAsset(row) }, 201);
});

groupRouter.patch("/rooms/:roomId/group/assets/:assetId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  const row = groupRow<AssetRow>("group_assets", roomId, Number(req.params.assetId));
  if (!row) return res.status(404).json({ error: "Group asset not found." });
  const definition = availableAsset(context, row);
  if (!definition) return res.status(404).json({ error: "Group asset not found." });
  const parsed = sheetWriteSchema.safeParse(req.body);
  if (!parsed.success)
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid group asset." });
  if (staleWrite(row, parsed.data.revision))
    return res.status(409).json({ error: "That asset changed elsewhere. Reload before saving." });
  try {
    groupAssetSheet(definition, parsed.data.sheet ?? JSON.parse(row.sheet_json));
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  db.prepare(
    `UPDATE group_assets SET name = COALESCE(?, name), sheet_json = COALESCE(?, sheet_json),
       revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(parsed.data.name ?? null, parsed.data.sheet === undefined ? null : JSON.stringify(parsed.data.sheet), row.id);
  changed(roomId, res, { asset: publicAsset(groupRow<AssetRow>("group_assets", roomId, row.id)!) });
});

groupRouter.delete("/rooms/:roomId/group/assets/:assetId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  const row = groupRow<AssetRow>("group_assets", roomId, Number(req.params.assetId));
  if (!row || !availableAsset(context, row)) return res.status(404).json({ error: "Group asset not found." });
  db.prepare("DELETE FROM group_assets WHERE id = ?").run(row.id);
  removeStoredPortrait(row.portrait_stored_name);
  changed(roomId, res, { deleted: row.id });
});

/* -------------------------------------------------------------------------- */
/* Obligations                                                                 */
/* -------------------------------------------------------------------------- */

const obligationSchema = z.object({
  name: z.string().trim().max(120).optional(),
  owedTo: z.string().trim().max(120).optional(),
  amount: z.string().trim().max(60).optional(),
  details: z.string().max(4000).optional(),
  revision: z.number().int().min(0).optional()
});

groupRouter.post("/rooms/:roomId/group/obligations", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.definition.obligations) return res.status(404).json({ error: "Group roster not available." });
  const parsed = obligationSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Invalid obligation." });
  const result = db
    .prepare(
      "INSERT INTO group_obligations (room_id, name, owed_to, amount, details, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(
      roomId,
      parsed.data.name ?? "",
      parsed.data.owedTo ?? "",
      parsed.data.amount ?? "",
      parsed.data.details ?? "",
      nextSortOrder("group_obligations", roomId)
    );
  const row = groupRow<ObligationRow>("group_obligations", roomId, Number(result.lastInsertRowid))!;
  changed(roomId, res, { obligation: publicObligation(row) }, 201);
});

groupRouter.patch("/rooms/:roomId/group/obligations/:obligationId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.definition.obligations) return res.status(404).json({ error: "Group roster not available." });
  const row = groupRow<ObligationRow>("group_obligations", roomId, Number(req.params.obligationId));
  if (!row) return res.status(404).json({ error: "Obligation not found." });
  const parsed = obligationSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid obligation." });
  if (staleWrite(row, parsed.data.revision))
    return res.status(409).json({ error: "That obligation changed elsewhere. Reload before saving." });
  db.prepare(
    `UPDATE group_obligations SET name = COALESCE(?, name), owed_to = COALESCE(?, owed_to),
       amount = COALESCE(?, amount), details = COALESCE(?, details),
       revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(
    parsed.data.name ?? null,
    parsed.data.owedTo ?? null,
    parsed.data.amount ?? null,
    parsed.data.details ?? null,
    row.id
  );
  changed(roomId, res, { obligation: publicObligation(groupRow<ObligationRow>("group_obligations", roomId, row.id)!) });
});

groupRouter.delete("/rooms/:roomId/group/obligations/:obligationId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  if (!context.definition.obligations) return res.status(404).json({ error: "Group roster not available." });
  const row = groupRow<ObligationRow>("group_obligations", roomId, Number(req.params.obligationId));
  if (!row) return res.status(404).json({ error: "Obligation not found." });
  db.prepare("DELETE FROM group_obligations WHERE id = ?").run(row.id);
  changed(roomId, res, { deleted: row.id });
});

/* -------------------------------------------------------------------------- */
/* Order                                                                       */
/* -------------------------------------------------------------------------- */

const orderTables: Record<string, GroupRowTable> = {
  hirelings: "group_hirelings",
  assets: "group_assets",
  obligations: "group_obligations"
};

groupRouter.patch("/rooms/:roomId/group/order", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = requireGroupGm(req, res, roomId);
  if (!context) return;
  const parsed = z
    .object({
      kind: z.enum(["hirelings", "assets", "obligations"]),
      ids: z.array(z.number().int().positive()).max(500)
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Say what to reorder, and in what order." });
  if (
    (parsed.data.kind === "hirelings" && !context.definition.hirelings) ||
    (parsed.data.kind === "obligations" && !context.definition.obligations)
  )
    return res.status(404).json({ error: "Group roster not available." });
  const allowed =
    parsed.data.kind === "assets"
      ? assetsFor(roomId)
          .filter((row) => availableAsset(context, row))
          .map((row) => row.id)
      : undefined;
  reorderRows(orderTables[parsed.data.kind], roomId, parsed.data.ids, allowed);
  changed(roomId, res, { ordered: parsed.data.ids.length });
});

/* -------------------------------------------------------------------------- */
/* Portraits, on the rows themselves                                           */
/* -------------------------------------------------------------------------- */

const portraitTables = { hirelings: "group_hirelings", assets: "group_assets" } as const;
type PortraitKind = keyof typeof portraitTables;

function portraitKind(value: string): PortraitKind | undefined {
  return value === "hirelings" || value === "assets" ? value : undefined;
}

function rowAvailable(context: NonNullable<ReturnType<typeof groupContext>>, kind: PortraitKind, row: SheetRow) {
  return kind === "hirelings"
    ? Boolean(context.definition.hirelings)
    : Boolean(availableAsset(context, row as AssetRow));
}

groupRouter.get("/rooms/:roomId/group/:kind/:rowId/image", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const kind = portraitKind(String(req.params.kind));
  const context = groupContext(req.account, roomId);
  if (!kind || !context) return res.status(404).json({ error: "Image not found." });
  const row = groupRow<SheetRow>(portraitTables[kind], roomId, Number(req.params.rowId));
  if (
    !row?.portrait_stored_name ||
    !rowAvailable(context, kind, row) ||
    path.basename(row.portrait_stored_name) !== row.portrait_stored_name
  )
    return res.status(404).json({ error: "Image not found." });
  if (req.query.v === row.portrait_stored_name && redirectPreviewImage(req, res)) return;
  res.type(row.portrait_mime_type ?? "application/octet-stream");
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.setHeader(
    "Content-Disposition",
    `inline; filename*=UTF-8''${encodeURIComponent(row.portrait_filename ?? "image")}`
  );
  res.sendFile(row.portrait_stored_name, { root: uploadsDir });
});

groupRouter.post(
  "/rooms/:roomId/group/:kind/:rowId/image",
  requireAuth,
  groupImageUpload.single("file"),
  checkUploadedFile,
  (req: AuthedRequest, res) => {
    const roomId = Number(req.params.roomId);
    const kind = portraitKind(String(req.params.kind));
    const context = kind ? requireGroupGm(req, res, roomId) : undefined;
    if (!kind || !context) {
      removeUploadedPortrait(req.file);
      if (!kind) res.status(404).json({ error: "Image not found." });
      return;
    }
    const table = portraitTables[kind];
    const row = groupRow<SheetRow>(table, roomId, Number(req.params.rowId));
    if (!row || !rowAvailable(context, kind, row)) {
      removeUploadedPortrait(req.file);
      return res.status(404).json({ error: "Nothing here to give a picture to." });
    }
    if (!req.file) return res.status(400).json({ error: "Choose a PNG, JPEG, or WebP image." });
    if (!validPortraitFile(req.file)) {
      removeUploadedPortrait(req.file);
      return res.status(415).json({ error: "The file contents do not match a supported image format." });
    }
    if (storedUploadBytes() - (row.portrait_size ?? 0) + req.file.size > config.uploadLimitMb * 1024 * 1024) {
      removeUploadedPortrait(req.file);
      return res.status(413).json({ error: "The server upload-storage allowance has been reached." });
    }

    try {
      db.prepare(
        `UPDATE ${table} SET portrait_filename = ?, portrait_stored_name = ?, portrait_mime_type = ?,
           portrait_size = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(
        path.basename(req.file.originalname).slice(0, 200) || `image${portraitImageTypes.get(req.file.mimetype)}`,
        req.file.filename,
        req.file.mimetype,
        req.file.size,
        row.id
      );
    } catch (error) {
      removeUploadedPortrait(req.file);
      throw error;
    }
    if (row.portrait_stored_name !== req.file.filename) removeStoredPortrait(row.portrait_stored_name);
    const updated = groupRow<SheetRow>(table, roomId, row.id)!;
    changed(
      roomId,
      res,
      {
        [kind === "hirelings" ? "hireling" : "asset"]:
          kind === "hirelings" ? publicHireling(updated) : publicAsset(updated as AssetRow)
      },
      201
    );
  }
);

groupRouter.delete("/rooms/:roomId/group/:kind/:rowId/image", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const kind = portraitKind(String(req.params.kind));
  const context = kind ? requireGroupGm(req, res, roomId) : undefined;
  if (!kind || !context) {
    if (!kind) res.status(404).json({ error: "Image not found." });
    return;
  }
  const table = portraitTables[kind];
  const row = groupRow<SheetRow>(table, roomId, Number(req.params.rowId));
  if (!row?.portrait_stored_name || !rowAvailable(context, kind, row))
    return res.status(404).json({ error: "Image not found." });
  db.prepare(
    `UPDATE ${table} SET portrait_filename = NULL, portrait_stored_name = NULL, portrait_mime_type = NULL,
       portrait_size = NULL, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(row.id);
  removeStoredPortrait(row.portrait_stored_name);
  changed(roomId, res, { removed: row.id });
});

groupRouter.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (error instanceof multer.MulterError) {
    return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      error: error.code === "LIMIT_FILE_SIZE" ? "Group images may be at most 5 MB." : error.message
    });
  }
  if (error instanceof Error && error.message.includes("PNG, JPEG, and WebP group images"))
    return res.status(415).json({ error: error.message });
  next(error);
});

/** Every hireling in a room, for anything that needs the roster rather than one of it. */
export function roomHirelings(roomId: number) {
  return all<SheetRow>("SELECT * FROM group_hirelings WHERE room_id = ? ORDER BY sort_order, id", roomId);
}
