import { maintenanceBlocked } from "./maintenance.js";
import express from "express";
import { randomInt } from "node:crypto";
import { z } from "zod";
import {
  classifyItem,
  checkProfile,
  onlyTwoHandedWeapons,
  prepareDccCheck,
  dccInteger,
  coreStatblockDifficulty,
  encounterResources,
  itemDamage,
  itemRange,
  splitItemLabel,
  weaponsInHand,
  type ItemClassification,
  type CharacterSheetDefinition,
  type SystemId
} from "@devils-toys/shared";
import type { AuthedRequest } from "./auth.js";
import { requireAuth, roomRole } from "./auth.js";
import { all, db, one } from "./db.js";
import { imageFileUrl } from "./image-cache.js";
import {
  findAccessibleCharacter,
  findVisibleCharacter,
  publicCharacter,
  updateCharacter,
  type CharacterRow
} from "./characters.js";
import { characterItemsFor } from "./character-items.js";
import { rollDice } from "./dice.js";
import { roomHirelings } from "./group.js";
import { groupRow, publicHireling, type SheetRow } from "./group-rows.js";
import { broadcastRoom } from "./realtime.js";
import { presentDice, withRoomDice } from "./dice-3d.js";
import { catalogKey, roomNpcCatalog, roomCatalogNpc, spawnedNpcId, validateStatblock } from "./npcs.js";
import { editableEncounterNpcTextFields, parseNpcStatblock } from "./npc-statblocks.js";
import { systemOrThrow } from "./systems.js";
import { isCoreCombatRoom } from "./core-combat.js";
import { coreHeatStatus, readCoreMission } from "./core-heat.js";

export const encounterRouter = express.Router();

function tracksRounds(system: SystemId) {
  const combat = systemOrThrow(system).dccAdvancement?.combat;
  return (
    !!combat?.reuseDeedClasses?.length ||
    Object.values(combat?.equipmentAttacks ?? {}).some((attack) => attack.oncePerRound)
  );
}

/** The room's gear as its pickers offer it, resolved once and passed along. */
type RoomCatalogue = ReturnType<typeof characterItemsFor>;

interface EncounterRow {
  id: number;
  room_id: number;
  name: string;
  active: number;
  media_id: number | null;
  notes: string;
  display: "map" | "zones";
  individual_initiative: number;
  core_adrenaline: number;
  dcc_round: number;
  core_reaction_round: number;
  created_by: number;
  created_at: string;
  updated_at: string;
}

interface CombatantRow {
  id: number;
  encounter_id: number;
  kind: "character" | "hireling" | "npc";
  character_id: number | null;
  npc_id: number | null;
  hireling_id: number | null;
  name: string;
  side: string;
  initiative: number | null;
  acts_first_turn: number | null;
  sort_order: number;
  zone_id: number | null;
  map_x: number | null;
  map_y: number | null;
  hp_current: number | null;
  hp_max: number | null;
  statblock_json: string;
  conditions: string;
  included: number;
}

interface MediaRow {
  id: number;
  stored_name: string;
  room_id: number;
  kind: "map" | "scene" | "reference" | "audio";
  filename: string;
  display_name: string | null;
  visible: number;
}

function jsonObject(value: string | null | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function sidesFor(system: SystemId) {
  return systemOrThrow(system).initiative.sides ?? [];
}

function validSide(system: SystemId, side: string) {
  return sidesFor(system).some((candidate) => candidate.id === side);
}

function roomSystem(accountId: number, roomId: number) {
  const role = roomRole(accountId, roomId);
  const room = one<{ system: SystemId }>("SELECT system FROM rooms WHERE id = ?", roomId);
  return role && room ? { role, system: room.system } : undefined;
}

function gmRoom(req: AuthedRequest, res: express.Response) {
  const roomId = Number(req.params.roomId);
  if (!Number.isInteger(roomId) || roomRole(req.account!.id, roomId) !== "gm") {
    res.status(403).json({ error: "Only the room GM can manage encounters." });
    return;
  }
  return roomId;
}

function mediaFor(roomId: number, mediaId: number | null | undefined) {
  if (mediaId == null) return null;
  return one<MediaRow>(
    "SELECT id, room_id, kind, filename, display_name, stored_name, visible FROM media WHERE id = ? AND room_id = ?",
    mediaId,
    roomId
  );
}

function validateMedia(roomId: number, mediaId: number | null | undefined) {
  if (mediaId == null) return { media: null as MediaRow | null };
  const media = mediaFor(roomId, mediaId);
  if (!media || (media.kind !== "map" && media.kind !== "scene"))
    return { error: "Encounter images must be map or scene assets." };
  return { media };
}

function hpKeys(system: SystemId, hireling: boolean, characterSheet?: CharacterSheetDefinition) {
  const definition =
    characterSheet ??
    (hireling ? systemOrThrow(system).groupPage?.hirelings?.sheet : systemOrThrow(system).characterSheet);
  const fields = definition?.sections.flatMap((section) => section.fields) ?? [];
  return {
    current: fields.some((field) => field.key === "hpCurrent") ? "hpCurrent" : undefined,
    maximum: fields.some((field) => field.key === "hpMax") ? "hpMax" : undefined
  };
}

/**
 * What a sheet keeps armor under, where it keeps any. Read by convention as hit
 * points are: Monolith tracks armor as a current and a maximum, Cairn as one
 * number, and neither system's hirelings wear any.
 */
function sheetArmor(system: SystemId, sheet: Record<string, unknown>, hireling: boolean) {
  const definition = hireling
    ? systemOrThrow(system).groupPage?.hirelings?.sheet
    : systemOrThrow(system).characterSheet;
  const fields = new Set(definition?.sections.flatMap((section) => section.fields.map((field) => field.key)) ?? []);
  const key = ["armorCurrent", "armor"].find((candidate) => fields.has(candidate));
  const raw = key === undefined ? undefined : sheet[key];
  if (raw === null || raw === "") return undefined;
  const value = raw === undefined ? undefined : Number(raw);
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

/**
 * Whether this one is marked, where the system marks anyone. The same key serves
 * a sheet and a statblock, since it is one state rather than a score.
 */
function markedCritical(system: SystemId, fields: Record<string, unknown>) {
  const key = systemOrThrow(system).attributeDamage?.criticalDamage?.key;
  return key ? fields[key] === true : undefined;
}

/** The armor a creature's own statblock states, in the field the system names. */
function statblockArmor(system: SystemId, fields: Record<string, unknown>) {
  const key = systemOrThrow(system).npcStatblock.armorKey;
  const raw = key === undefined ? undefined : fields[key];
  if (raw === null || raw === "") return undefined;
  const value = raw === undefined ? undefined : Number(raw);
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

/**
 * Turns `{ str: 7 }` into the keys the target actually stores, refusing an
 * attribute the system does not spend or a sheet that has no field for it.
 */
function attributePatch(
  system: SystemId,
  kind: CombatantRow["kind"],
  attributes: Record<string, number>
): { patch: Record<string, number> } | { error: string } {
  const definition = systemOrThrow(system).attributeDamage;
  if (!definition) return { error: "This system does not track attribute damage." };
  const sheet =
    kind === "npc"
      ? undefined
      : kind === "hireling"
        ? systemOrThrow(system).groupPage?.hirelings?.sheet
        : systemOrThrow(system).characterSheet;
  const fields = new Set(sheet?.sections.flatMap((section) => section.fields.map((field) => field.key)) ?? []);
  const patch: Record<string, number> = {};
  for (const [id, value] of Object.entries(attributes)) {
    const attribute = definition.attributes.find((candidate) => candidate.id === id);
    if (!attribute) return { error: "Unknown attribute." };
    const key = kind === "npc" ? attribute.statblockKey : attribute.currentKey;
    if (!key || (kind !== "npc" && !fields.has(key))) return { error: `Nothing here records ${attribute.label}.` };
    patch[key] = value;
  }
  return { patch };
}

function weaponPayload(weapon: { name: string; held: ItemClassification }) {
  return {
    name: weapon.name,
    ...(weapon.held.damage ? { damage: weapon.held.damage } : {}),
    ...(weapon.held.traits?.length ? { traits: weapon.held.traits } : {}),
    ...(weapon.held.range ? { range: weapon.held.range } : {}),
    ...(weapon.held.notes ? { notes: weapon.held.notes } : {})
  };
}

/**
 * What a sheet has in hand, so the rail can put it beside the name: the weapon
 * chosen from those within reach, and the second one where they are fighting
 * with both. Read on the server because a hireling's sheet is not sent to
 * players, who may still roll one's attack.
 */
function sheetWeapons(system: SystemId, sheet: Record<string, unknown>, hireling: boolean) {
  const definition = hireling
    ? systemOrThrow(system).groupPage?.hirelings?.sheet
    : systemOrThrow(system).characterSheet;
  const list = definition?.lists[0];
  if (!list) return {};
  const { main, offhand } = weaponsInHand(sheet, list);
  return {
    ...(main ? { weapon: weaponPayload(main) } : {}),
    ...(offhand ? { offhand: weaponPayload(offhand) } : {})
  };
}

/**
 * A weapon the room's own pickers offer, matched by the label they write. This
 * is how a creature given a weapon from the catalogue carries it on exactly the
 * terms a character's slot does — the entry's own damage, traits, and reach,
 * rather than a second reading of the text those were written from. It is the
 * same preference `catalogueClassification` applies to a filled slot.
 */
function catalogueWeapon(catalogue: RoomCatalogue, label: string) {
  for (const items of Object.values(catalogue)) {
    const item = items.find((entry) => entry.label === label);
    if (!item?.weapon) continue;
    return {
      name: item.name.slice(0, 60),
      ...(item.damage ? { damage: item.damage } : {}),
      ...(item.traits?.length ? { traits: item.traits } : {}),
      ...(item.range ? { range: item.range } : {})
    };
  }
  return undefined;
}

/** What a creature fights with, from one of the statblock fields that say so. */
function statblockWeapon(system: SystemId, catalogue: RoomCatalogue, fields: Record<string, unknown>, key: string) {
  const statblock = systemOrThrow(system).npcStatblock;
  const attacks = String(fields[key] ?? "").trim();
  if (!attacks) return undefined;
  const chosen = catalogueWeapon(catalogue, attacks);
  if (chosen) return chosen;
  const weaponRange = statblock.weaponRange;
  const { name, spec, trailing } = splitItemLabel(attacks);
  // A statblock usually writes an attack the way a slot does — "Laser Rifle
  // (D8 thermal)" — and the parenthetical is read as any other weapon's is.
  if (spec) {
    const held = classifyItem({ name, spec, detail: trailing, weaponRange });
    return {
      name: (name || attacks).slice(0, 60),
      ...(held.damage ? { damage: held.damage } : {}),
      ...(held.traits?.length ? { traits: held.traits } : {}),
      ...(held.range ? { range: held.range } : {})
    };
  }
  // Some bestiary lines state it bare, as "D6 Bite". There the die is the damage
  // and what is left is what the thing is called; none of it is a trait.
  const damage = itemDamage(attacks);
  const bare = damage ? attacks.replace(damage, "").trim() : attacks;
  return {
    name: (bare || attacks).slice(0, 60),
    ...(damage ? { damage } : {}),
    range: itemRange({ name: bare }, weaponRange)
  };
}

/**
 * Both of a creature's weapons, as the same pair a sheet hands over: what it
 * leads with, and the other hand where it has one. A slot left empty is absent
 * rather than blank, so the rail draws one mark for one weapon.
 */
function statblockWeapons(system: SystemId, catalogue: RoomCatalogue, fields: Record<string, unknown>) {
  const [first, second] = systemOrThrow(system).npcStatblock.weaponKeys ?? [];
  const weapon = first ? statblockWeapon(system, catalogue, fields, first) : undefined;
  const offhand = second ? statblockWeapon(system, catalogue, fields, second) : undefined;
  return {
    ...(weapon ? { weapon } : {}),
    ...(offhand ? { offhand } : {})
  };
}

function statblock(value: string | null | undefined) {
  return jsonObject(value);
}

/**
 * The room's hirelings by id. A hireling is a row with its own sheet and its own
 * portrait, so one lookup answers both — where this used to scan the group blob
 * for a string and then ask a second table for the picture.
 */
function hirelingsById(roomId: number) {
  return new Map(roomHirelings(roomId).map((row) => [row.id, publicHireling(row)]));
}

/**
 * The encounter's own image. Unlike the Library, this ignores the asset's
 * visibility: a map is put on the encounter tab to be looked at, and doing so
 * says nothing about whether the Maps tab has revealed it. The two are separate
 * decisions, and neither changes the other.
 */
function publicMedia(roomId: number, media: MediaRow | null) {
  if (!media) return null;
  return {
    id: media.id,
    roomId,
    kind: media.kind,
    filename: media.filename,
    displayName: media.display_name,
    visible: Boolean(media.visible),
    url: imageFileUrl(media.id, media.stored_name)
  };
}

interface CardDraft {
  groups?: number[][];
  picks: { combatantId: number; rank: number }[];
  offer?: { combatantId: number; ranks: number[] };
}

function cardDraft(encounterId: number, included: Set<number>): CardDraft | undefined {
  const row = one<{ draft_json: string }>(
    "SELECT draft_json FROM encounter_card_drafts WHERE encounter_id=?",
    encounterId
  );
  if (!row) return;
  const draft: CardDraft = JSON.parse(row.draft_json);
  draft.groups = draft.groups
    ?.map((group) => group.filter((id) => included.has(id)))
    .filter((group) => group.length > 1);
  draft.picks = draft.picks.filter((pick) => included.has(pick.combatantId));
  if (draft.offer && !included.has(draft.offer.combatantId)) delete draft.offer;
  return draft;
}

function initiativeSlots(encounterId: number, visible: Set<number>) {
  const rows = all<{ rank: number; combatantId: number; used: string | null; waited: number }>(
    `SELECT s.rank,m.combatant_id AS combatantId,
       CASE WHEN u.slot_id IS NULL THEN s.used ELSE u.used END AS used,s.waited FROM initiative_slots s
     JOIN initiative_slot_members m ON m.slot_id=s.id
     LEFT JOIN initiative_member_uses u ON u.slot_id=s.id AND u.combatant_id=m.combatant_id
     JOIN encounter_combatants c ON c.id=m.combatant_id
     WHERE s.encounter_id=? AND c.included=1 ORDER BY s.rank,m.combatant_id`,
    encounterId
  );
  const slots = new Map<
    number,
    {
      rank: number;
      combatantId: number;
      combatantIds: number[];
      used: string | null;
      waited: boolean;
      memberUses: Record<number, string | null>;
    }
  >();
  for (const row of rows) {
    if (!visible.has(row.combatantId)) continue;
    const slot = slots.get(row.rank);
    if (slot) {
      slot.combatantIds.push(row.combatantId);
      slot.memberUses[row.combatantId] = row.used;
      if (!row.used) slot.used = null;
    } else
      slots.set(row.rank, {
        ...row,
        combatantIds: [row.combatantId],
        waited: Boolean(row.waited),
        memberUses: { [row.combatantId]: row.used }
      });
  }
  return [...slots.values()];
}

/** Build the encounter as seen by one account. All player filtering happens here. */
export function visibleEncounter(accountId: number, roomId: number, encounterId: number) {
  const context = roomSystem(accountId, roomId);
  if (!context) return;
  const encounter = one<EncounterRow>("SELECT * FROM encounters WHERE id = ? AND room_id = ?", encounterId, roomId);
  if (!encounter || (context.role === "player" && !encounter.active)) return;
  const system = systemOrThrow(context.system);
  const outgunnedNpcTracker = context.system === "outgunned";
  const hirelings = hirelingsById(roomId);
  const coreDirector = context.role === "gm" && isCoreCombatRoom(roomId, context.system);
  const heatFeatBonus = coreDirector ? coreHeatStatus(roomId, readCoreMission(roomId).group).featBonus : 0;
  // Built once here rather than per weapon per combatant: resolving the room's
  // overlay costs two queries and a copy of the whole catalogue, and a fight
  // with a dozen creatures asked for it two dozen times.
  const catalogue = characterItemsFor(context.system, roomId);
  const rows = all<CombatantRow>(
    "SELECT * FROM encounter_combatants WHERE encounter_id = ? ORDER BY sort_order, id",
    encounterId
  );
  type VisibleCombatant = Record<string, unknown> &
    Pick<CombatantRow, "id" | "kind" | "side"> & {
      included: boolean;
      character?: ReturnType<typeof publicCharacter>;
      hireling?: Record<string, unknown>;
      statblock?: ReturnType<typeof statblock>;
    };
  const tieRules = system.dccAdvancement?.play?.initiativeTies ?? [];
  const ties = new Map<number, number[]>();
  function recordTie(id: number, stats: Record<string, unknown>) {
    if (!tieRules.length) return;
    ties.set(
      id,
      tieRules.map(({ fields, kind }) => {
        const key = fields.find((k) => Object.hasOwn(stats, k) && stats[k] != null);
        if (!key) return 0;
        const value = stats[key];
        if (kind === "number") return dccInteger(value) ?? 0;
        return Number(/^(\d+)(?:d\d+.*)?$/i.exec(String(value).trim())?.[1] ?? 0);
      })
    );
  }
  const combatants = rows.flatMap((row): VisibleCombatant[] => {
    const common = {
      id: row.id,
      kind: row.kind,
      name: row.name,
      side: row.side,
      initiative: row.initiative,
      actsFirstTurn: row.acts_first_turn === null ? null : Boolean(row.acts_first_turn),
      sortOrder: row.sort_order,
      included: Boolean(row.included),
      zoneId: row.zone_id,
      mapPosition:
        row.map_x === null || row.map_y === null
          ? null
          : {
              x: row.map_x,
              y: row.map_y
            },
      conditions: context.role === "gm" ? row.conditions : undefined
    };
    if (row.kind === "character") {
      if (row.character_id === null) return [];
      const visible = findVisibleCharacter(accountId, roomId, row.character_id);
      if (!visible) return [];
      const character = publicCharacter(visible.row as CharacterRow, roomId);
      recordTie(row.id, character.sheet);
      const definition = character.sheetDefinition ?? system.characterSheet;
      const keys = hpKeys(context.system, false, definition);
      return [
        {
          ...common,
          sourceId: row.character_id,
          name: character.name,
          imageUrl: character.portraitUrl,
          hpCurrent: keys.current ? (character.sheet[keys.current] ?? null) : undefined,
          hpMax: keys.maximum ? (character.sheet[keys.maximum] ?? null) : undefined,
          resources: encounterResources(definition, character.sheet),
          armor: sheetArmor(context.system, character.sheet as Record<string, unknown>, false),
          criticalDamage: markedCritical(context.system, character.sheet as Record<string, unknown>),
          ...sheetWeapons(context.system, character.sheet as Record<string, unknown>, false),
          character
        }
      ];
    }
    if (row.kind === "hireling") {
      if (!row.hireling_id) return [];
      const hireling = hirelings.get(row.hireling_id);
      // A foreign key keeps this from happening now; the guard stays because a
      // missing hireling should thin the roster rather than fail the request.
      if (!hireling) return [];
      const sheet = hireling.sheet;
      recordTie(row.id, sheet);
      return [
        {
          ...common,
          sourceId: row.hireling_id,
          name: hireling.name || row.name,
          imageUrl: hireling.imageUrl,
          hpCurrent: sheet.hpCurrent ?? null,
          hpMax: sheet.hpMax ?? null,
          armor: sheetArmor(context.system, sheet, true),
          criticalDamage: markedCritical(context.system, sheet),
          ...sheetWeapons(context.system, sheet, true),
          hireling: context.role === "gm" ? { id: hireling.id, name: hireling.name, ...sheet } : undefined
        }
      ];
    }
    // NPCs have no image store of their own yet, so they always fall back to the
    // initial the client draws in place of a portrait.
    const npcStats = statblock(row.statblock_json);
    recordTie(row.id, npcStats);
    const showNpcTracker = outgunnedNpcTracker && (context.role === "gm" || common.included);
    const current = row.hp_current;
    const maximum = row.hp_max;
    const npcGrit =
      showNpcTracker &&
      system.npcStatblock.hitPointsKey === "grit" &&
      current !== null &&
      maximum !== null &&
      Number.isSafeInteger(current) &&
      Number.isSafeInteger(maximum) &&
      current >= 0 &&
      current <= maximum
        ? { current, maximum }
        : undefined;
    return [
      {
        ...common,
        sourceId: row.npc_id,
        imageUrl:
          typeof npcStats.portrait === "string" && npcStats.portrait.startsWith("data:image/jpeg;base64,")
            ? npcStats.portrait
            : null,
        hpCurrent: context.role === "gm" ? row.hp_current : undefined,
        hpMax: context.role === "gm" ? row.hp_max : undefined,
        npcGrit,
        npcAttackDifficulty: showNpcTracker ? coreStatblockDifficulty(npcStats.attack) : undefined,
        npcDefenseDifficulty: showNpcTracker ? coreStatblockDifficulty(npcStats.defense) : undefined,
        armor: statblockArmor(context.system, npcStats),
        criticalDamage: markedCritical(context.system, npcStats),
        ...statblockWeapons(context.system, catalogue, npcStats),
        statblock: context.role === "gm" ? npcStats : undefined,
        heatFeatBonus: row.side === "enemies" && heatFeatBonus ? heatFeatBonus : undefined,
        npcId: context.role === "gm" ? row.npc_id : undefined
      }
    ];
  });
  // Send the relative order for actual ties only. Private stat blocks stay on the server.
  if (tieRules.length) {
    const groups = new Map<number, VisibleCombatant[]>();
    for (const actor of combatants) {
      if (!actor.included || typeof actor.initiative !== "number") continue;
      const group = groups.get(actor.initiative) ?? [];
      group.push(actor);
      groups.set(actor.initiative, group);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group
        .sort((a, b) => {
          const left = ties.get(a.id)!,
            right = ties.get(b.id)!;
          for (let i = 0; i < tieRules.length; i++) {
            const delta = (right?.[i] ?? 0) - (left?.[i] ?? 0);
            if (delta) return delta;
          }
          return 0;
        })
        .forEach((actor, index) => {
          actor.dccTieRank = index;
        });
    }
  }
  const media = publicMedia(roomId, mediaFor(roomId, encounter.media_id) ?? null);
  const cardState =
    system.initiative.model === "cards"
      ? one<{ round: number; revision: number }>(
          "SELECT round,revision FROM encounter_card_rounds WHERE encounter_id=?",
          encounterId
        )
      : undefined;
  const included = new Set<number>(combatants.filter((actor) => actor.included).map((actor) => actor.id));
  return {
    id: encounter.id,
    name: encounter.name,
    active: Boolean(encounter.active),
    coreAdrenaline: coreDirector ? encounter.core_adrenaline : undefined,
    dccRound: tracksRounds(context.system) ? encounter.dcc_round : undefined,
    coreReactionRound: coreDirector ? encounter.core_reaction_round : undefined,
    media,
    notes: context.role === "gm" ? encounter.notes : undefined,
    display: encounter.display === "zones" ? "zones" : "map",
    zones: all<{ id: number; name: string; sortOrder: number }>(
      "SELECT id, name, sort_order AS sortOrder FROM encounter_zones WHERE encounter_id = ? ORDER BY sort_order, id",
      encounter.id
    ),
    individualInitiative: Boolean(encounter.individual_initiative),
    sides: all<{ side: string; initiative: number | null }>(
      "SELECT side, initiative FROM encounter_sides WHERE encounter_id = ? ORDER BY rowid",
      encounter.id
    ),
    combatants,
    initiative: system.initiative,
    cardRound:
      system.initiative.model === "cards"
        ? {
            round: cardState?.round ?? 0,
            revision: cardState?.revision ?? 0,
            draft: context.role === "gm" ? cardDraft(encounterId, included) : undefined,
            slots: initiativeSlots(encounterId, included)
          }
        : undefined,
    // The rail renders a statblock from this rather than guessing at field names.
    npcStatblock: context.role === "gm" ? system.npcStatblock : undefined,
    // Not GM-only: a player spends their own character's attributes from the rail.
    attributeDamage: system.attributeDamage,
    rangedWeaponIcon: system.rangedWeaponIcon,
    system: context.system,
    role: context.role
  };
}

function encounterForGm(accountId: number, roomId: number, encounterId: number) {
  if (roomRole(accountId, roomId) !== "gm") return;
  const context = roomSystem(accountId, roomId);
  const encounter = one<EncounterRow>("SELECT * FROM encounters WHERE id = ? AND room_id = ?", encounterId, roomId);
  return context && encounter ? { context, encounter } : undefined;
}

encounterRouter.get("/rooms/:roomId/encounters", requireAuth, (req: AuthedRequest, res) => {
  const roomId = Number(req.params.roomId);
  const context = roomSystem(req.account!.id, roomId);
  if (!context) return res.status(404).json({ error: "Room not found." });
  const ids = all<{ id: number }>(
    `SELECT id FROM encounters WHERE room_id = ? ${context.role === "player" ? "AND active = 1" : ""} ORDER BY active DESC, updated_at DESC, id DESC`,
    roomId
  );
  res.json({ encounters: ids.map((row) => visibleEncounter(req.account!.id, roomId, row.id)).filter(Boolean) });
});

encounterRouter.get("/rooms/:roomId/encounters/:encounterId", requireAuth, (req: AuthedRequest, res) => {
  const value = visibleEncounter(req.account!.id, Number(req.params.roomId), Number(req.params.encounterId));
  if (!value) return res.status(404).json({ error: "Encounter not found." });
  res.json({ encounter: value });
});

encounterRouter.post("/rooms/:roomId/encounters", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(120),
      notes: z.string().max(10000).default(""),
      mediaId: z.number().int().positive().nullable().optional(),
      individualInitiative: z.boolean().default(false)
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Give the encounter a name and valid settings." });
  const context = roomSystem(req.account!.id, roomId)!;
  if (parsed.data.individualInitiative && !systemOrThrow(context.system).initiative.allowIndividualVariant)
    return res.status(400).json({ error: "Individual initiative is not available for this system." });
  const media = validateMedia(roomId, parsed.data.mediaId);
  if ("error" in media) return res.status(400).json({ error: media.error });
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare(
        `INSERT INTO encounters (room_id, name, media_id, notes, individual_initiative, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        roomId,
        parsed.data.name,
        parsed.data.mediaId ?? null,
        parsed.data.notes,
        parsed.data.individualInitiative ? 1 : 0,
        req.account!.id
      );
    const id = Number(result.lastInsertRowid);
    for (const side of sidesFor(context.system))
      db.prepare("INSERT INTO encounter_sides (encounter_id, side) VALUES (?, ?)").run(id, side.id);
    db.exec("COMMIT");
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.status(201).json({ encounter: visibleEncounter(req.account!.id, roomId, id) });
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
});

encounterRouter.post("/rooms/:roomId/encounters/:encounterId/cards", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const encounterId = Number(req.params.encounterId);
  const access = encounterForGm(req.account!.id, roomId, encounterId);
  if (!access) return res.status(404).json({ error: "Encounter not found." });
  const config = systemOrThrow(access.context.system).initiative;
  if (config.model !== "cards" || !config.cards)
    return res.status(400).json({ error: "This system has no initiative deck." });
  const input = z
    .discriminatedUnion("action", [
      z
        .object({
          action: z.literal("deal"),
          drawFor: z.number().int().positive().optional(),
          revision: z.number().int().nonnegative(),
          picks: z
            .array(
              z
                .object({
                  combatantId: z.number().int().positive(),
                  retain: z.literal(true).optional(),
                  rank: z.number().int().positive()
                })
                .strict()
            )
            .max(config.cards.size)
            .optional(),
          groups: z.array(z.array(z.number().int().positive()).min(2)).max(config.cards.size).optional()
        })
        .strict(),
      z
        .object({
          action: z.literal("keep"),
          revision: z.number().int().nonnegative(),
          rank: z.number().int().positive()
        })
        .strict(),
      z
        .object({
          action: z.literal("wait"),
          revision: z.number().int().nonnegative(),
          rank: z.number().int().positive(),
          target: z.number().int().positive()
        })
        .strict(),
      z
        .object({
          action: z.literal("mark"),
          combatantId: z.number().int().positive().optional(),
          revision: z.number().int().nonnegative(),
          rank: z.number().int().positive(),
          used: z.enum(["turn", "reaction"]).nullable()
        })
        .strict()
    ])
    .safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Invalid card action." });
  let view: ReturnType<typeof visibleEncounter>;
  db.exec("BEGIN IMMEDIATE");
  try {
    // A visiting character can leave the GM's roster between the deal and a turn.
    view = visibleEncounter(req.account!.id, roomId, encounterId);
    if (!view?.cardRound) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Encounter not found." });
    }
    const { revision, slots: visibleSlots } = view.cardRound;
    if (revision !== input.data.revision) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "The initiative cards changed. Refresh the encounter." });
    }
    let round = view.cardRound.round;
    let draft = view.cardRound.draft;
    const actors = view.combatants.filter((actor) => actor.included);
    if (input.data.action === "keep") {
      if (!draft?.offer?.ranks.includes(input.data.rank)) {
        db.exec("ROLLBACK");
        return res.status(400).json({ error: "Choose one of the two offered cards." });
      }
      draft.picks.push({ combatantId: draft.offer.combatantId, rank: input.data.rank });
      delete draft.offer;
    } else if (input.data.action === "deal") {
      if (draft && (draft.offer || input.data.picks)) {
        db.exec("ROLLBACK");
        return res.status(400).json({ error: "Finish the current draw without changing reservations." });
      }
      const groups = new Map<number, number[]>();
      const byId = new Map(actors.map((actor) => [actor.id, actor]));
      const dealGroups = input.data.groups ?? draft?.groups ?? [];
      for (const group of dealGroups) {
        for (const id of group) {
          const actor = byId.get(id);
          const turns = actor?.statblock?.[config.cards.slotsFrom];
          if (
            !config.cards.npcGroups ||
            groups.has(id) ||
            actor?.kind !== "npc" ||
            actor.side !== byId.get(group[0])?.side ||
            (turns !== undefined && turns !== "")
          ) {
            db.exec("ROLLBACK");
            return res.status(400).json({ error: "Group distinct included ordinary NPCs on the same side." });
          }
          groups.set(id, group);
        }
      }
      const slots: number[] = [];
      for (const actor of actors) {
        const value = actor.statblock?.[config.cards.slotsFrom];
        if (groups.has(actor.id) && groups.get(actor.id)![0] !== actor.id) continue;
        const count = value === undefined || value === "" ? 1 : Number(value);
        if (!Number.isInteger(count) || count < 1 || count + slots.length > config.cards.size) {
          db.exec("ROLLBACK");
          return res.status(400).json({
            error: "Check the monster turn counts and the number of included actors. The deal must fit the deck."
          });
        }
        for (let i = 0; i < count; i++) slots.push(actor.id);
      }
      if (!slots.length) {
        db.exec("ROLLBACK");
        return res.status(400).json({ error: "Include a combatant before dealing." });
      }
      const ranks = Array.from({ length: config.cards.size }, (_, i) => i + 1);
      const picks = draft?.picks ?? input.data.picks ?? [];
      const reserved = new Map<number, number>();
      for (const pick of picks) {
        const owner = groups.get(pick.combatantId)?.[0] ?? pick.combatantId;
        if (
          (!draft &&
            ("retain" in pick
              ? !config.cards.retainLabel ||
                byId.get(owner)?.kind !== "character" ||
                !visibleSlots.some((slot) => slot.rank === pick.rank && slot.combatantId === owner)
              : round !== 0 || !config.cards.firstRoundPicks)) ||
          !slots.includes(owner) ||
          reserved.has(owner) ||
          !ranks.includes(pick.rank)
        ) {
          db.exec("ROLLBACK");
          return res.status(400).json({ error: "Choose distinct available cards or retain a character’s own card." });
        }
        reserved.set(owner, pick.rank);
        ranks.splice(ranks.indexOf(pick.rank), 1);
      }
      const drawFor = input.data.drawFor;
      if (drawFor !== undefined) {
        if (
          !config.cards.drawTwoLabel ||
          byId.get(drawFor)?.kind !== "character" ||
          reserved.has(drawFor) ||
          ranks.length < 2
        ) {
          db.exec("ROLLBACK");
          return res.status(400).json({ error: "Choose a character without a reservation and leave two free cards." });
        }
        const draw = () => ranks.splice(randomInt(ranks.length), 1)[0];
        draft = {
          groups: dealGroups,
          picks: Array.from(reserved, ([combatantId, rank]) => ({ combatantId, rank })),
          offer: { combatantId: drawFor, ranks: [draw(), draw()] }
        };
      } else {
        draft = undefined;
        db.prepare("DELETE FROM initiative_slots WHERE encounter_id=?").run(encounterId);
        const insert = db.prepare("INSERT INTO initiative_slots(encounter_id,rank) VALUES(?,?)");
        const member = db.prepare("INSERT INTO initiative_slot_members(slot_id,combatant_id) VALUES(?,?)");
        for (const actor of slots) {
          const rank = reserved.get(actor) ?? ranks.splice(randomInt(ranks.length), 1)[0];
          reserved.delete(actor);
          const slot = insert.run(encounterId, rank).lastInsertRowid;
          for (const id of groups.get(actor) ?? [actor]) member.run(slot, id);
        }
        round++;
      }
    } else if (input.data.action === "wait") {
      const ready = visibleSlots.filter((slot) => !slot.used);
      const source = ready[0];
      const actor = source && view.combatants.find((entry) => entry.id === source.combatantId);
      const targetRank = input.data.target;
      const target = ready.find((slot) => slot.rank === targetRank);
      if (
        !config.cards.waiting ||
        !source ||
        source.rank !== input.data.rank ||
        !target ||
        target.rank <= source.rank ||
        target.waited ||
        source.combatantId === target.combatantId ||
        (actor?.kind === "npc" && Number(actor.statblock?.[config.cards.slotsFrom]) > 0)
      ) {
        db.exec("ROLLBACK");
        return res.status(400).json({
          error: "Only the current non-monster turn may wait for a later unused card whose owner has not waited."
        });
      }
      const swap = db.prepare("UPDATE initiative_slots SET rank=?,waited=? WHERE encounter_id=? AND rank=?");
      swap.run(0, 1, encounterId, source.rank);
      swap.run(source.rank, 0, encounterId, target.rank);
      swap.run(target.rank, 1, encounterId, 0);
    } else {
      const { rank, used } = input.data;
      if (!visibleSlots.some((slot) => slot.rank === rank)) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "That turn card is no longer available." });
      }
      const members = visibleSlots.find((slot) => slot.rank === rank)!.combatantIds;
      const id = input.data.combatantId ?? (members.length === 1 ? members[0] : undefined);
      if (!id || !members.includes(id)) {
        db.exec("ROLLBACK");
        return res.status(400).json({ error: "Choose a member of this initiative card." });
      }
      db.prepare(
        `INSERT OR REPLACE INTO initiative_member_uses(slot_id,combatant_id,used)
        SELECT id,?,? FROM initiative_slots WHERE encounter_id=? AND rank=?`
      ).run(id, used, encounterId, rank);
    }
    if (draft)
      db.prepare("INSERT OR REPLACE INTO encounter_card_drafts(encounter_id,draft_json) VALUES(?,?)").run(
        encounterId,
        JSON.stringify(draft)
      );
    else db.prepare("DELETE FROM encounter_card_drafts WHERE encounter_id=?").run(encounterId);
    db.prepare(
      `INSERT INTO encounter_card_rounds(encounter_id,round,revision) VALUES(?,?,?)
      ON CONFLICT(encounter_id) DO UPDATE SET round=excluded.round,revision=excluded.revision`
    ).run(encounterId, round, revision + 1);
    view.cardRound = {
      round,
      draft,
      revision: revision + 1,
      slots: initiativeSlots(encounterId, new Set(actors.map((actor) => actor.id)))
    };
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoom(roomId, { type: "encounters-updated" });
  return res.json({ encounter: view });
});

encounterRouter.patch("/rooms/:roomId/encounters/:encounterId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(120).optional(),
      notes: z.string().max(10000).optional(),
      mediaId: z.number().int().positive().nullable().optional(),
      display: z.enum(["map", "zones"]).optional(),
      individualInitiative: z.boolean().optional(),
      coreAdrenalineDelta: z.union([z.literal(-1), z.literal(1)]).optional()
    })
    .refine((value) => Object.keys(value).length > 0)
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid encounter update." });
  if (parsed.data.coreAdrenalineDelta !== undefined && !isCoreCombatRoom(roomId, existing.context.system))
    return res.status(400).json({ error: "Director Adrenaline is available in Core encounters." });
  if (parsed.data.individualInitiative && !systemOrThrow(existing.context.system).initiative.allowIndividualVariant)
    return res.status(400).json({ error: "Individual initiative is not available for this system." });
  const media = validateMedia(roomId, parsed.data.mediaId);
  if ("error" in media) return res.status(400).json({ error: media.error });
  db.prepare(
    `UPDATE encounters SET name = COALESCE(?, name), notes = COALESCE(?, notes), media_id = CASE WHEN ? THEN ? ELSE media_id END,
       display = COALESCE(?, display), individual_initiative = COALESCE(?, individual_initiative),
       core_adrenaline = MAX(0, core_adrenaline + ?),
       updated_at = CURRENT_TIMESTAMP WHERE id = ? AND room_id = ?`
  ).run(
    parsed.data.name ?? null,
    parsed.data.notes ?? null,
    parsed.data.mediaId !== undefined ? 1 : 0,
    parsed.data.mediaId ?? null,
    parsed.data.display ?? null,
    parsed.data.individualInitiative === undefined ? null : parsed.data.individualInitiative ? 1 : 0,
    parsed.data.coreAdrenalineDelta ?? 0,
    existing.encounter.id,
    roomId
  );
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
});

encounterRouter.delete("/rooms/:roomId/encounters/:encounterId", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const result = db
    .prepare("DELETE FROM encounters WHERE id = ? AND room_id = ?")
    .run(Number(req.params.encounterId), roomId);
  if (!result.changes) return res.status(404).json({ error: "Encounter not found." });
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.status(204).end();
});

encounterRouter.post("/rooms/:roomId/encounters/:encounterId/activate", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  const confirm = z.object({ confirm: z.boolean().default(false) }).safeParse(req.body ?? {}).data?.confirm ?? false;
  const active = one<{ id: number; name: string }>(
    "SELECT id, name FROM encounters WHERE room_id = ? AND active = 1 AND id <> ? LIMIT 1",
    roomId,
    existing.encounter.id
  );
  if (active && !confirm)
    return res.status(409).json({ error: `Another encounter is active: ${active.name}.`, requiresConfirmation: true });
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `UPDATE encounters SET active = 0, core_reaction_round = -ABS(core_reaction_round)
      WHERE room_id = ? AND active = 1 AND id <> ?`
    ).run(roomId, existing.encounter.id);
    db.prepare("UPDATE encounters SET active = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND room_id = ?").run(
      existing.encounter.id,
      roomId
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
});

encounterRouter.delete("/rooms/:roomId/encounters/:encounterId/activate", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const result = db
    .prepare(
      `UPDATE encounters SET active = 0, core_reaction_round = -ABS(core_reaction_round),
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND room_id = ?`
    )
    .run(Number(req.params.encounterId), roomId);
  if (!result.changes) return res.status(404).json({ error: "Encounter not found." });
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.status(204).end();
});

encounterRouter.post(
  "/rooms/:roomId/encounters/:encounterId/dcc-next-round",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
    if (!existing || !tracksRounds(existing.context.system))
      return res.status(404).json({ error: "Round tracking is unavailable for this encounter." });
    const input = z.object({ expectedRound: z.number().int().positive() }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Choose the current round." });
    const result = db
      .prepare(
        `UPDATE encounters SET dcc_round = dcc_round + 1, updated_at = CURRENT_TIMESTAMP
     WHERE room_id = ? AND id = ? AND active = 1 AND dcc_round = ?`
      )
      .run(roomId, existing.encounter.id, input.data.expectedRound);
    if (!result.changes) return res.status(409).json({ error: "The active encounter or round changed." });
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.status(204).end();
  }
);

encounterRouter.post(
  "/rooms/:roomId/encounters/:encounterId/core-reaction-turn",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
    if (!existing || !isCoreCombatRoom(roomId, existing.context.system))
      return res.status(404).json({ error: "Core Reaction Turns are unavailable in this encounter." });
    const input = z.object({ open: z.boolean(), expectedRound: z.number().int() }).strict().safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Choose whether to open or close the Reaction Turn." });
    const { open, expectedRound } = input.data;
    if (open === expectedRound > 0)
      return res.status(409).json({ error: "The Reaction Turn is already in that state." });
    const next = open ? Math.abs(expectedRound) + 1 : -expectedRound;
    const changed = db
      .prepare(
        `UPDATE encounters SET core_reaction_round = ?, updated_at = CURRENT_TIMESTAMP
    WHERE room_id = ? AND id = ? AND active = 1 AND core_reaction_round = ?`
      )
      .run(next, roomId, existing.encounter.id, expectedRound);
    if (!changed.changes) return res.status(409).json({ error: "The active encounter or Reaction Turn changed." });
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
  }
);

encounterRouter.patch("/rooms/:roomId/encounters/:encounterId/sides/:side", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  const side = String(req.params.side);
  if (existing.context.system && !validSide(existing.context.system, side))
    return res.status(400).json({ error: "Unknown encounter side." });
  if (systemOrThrow(existing.context.system).initiative.sideOrder !== "roll")
    return res.status(400).json({ error: "This system uses fixed side order." });
  const parsed = z.object({ initiative: z.number().int().nullable() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Initiative must be an integer or null." });
  const result = db
    .prepare("UPDATE encounter_sides SET initiative = ? WHERE encounter_id = ? AND side = ?")
    .run(parsed.data.initiative, existing.encounter.id, side);
  if (!result.changes) return res.status(404).json({ error: "Encounter side not found." });
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
});

encounterRouter.post("/rooms/:roomId/encounters/:encounterId/zones", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  const parsed = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Give the zone a name." });
  // Zones read left to right, so a new one joins the right-hand end.
  const last =
    one<{ last: number | null }>(
      "SELECT MAX(sort_order) AS last FROM encounter_zones WHERE encounter_id = ?",
      existing.encounter.id
    )?.last ?? -1;
  db.prepare("INSERT INTO encounter_zones (encounter_id, name, sort_order) VALUES (?, ?, ?)").run(
    existing.encounter.id,
    parsed.data.name,
    last + 1
  );
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.status(201).json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
});

/**
 * Lays the zones out again in the order given. The whole board is sent rather
 * than one zone's new place, so the result cannot depend on which order a run of
 * single writes happened to arrive in.
 */
encounterRouter.patch("/rooms/:roomId/encounters/:encounterId/zones", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  const parsed = z.object({ order: z.array(z.number().int().positive()).max(60) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Give the zones in the order they should read." });
  const zones = all<{ id: number }>("SELECT id FROM encounter_zones WHERE encounter_id = ?", existing.encounter.id);
  const given = new Set(parsed.data.order);
  if (
    given.size !== parsed.data.order.length ||
    zones.length !== given.size ||
    zones.some((zone) => !given.has(zone.id))
  )
    return res.status(400).json({ error: "Order every zone of this encounter exactly once." });
  const place = db.prepare("UPDATE encounter_zones SET sort_order = ? WHERE id = ? AND encounter_id = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    parsed.data.order.forEach((id, index) => place.run(index, id, existing.encounter.id));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
});

encounterRouter.patch(
  "/rooms/:roomId/encounters/:encounterId/zones/:zoneId",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
    if (!existing) return res.status(404).json({ error: "Encounter not found." });
    const parsed = z
      .object({ name: z.string().trim().min(1).max(60).optional(), sortOrder: z.number().int().min(0).optional() })
      .refine((value) => Object.keys(value).length > 0)
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid zone update." });
    const result = db
      .prepare(
        "UPDATE encounter_zones SET name = COALESCE(?, name), sort_order = COALESCE(?, sort_order) WHERE id = ? AND encounter_id = ?"
      )
      .run(parsed.data.name ?? null, parsed.data.sortOrder ?? null, Number(req.params.zoneId), existing.encounter.id);
    if (!result.changes) return res.status(404).json({ error: "Zone not found." });
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
  }
);

encounterRouter.delete(
  "/rooms/:roomId/encounters/:encounterId/zones/:zoneId",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
    if (!existing) return res.status(404).json({ error: "Encounter not found." });
    // Whoever stood there is not removed from the fight, only from the board.
    const result = db
      .prepare("DELETE FROM encounter_zones WHERE id = ? AND encounter_id = ?")
      .run(Number(req.params.zoneId), existing.encounter.id);
    if (!result.changes) return res.status(404).json({ error: "Zone not found." });
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
  }
);

encounterRouter.post("/rooms/:roomId/encounters/:encounterId/combatants", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  const parsed = z
    .object({
      kind: z.enum(["character", "hireling", "npc"]),
      characterId: z.number().int().positive().optional(),
      hirelingId: z.number().int().positive().optional(),
      npcId: z.number().int().positive().optional(),
      catalogName: z.string().trim().min(1).max(200).optional(),
      catalogId: z.string().trim().min(1).max(240).optional(),
      newNpc: z
        .object({
          name: z.string().trim().min(1).max(100),
          notes: z.string().max(10000).default(""),
          statblock: z.record(z.union([z.string(), z.number()])).default({})
        })
        .optional(),
      name: z.string().trim().min(1).max(120).optional(),
      side: z.string().min(1).max(40).optional(),
      sortOrder: z.number().int().default(0)
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid combatant." });
  const sides = sidesFor(existing.context.system);
  const partySide = sides.find((side) => side.id === "party") ?? sides[0];
  const npcSide = sides.find((side) => side.id === "enemies") ?? sides.find((side) => side !== partySide) ?? partySide;
  const side = parsed.data.side ?? (parsed.data.kind === "npc" ? npcSide : partySide)?.id;
  if (!side || !validSide(existing.context.system, side))
    return res.status(400).json({ error: "Unknown encounter side." });
  const body = { ...parsed.data, side };
  if (body.kind === "character" && body.characterId === undefined)
    return res.status(400).json({ error: "Choose a character." });
  if (body.kind === "hireling" && body.hirelingId === undefined)
    return res.status(400).json({ error: "Choose a hireling." });
  const npcSources = [
    body.npcId !== undefined,
    body.catalogId !== undefined || body.catalogName !== undefined,
    body.newNpc !== undefined
  ].filter(Boolean).length;
  if ((body.kind === "npc" && npcSources !== 1) || (body.kind !== "npc" && npcSources))
    return res.status(400).json({ error: "Choose one NPC source." });
  if (body.newNpc) {
    const error = validateStatblock(existing.context.system, body.newNpc.statblock);
    if (error) return res.status(400).json({ error });
  }

  let sourceName = body.name ?? "Combatant";
  let characterId: number | null = null;
  let hirelingId: number | null = null;
  let npcId: number | null = null;
  let snapshot: Record<string, unknown> = {};
  let catalogSpawn: { key: string; notes: string } | undefined;
  if (body.kind === "character") {
    const visible = findVisibleCharacter(req.account!.id, roomId, body.characterId!);
    if (!visible) return res.status(404).json({ error: "Character not found." });
    characterId = body.characterId!;
    sourceName = body.name ?? visible.row.name;
    if (body.side === "enemies") return res.status(400).json({ error: "Characters must be on the party side." });
  } else if (body.kind === "hireling") {
    const hireling = groupRow<SheetRow>("group_hirelings", roomId, body.hirelingId!);
    if (!hireling) return res.status(404).json({ error: "Hireling not found." });
    hirelingId = hireling.id;
    sourceName = body.name ?? hireling.name ?? "Hireling";
    if (body.side === "enemies") return res.status(400).json({ error: "Hirelings must be on the party side." });
  } else {
    if (body.newNpc) {
      sourceName = body.newNpc.name;
      snapshot = body.newNpc.statblock;
    } else if (body.catalogId !== undefined || body.catalogName !== undefined) {
      const entry = roomCatalogNpc(existing.context.system, roomId, { id: body.catalogId, name: body.catalogName });
      if (!entry) return res.status(404).json({ error: "Built-in bestiary entry not found." });
      catalogSpawn = { key: entry.catalogKey, notes: entry.markdown };
      sourceName = body.name ?? entry.name;
      snapshot = entry.statblock ?? parseNpcStatblock(existing.context.system, entry.markdown).fields;
    } else {
      const npc = one<{ id: number; name: string; notes: string; statblock_json: string; catalog_key: string | null }>(
        "SELECT id, name, notes, statblock_json, catalog_key FROM custom_npcs WHERE id = ? AND room_id = ?",
        body.npcId!,
        roomId
      );
      if (!npc) return res.status(404).json({ error: "Custom NPC not found." });
      if (npc.catalog_key) {
        if (!roomNpcCatalog(existing.context.system, roomId).some((entry) => catalogKey(entry) === npc.catalog_key))
          return res.status(404).json({ error: "NPC template is unavailable in this room." });
        catalogSpawn = { key: npc.catalog_key, notes: npc.notes };
      } else npcId = npc.id;
      sourceName = body.name ?? npc.name;
      snapshot = statblock(npc.statblock_json);
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    if (body.newNpc) {
      const created = db
        .prepare("INSERT INTO custom_npcs (room_id, created_by, name, notes, statblock_json) VALUES (?, ?, ?, ?, ?)")
        .run(roomId, req.account!.id, body.newNpc.name, body.newNpc.notes, JSON.stringify(snapshot));
      npcId = Number(created.lastInsertRowid);
    }
    if (catalogSpawn) {
      npcId = spawnedNpcId(
        roomId,
        req.account!.id,
        sourceName,
        catalogSpawn.notes,
        JSON.stringify(snapshot),
        catalogSpawn.key
      );
    }
    const hpKey = systemOrThrow(existing.context.system).npcStatblock.hitPointsKey;
    const hp = body.kind === "npc" && typeof snapshot[hpKey] === "number" ? Number(snapshot[hpKey]) : null;
    const result = db
      .prepare(
        `INSERT INTO encounter_combatants (encounter_id, kind, character_id, npc_id, hireling_id, name, side, sort_order, hp_current, hp_max, statblock_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        existing.encounter.id,
        body.kind,
        characterId,
        npcId,
        hirelingId,
        sourceName,
        body.side,
        body.sortOrder,
        hp,
        hp,
        JSON.stringify(snapshot)
      );
    const combatantId = Number(result.lastInsertRowid);
    db.exec("COMMIT");
    if (body.newNpc) broadcastRoom(roomId, { type: "npcs-updated" });
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.status(201).json({ combatantId, encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
  } catch (error) {
    db.exec("ROLLBACK");
    if (error instanceof Error && /UNIQUE constraint failed/.test(error.message))
      return res.status(409).json({ error: "That character or hireling is already in this encounter." });
    throw error;
  }
});

encounterRouter.patch(
  "/rooms/:roomId/encounters/:encounterId/combatants/:combatantId",
  requireAuth,
  (req: AuthedRequest, res) => {
    // The one route on this router a player may reach, and only to spend or heal
    // their own character's hit points from the tracker. Everything else about a
    // combatant belongs to the GM.
    const roomId = Number(req.params.roomId);
    const context = Number.isInteger(roomId) ? roomSystem(req.account!.id, roomId) : undefined;
    if (!context) return res.status(404).json({ error: "Room not found." });
    const encounter = one<EncounterRow>(
      "SELECT * FROM encounters WHERE id = ? AND room_id = ?",
      Number(req.params.encounterId),
      roomId
    );
    if (!encounter || (context.role === "player" && !encounter.active))
      return res.status(404).json({ error: "Encounter not found." });
    const existing = { context, encounter };
    const row = one<CombatantRow>(
      "SELECT * FROM encounter_combatants WHERE id = ? AND encounter_id = ?",
      Number(req.params.combatantId),
      existing.encounter.id
    );
    if (!row) return res.status(404).json({ error: "Combatant not found." });
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        side: z.string().min(1).max(40).optional(),
        initiative: z.number().int().nullable().optional(),
        actsFirstTurn: z.boolean().nullable().optional(),
        sortOrder: z.number().int().optional(),
        included: z.boolean().optional(),
        conditions: z.string().max(2000).optional(),
        npcEdit: z
          .object({
            name: z.string().trim().min(1).max(120),
            current: z.number().int().min(0).nullable(),
            originalCurrent: z.number().nullable(),
            originalName: z.string(),
            originalFields: z.record(z.union([z.number(), z.string()])),
            fields: z.record(z.union([z.number(), z.string()]))
          })
          .optional(),
        statblockText: z
          .object({ key: z.string(), value: z.string().max(10000) })
          .strict()
          .optional(),
        hpCurrent: z.number().int().optional(),
        /** Manual values for meters explicitly offered by this Hero's sheet. */
        resourceValues: z
          .record(z.string(), z.number().finite())
          .refine((value) => Object.keys(value).length > 0)
          .optional(),
        /** Scores spent past 0 HP, keyed by the system's attribute ids. */
        attributes: z.record(z.string(), z.number().int().min(0)).optional(),
        /** Which zone they are standing in, or null for none. */
        zoneId: z.number().int().positive().nullable().optional(),
        /** Normalized coordinates on the encounter map, or null to return to its roster. */
        mapPosition: z
          .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
          .nullable()
          .optional(),
        /** Monolith's mark for failing the save that follows a spent attribute. */
        criticalDamage: z.boolean().optional()
      })
      .strict()
      .refine((value) => Object.keys(value).length > 0)
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid combatant update." });
    // Whose character it is decides the rest, and `updateCharacter` below settles
    // that with the same rule the sheet itself uses.
    // A player says three things: what their own character has spent, and where
    // their own character or one of the party's hirelings is standing. Ownership
    // is settled here for placement, since nothing further down would check it.
    if (context.role === "player") {
      const keys = Object.keys(parsed.data);
      const ownScores = keys.every(
        (key) =>
          key === "hpCurrent" ||
          key === "resourceValues" ||
          key === "attributes" ||
          key === "zoneId" ||
          key === "mapPosition" ||
          key === "criticalDamage"
      );
      const placementOnly = keys.length === 1 && (keys[0] === "zoneId" || keys[0] === "mapPosition");
      if (!ownScores || row.kind === "npc" || (row.kind === "hireling" && !placementOnly))
        return res.status(403).json({ error: "Only the room GM can manage encounters." });
      // Someone else's character is not theirs to touch, and is answered the way
      // the sheet answers it: as one they cannot see.
      if (row.kind === "character" && !findAccessibleCharacter(req.account!.id, roomId, row.character_id!))
        return res.status(404).json({ error: "Character not found." });
    }
    if (parsed.data.npcEdit) {
      if (row.kind !== "npc" || context.system !== "outgunned" || Object.keys(parsed.data).length !== 1)
        return res.status(400).json({ error: "Choose an Outgunned NPC to edit." });
      const edit = parsed.data.npcEdit;
      const error = validateStatblock(context.system, edit.fields);
      if (error) return res.status(400).json({ error });
      const maximum = edit.fields.grit ?? null;
      if (
        (maximum === null) !== (edit.current === null) ||
        (maximum !== null &&
          (typeof maximum !== "number" || !Number.isSafeInteger(maximum) || maximum < 0 || edit.current! > maximum))
      )
        return res.status(400).json({ error: "Current Grit must be between zero and total Grit." });
      if (
        row.name !== edit.originalName ||
        row.hp_current !== edit.originalCurrent ||
        JSON.stringify(statblock(row.statblock_json)) !== JSON.stringify(edit.originalFields)
      )
        return res.status(409).json({ error: "This NPC changed. Reopen its sheet to edit the latest values." });
      db.prepare(
        "UPDATE encounter_combatants SET name=?, hp_current=?, hp_max=?, statblock_json=?, updated_at=CURRENT_TIMESTAMP WHERE id=?"
      ).run(edit.name, edit.current, maximum, JSON.stringify(edit.fields), row.id);
      broadcastRoom(roomId, { type: "encounters-updated" });
      return res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
    }
    if (parsed.data.statblockText) {
      const { key, value } = parsed.data.statblockText;
      if (
        row.kind !== "npc" ||
        Object.keys(parsed.data).length !== 1 ||
        !editableEncounterNpcTextFields(systemOrThrow(context.system).npcStatblock).includes(key)
      )
        return res.status(400).json({ error: "This NPC field cannot be edited here." });
      const fields = { ...statblock(row.statblock_json), [key]: value };
      db.prepare("UPDATE encounter_combatants SET statblock_json = ? WHERE id = ?").run(JSON.stringify(fields), row.id);
      broadcastRoom(roomId, { type: "encounters-updated" });
      return res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
    }
    if (parsed.data.resourceValues) {
      // Resource-only requests use the sheet's atomic writer. Combining encounter
      // metadata here would allow one half to commit before the other failed.
      if (Object.keys(parsed.data).length !== 1 || row.kind !== "character")
        return res.status(400).json({ error: "Update character resources separately from encounter details." });
      const accessible = findAccessibleCharacter(req.account!.id, roomId, row.character_id!);
      if (!accessible) return res.status(404).json({ error: "Character not found." });
      const character = publicCharacter(accessible.row as CharacterRow, roomId);
      const definition = character.sheetDefinition ?? systemOrThrow(context.system).characterSheet;
      const allowed = new Set(encounterResources(definition, character.sheet).map((resource) => resource.field.key));
      if (Object.keys(parsed.data.resourceValues).some((key) => !allowed.has(key)))
        return res.status(400).json({ error: "This Hero does not offer that encounter resource." });
      const result = updateCharacter(req.account!.id, roomId, row.character_id!, {
        sheetPatch: parsed.data.resourceValues
      });
      if ("error" in result) return res.status(result.status).json({ error: result.error });
      broadcastRoom(roomId, { type: "encounters-updated" });
      return res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
    }
    if (parsed.data.side !== undefined && !validSide(existing.context.system, parsed.data.side))
      return res.status(400).json({ error: "Unknown encounter side." });
    if (parsed.data.zoneId != null) {
      const zone = one<{ id: number }>(
        "SELECT id FROM encounter_zones WHERE id = ? AND encounter_id = ?",
        parsed.data.zoneId,
        existing.encounter.id
      );
      if (!zone) return res.status(404).json({ error: "Zone not found." });
    }

    // Hit points and attributes travel to the same place, so they are gathered
    // into one patch and written once.
    // Scores are numbers; the one mark a system may carry is a state beside them.
    let scores: Record<string, number | boolean> = {};
    if (parsed.data.attributes) {
      const mapped = attributePatch(existing.context.system, row.kind, parsed.data.attributes);
      if ("error" in mapped) return res.status(400).json({ error: mapped.error });
      scores = mapped.patch;
    }
    if (parsed.data.criticalDamage !== undefined) {
      const mark = systemOrThrow(existing.context.system).attributeDamage?.criticalDamage;
      if (!mark) return res.status(400).json({ error: "This system does not track critical damage." });
      scores[mark.key] = parsed.data.criticalDamage;
    }
    if (parsed.data.hpCurrent !== undefined && row.kind !== "npc") {
      const accessible =
        row.kind === "character" ? findAccessibleCharacter(req.account!.id, roomId, row.character_id!) : undefined;
      if (row.kind === "character" && !accessible) return res.status(404).json({ error: "Character not found." });
      const keys = hpKeys(
        existing.context.system,
        row.kind === "hireling",
        accessible ? publicCharacter(accessible.row as CharacterRow, roomId).sheetDefinition : undefined
      );
      if (!keys.current) return res.status(400).json({ error: `This system has no ${row.kind} HP field.` });
      scores[keys.current] = parsed.data.hpCurrent;
    }
    if (Object.keys(scores).length) {
      if (row.kind === "character") {
        const result = updateCharacter(req.account!.id, roomId, row.character_id!, { sheetPatch: scores });
        if ("error" in result) return res.status(result.status).json({ error: result.error });
      } else if (row.kind === "hireling") {
        // Straight onto the hireling's own row, but read and written inside one
        // transaction: two hits landing together would otherwise each merge into
        // the sheet they read before the other wrote, and the first would be
        // lost. Damage is applied rather than proposed, so this serialises the
        // two rather than refusing the second.
        let missing = false;
        db.exec("BEGIN IMMEDIATE");
        try {
          const hireling = groupRow<SheetRow>("group_hirelings", roomId, row.hireling_id!);
          if (!hireling) {
            missing = true;
          } else {
            const sheet = { ...publicHireling(hireling).sheet, ...scores };
            db.prepare(
              "UPDATE group_hirelings SET sheet_json = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
            ).run(JSON.stringify(sheet), hireling.id);
          }
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        if (missing) return res.status(404).json({ error: "Hireling not found." });
        broadcastRoom(roomId, { type: "group-updated" });
      } else {
        // A statblock states one number per score. The first time one is spent,
        // what it was is recorded beside it, so the dialog can show how much of
        // the creature is left rather than only what remains.
        const fields = statblock(row.statblock_json);
        const maxima = Object.fromEntries(
          Object.keys(scores)
            .filter((key) => fields[`${key}Max`] === undefined && typeof fields[key] === "number")
            .map((key) => [`${key}Max`, fields[key]])
        );
        db.prepare("UPDATE encounter_combatants SET statblock_json = ? WHERE id = ?").run(
          JSON.stringify({ ...fields, ...maxima, ...scores }),
          row.id
        );
      }
    }
    const values = parsed.data;
    db.prepare(
      `UPDATE encounter_combatants SET name = COALESCE(?, name), side = COALESCE(?, side), initiative = CASE WHEN ? THEN ? ELSE initiative END,
       acts_first_turn = CASE WHEN ? THEN ? ELSE acts_first_turn END, sort_order = COALESCE(?, sort_order), included = COALESCE(?, included),
       conditions = COALESCE(?, conditions), hp_current = CASE WHEN kind = 'npc' AND ? THEN ? ELSE hp_current END,
       zone_id = CASE WHEN ? THEN ? ELSE zone_id END,
       map_x = CASE WHEN ? THEN ? ELSE map_x END, map_y = CASE WHEN ? THEN ? ELSE map_y END,
       updated_at = CURRENT_TIMESTAMP WHERE id = ? AND encounter_id = ?`
    ).run(
      values.name ?? null,
      values.side ?? null,
      values.initiative !== undefined ? 1 : 0,
      values.initiative ?? null,
      values.actsFirstTurn !== undefined ? 1 : 0,
      values.actsFirstTurn === null ? null : values.actsFirstTurn ? 1 : 0,
      values.sortOrder ?? null,
      values.included === undefined ? null : values.included ? 1 : 0,
      values.conditions ?? null,
      row.kind === "npc" && values.hpCurrent !== undefined ? 1 : 0,
      values.hpCurrent ?? null,
      values.zoneId !== undefined ? 1 : 0,
      values.zoneId ?? null,
      values.mapPosition !== undefined ? 1 : 0,
      values.mapPosition?.x ?? null,
      values.mapPosition !== undefined ? 1 : 0,
      values.mapPosition?.y ?? null,
      row.id,
      existing.encounter.id
    );
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
  }
);

encounterRouter.delete(
  "/rooms/:roomId/encounters/:encounterId/combatants/:combatantId",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const result = db
      .prepare(
        "DELETE FROM encounter_combatants WHERE id = ? AND encounter_id IN (SELECT id FROM encounters WHERE id = ? AND room_id = ?)"
      )
      .run(Number(req.params.combatantId), Number(req.params.encounterId), roomId);
    if (!result.changes) return res.status(404).json({ error: "Combatant not found." });
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.status(204).end();
  }
);

/**
 * Rolls individual initiative or each side's initiative with the die the system declares. The party's
 * modifier is its best DEX modifier, as CWN 2.4.2 asks for; NPCs add nothing.
 */
encounterRouter.post(
  "/rooms/:roomId/encounters/:encounterId/roll-initiative",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
    if (!existing) return res.status(404).json({ error: "Encounter not found." });
    const rules = systemOrThrow(existing.context.system).initiative;
    if (rules.sideOrder !== "roll" || !rules.roll)
      return res.status(400).json({ error: "This system does not roll for initiative." });

    if (rules.model === "individual" || existing.encounter.individual_initiative) {
      const account = req.account!.id;
      const encounterId = existing.encounter.id;
      const roll = rules.roll;
      const roster = () => {
        const current = visibleEncounter(account, roomId, encounterId);
        if (!current || !(current.initiative.model === "individual" || current.individualInitiative)) return;
        const advancement = systemOrThrow(existing.context.system).dccAdvancement;
        const stock = advancement?.inventory ? characterItemsFor(existing.context.system, roomId).equipment : undefined;
        return current.combatants
          .filter((actor) => actor.included)
          .map((actor) => {
            const sheet: Record<string, unknown> = actor.character?.sheet ?? actor.hireling ?? actor.statblock ?? {};
            const check =
              advancement &&
              actor.character &&
              prepareDccCheck(
                sheet,
                advancement.modifiers,
                { key: "initiative", twoHanded: onlyTwoHandedWeapons(sheet, advancement, stock) },
                advancement.creation.thiefChecks,
                checkProfile(advancement, sheet)
              );
            const modifier = dccInteger(roll.modifierFrom ? sheet.dexModifier : sheet.initiative) ?? 0;
            const formula =
              check?.formula ?? roll.dice + (modifier > 0 ? "+" + modifier : modifier ? String(modifier) : "");
            return { id: actor.id, name: actor.name, previous: actor.initiative, formula };
          });
      };
      const actors = roster();
      if (!actors) return res.status(409).json({ error: "Encounter changed. Roll again." });
      const results = await withRoomDice(roomId, account, () => actors.map((actor) => rollDice(actor.formula)));
      if (maintenanceBlocked(req, res)) return;
      if (!encounterForGm(account, roomId, encounterId) || JSON.stringify(actors) !== JSON.stringify(roster()))
        return res.status(409).json({ error: "Initiative changed while the dice were rolling. Roll again." });
      // Apply every roll in one statement so a partial round cannot be observed.
      db.prepare(
        `UPDATE encounter_combatants SET initiative = rolls.value, updated_at = CURRENT_TIMESTAMP
        FROM json_each(?) AS rolls WHERE encounter_id = ? AND included = 1 AND encounter_combatants.id = CAST(rolls.key AS INTEGER)`
      ).run(JSON.stringify(Object.fromEntries(actors.map((actor, i) => [actor.id, results[i].total]))), encounterId);
      const diceAnimations = results.flatMap((result, i) =>
        presentDice(roomId, account, result, "roller-and-gms", actors[i].name + " initiative")
      );
      broadcastRoom(roomId, { type: "encounters-updated" });
      return res.json({ encounter: visibleEncounter(account, roomId, encounterId), diceAnimations });
    }

    const partyModifier = () => {
      if (rules.roll?.modifierFrom !== "best-dex") return 0;
      const combatants = all<CombatantRow>(
        "SELECT * FROM encounter_combatants WHERE encounter_id = ? AND included = 1",
        existing.encounter.id
      );
      return combatants.reduce((best, row) => {
        if (row.kind !== "character" || row.character_id === null) return best;
        const visible = findVisibleCharacter(req.account!.id, roomId, row.character_id);
        if (!visible) return best;
        const modifier = Number(publicCharacter(visible.row, roomId).sheet.dexModifier);
        return Number.isFinite(modifier) && modifier > best ? modifier : best;
      }, 0);
    };
    // Physical dice replay the same expression while their faces are prepared.
    let rolledModifier: number | undefined;
    const rolledSides = await withRoomDice(roomId, req.account!.id, () => {
      const bestPartyDex = (rolledModifier ??= partyModifier());
      return sidesFor(existing.context.system).map((side) => {
        const modifier = side.id === "party" ? bestPartyDex : 0;
        const expression = `${rules.roll!.dice}${modifier ? (modifier > 0 ? `+${modifier}` : String(modifier)) : ""}`;
        return { side, rolled: rollDice(expression) };
      });
    });
    if (maintenanceBlocked(req, res)) return;
    if (partyModifier() !== rolledModifier)
      return res.status(409).json({ error: "Party initiative changed while the dice were rolling. Roll again." });
    const update = db.prepare("UPDATE encounter_sides SET initiative = ? WHERE encounter_id = ? AND side = ?");
    const diceAnimations = [];
    for (const { side, rolled } of rolledSides) {
      update.run(rolled.total, existing.encounter.id, side.id);
      // Initiative includes unrevealed enemy sides, so effects are GM-only.
      diceAnimations.push(...presentDice(roomId, req.account!.id, rolled, "roller-and-gms", `${side.id} initiative`));
    }
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id), diceAnimations });
  }
);

encounterRouter.post("/rooms/:roomId/encounters/:encounterId/opening-saves", requireAuth, (req: AuthedRequest, res) => {
  const roomId = gmRoom(req, res);
  if (!roomId) return;
  const existing = encounterForGm(req.account!.id, roomId, Number(req.params.encounterId));
  if (!existing) return res.status(404).json({ error: "Encounter not found." });
  if (!systemOrThrow(existing.context.system).initiative.entrySave)
    return res.status(400).json({ error: "This system has no opening saves." });
  const parsed = z
    .object({
      results: z.array(z.object({ combatantId: z.number().int().positive(), actsFirstTurn: z.boolean() })).max(200)
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid opening save results." });
  db.prepare("UPDATE encounter_combatants SET acts_first_turn = NULL WHERE encounter_id = ?").run(
    existing.encounter.id
  );
  const update = db.prepare(
    "UPDATE encounter_combatants SET acts_first_turn = ? WHERE id = ? AND encounter_id = ? AND kind IN ('character','hireling')"
  );
  for (const result of parsed.data.results)
    update.run(result.actsFirstTurn ? 1 : 0, result.combatantId, existing.encounter.id);
  broadcastRoom(roomId, { type: "encounters-updated" });
  res.json({ encounter: visibleEncounter(req.account!.id, roomId, existing.encounter.id) });
});

encounterRouter.delete(
  "/rooms/:roomId/encounters/:encounterId/opening-saves",
  requireAuth,
  (req: AuthedRequest, res) => {
    const roomId = gmRoom(req, res);
    if (!roomId) return;
    const encounter = one<{ id: number }>(
      "SELECT id FROM encounters WHERE id = ? AND room_id = ?",
      Number(req.params.encounterId),
      roomId
    );
    if (!encounter) return res.status(404).json({ error: "Encounter not found." });
    db.prepare("UPDATE encounter_combatants SET acts_first_turn = NULL WHERE encounter_id = ?").run(encounter.id);
    broadcastRoom(roomId, { type: "encounters-updated" });
    res.status(204).end();
  }
);
