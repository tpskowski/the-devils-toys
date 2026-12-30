import { characterRoomLinks } from "./character-room-scope.js";
import { characterLink, characterSheet } from "./character-links.js";
import { characterAdmission } from "./character-context.js";
import { all } from "./db.js";
import { systemOrThrow } from "./systems.js";
import { readCreationDraft, resolveCreationDefinition } from "./character-creation.js";
import type { CharacterRow } from "./characters.js";

export function packetSettings(system: string) {
  const creation = systemOrThrow(system).characterCreation;
  const guide = creation?.packetGuide;
  if (!creation || !guide) return;
  const packet = creation.steps.find((step) => step.id === guide.packetStep);
  if (packet?.kind !== "packet" || !packet.into?.field) return;
  return { ...guide, field: packet.into.field, steps: creation.steps };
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

function reservationOwners(self: number, field: string) {
  const link = self && characterLink(self);
  return link && (JSON.parse(link.shared_fields_json) as string[]).includes(field)
    ? [link.real_character_id, link.avatar_character_id]
    : [self];
}

// Only expose declared public options, even for sheets the player cannot open.
function allowedChoices(system: string, roomId: number, guide: NonNullable<ReturnType<typeof reservation>>) {
  return new Set(
    guide.values ??
      resolveCreationDefinition(system, roomId)
        ?.steps.find(({ step }) => step.id === guide.packetStep)
        ?.options?.map((o) => o.name)
  );
}
function* claims(roomId: number, self: number, system: string, guide: NonNullable<ReturnType<typeof reservation>>) {
  const allowed = allowedChoices(system, roomId, guide);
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
  const owners = reservationOwners(self, guide.field);
  for (const row of rows) {
    if (owners.includes(row.id)) continue;
    const name = characterSheet(row)[guide.field];
    if (typeof name !== "string" || !allowed.has(name) || !characterAdmission(row, roomId).allowed) continue;
    yield { row, name };
  }
}

// Called inside the install transaction, after loading the incoming books and room rules.
export function checkReservationUpgrade(system: string) {
  const guide = reservation(system);
  if (!guide) return;
  for (const room of all<{ id: number; name: string }>("SELECT id, name FROM rooms WHERE system = ?", system)) {
    const taken = new Map<string, number>();
    for (const { row, name } of claims(room.id, 0, system, guide)) {
      const owner = reservationOwners(row.id, guide.field)[0];
      if (taken.has(name) && taken.get(name) !== owner)
        throw new Error(
          `Resolve duplicate ${guide.label} "${name}" in room "${room.name}" before installing this update.`
        );
      taken.set(name, owner);
    }
  }
}

export function reservedChoices(roomId: number, self: number, system: string) {
  const guide = reservation(system);
  if (!guide) return new Map<string, string>();
  const occupied = new Map<string, string>();
  for (const { row, name } of claims(roomId, self, system, guide)) {
    const draft = readCreationDraft(row.system, row.creation_json);
    if (!draft || !occupied.has(name)) occupied.set(name, draft ? "In progress" : "Taken");
  }
  return occupied;
}

export function choiceConflict(system: string) {
  const label = reservation(system)?.label ?? "Choice";
  return label + " already taken in this room.";
}

export function choiceTaken(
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
    for (const owner of reservationOwners(self, guide.field))
      for (const link of all<{ room_id: number }>(
        `SELECT room_id FROM (${characterRoomLinks}) WHERE character_id = ?`,
        owner
      ))
        rooms.add(link.room_id);
  }
  return [...rooms].some((id) => reservedChoices(id, self, system).has(name));
}

// A default must never prevent the player from opening a new sheet.
// An explicit selection, including an imported value, must still be checked.
export function initialChoiceConflict(
  system: string,
  roomId: number,
  sheet: Record<string, unknown>,
  provided: Record<string, unknown> = {}
) {
  const rule = reservation(system);
  if (!rule || !choiceTaken(system, roomId, 0, sheet)) return;
  if (Object.hasOwn(provided, rule.field)) return choiceConflict(system);
  sheet[rule.field] = "";
}

export const returningChoiceError = "A returning character's choice is already in the cast.";

export function returningChoiceConflict(roomId: number, accountId: number) {
  const rows = all<CharacterRow>(
    `SELECT c.* FROM characters c JOIN (${characterRoomLinks}) link ON link.character_id=c.id
     JOIN rooms r ON r.id=link.room_id WHERE r.id=? AND c.owner_account_id=? AND r.system=c.system
     AND c.pool_room_id IS NULL AND NOT EXISTS
       (SELECT 1 FROM memberships WHERE room_id=r.id AND account_id=c.owner_account_id)`,
    roomId,
    accountId
  );
  if (!rows.length) return false;
  const system = rows[0].system;
  const rule = reservation(system);
  if (!rule) return false;
  const taken = reservedChoices(roomId, 0, system);
  const allowed = allowedChoices(system, roomId, rule);
  const seen = new Set<number>();
  for (const row of rows) {
    const name = characterSheet(row)[rule.field];
    if (typeof name !== "string" || !allowed.has(name) || !characterAdmission(row, roomId).allowed) continue;
    const owner = reservationOwners(row.id, rule.field)[0];
    if (seen.has(owner)) continue;
    seen.add(owner);
    if (taken.has(name)) return true;
    taken.set(name, "Taken");
  }
  return false;
}
