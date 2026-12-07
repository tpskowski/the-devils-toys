import { Router } from "express";
import { z } from "zod";
import {
  canMarkDccMiss,
  dccWeaponLabel,
  DIE_SIDES_PATTERN,
  attackOutcome,
  combatTableEntry,
  pairedOutcome,
  offhandWeapons,
  combatAugur,
  dccSheetModifier,
  weaponType,
  weaponProfile,
  type DccAttackRecord
} from "@devils-toys/shared";
import { requireAuth, roomRole, type AuthedRequest } from "./auth.js";
import { characterItemsFor } from "./character-items.js";
import { characterSheet } from "./character-links.js";
import { findAccessibleCharacter } from "./characters.js";
import { publicMessage } from "./chat-messages.js";
import { db, one } from "./db.js";
import { withRoomDice, presentDice } from "./dice-3d.js";
import { rollDccAttackDice } from "./dcc-attack-dice.js";
import { rollDice } from "./dice.js";
import { broadcastRoom } from "./realtime.js";
import { systemOrThrow } from "./systems.js";

export const dccAttackRouter = Router();
const die = z.string().regex(new RegExp(`^(?:[1-9]|1[0-9]|20)?d(?:${DIE_SIDES_PATTERN})(?:[+-]\\d{1,2})?$`, "i"));
const damageValue = z.union([die, z.string().regex(/^\d{1,3}$/)]);
const request = z.object({
  weapon: z.string().trim().min(1).max(500),
  sides: z.number().int(),
  mode: z.enum(["melee", "missile"]),
  adjustment: z.number().int().min(-100).max(100),
  damage: damageValue,
  backstab: z.boolean().default(false),
  sameRound: z.boolean().default(false),
  offhand: z
    .object({ weapon: z.string().trim().min(1).max(500), sides: z.number().int(), damage: damageValue })
    .optional(),
  closeRange: z.boolean().default(false),
  ac: z.number().int().min(-100).max(100).optional()
});
function saveMessage(room: number, account: number, body: string, detail: string, attack?: DccAttackRecord) {
  const inserted = db
    .prepare("INSERT INTO messages(room_id,account_id,kind,body,detail,dcc_attack_json) VALUES (?,?,'roll',?,?,?)")
    .run(room, account, body, detail, attack ? JSON.stringify(attack) : null);
  const row = one<Parameters<typeof publicMessage>[0]>(
    "SELECT m.*, a.username FROM messages m JOIN accounts a ON a.id=m.account_id WHERE m.id=?",
    Number(inserted.lastInsertRowid)
  )!;
  return publicMessage(row);
}
const signed = (value: number) => (value >= 0 ? "+" : "") + value;
dccAttackRouter.post(
  "/rooms/:roomId/characters/:characterId/weapon-attack",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const room = Number(req.params.roomId),
      account = req.account!.id;
    const access = findAccessibleCharacter(account, room, Number(req.params.characterId));
    if (!access || access.row.owner_account_id !== account)
      return res.status(404).json({ error: "Character unavailable." });
    const rules = systemOrThrow(access.row.system).dccAdvancement;
    const sheet = characterSheet(access.row);
    const input = request.safeParse(req.body);
    const combat = rules?.combat;
    if (!combat || !rules || !input.success || !combat.dice.includes(input.data.sides))
      return res.status(400).json({ error: "Check the attack die, damage dice and modifiers." });
    const { weapon, sides, mode, adjustment, damage, ac, backstab } = input.data;
    const { offhand, sameRound } = input.data;
    const pairedRule = combat.pairedAttacks?.[String(sheet.class)];
    if (offhand && (!pairedRule || mode !== "melee" || backstab || !combat.dice.includes(offhand.sides)))
      return res.status(400).json({ error: "Choose a valid paired melee attack." });
    const inventory = String(sheet.weapons ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim());
    if (![weapon, ...(offhand ? [offhand.weapon] : [])].every((line) => inventory.includes(line)))
      return res.status(409).json({ error: "Save this weapon on the character sheet before attacking." });
    if (offhand && !offhandWeapons(inventory, weapon, combat).includes(offhand.weapon))
      return res.status(400).json({ error: "Choose two available one-handed weapons." });
    const canBackstab = combat.backstabClasses.includes(String(sheet.class));
    if (backstab && !canBackstab) return res.status(400).json({ error: "This character cannot backstab." });
    const stat = (key: string) => Number.parseInt(String(sheet[key]), 10) || 0;
    const deed = String(sheet.deedDie || "").replace(/^\+/, "");
    if (deed && !die.safeParse(deed).success)
      return res.status(400).json({ error: "Check the deed die on the sheet." });
    const luck = dccSheetModifier(sheet, "luck", rules.modifiers) ?? 0;
    const reuseDeed = !!deed && combat.reuseDeedClasses?.includes(String(sheet.class));
    let previous: { total: number } | undefined;
    if (sameRound) {
      if (!reuseDeed) return res.status(400).json({ error: "This attack has no round deed die." });
      previous = one<{ total: number }>(
        `SELECT json_extract(dcc_attack_json,'$.deed.total') AS total FROM messages
        WHERE room_id=? AND account_id=? AND json_extract(dcc_attack_json,'$.deed.character')=? AND json_extract(dcc_attack_json,'$.deed.reused') IS NOT 1 ORDER BY id DESC LIMIT 1`,
        room,
        account,
        access.row.id
      );
      if (!previous)
        return res.status(409).json({ error: "Roll the first attack of the round before reusing its deed." });
    }
    const hands = [{ weapon, sides, damage }, ...(offhand ? [offhand] : [])];
    const rolls: ReturnType<typeof rollDccAttackDice>[] = [];
    for (const hand of hands)
      rolls.push(await withRoomDice(room, account, () => rollDccAttackDice(hand.sides, previous ? "" : deed)));
    const records = hands.map(({ weapon, sides, damage }, i) => {
      const natural = rolls[i].rolls[0];
      const deedTotal = previous?.total ?? rolls[i].total - natural;
      const lucky = weaponType(weapon) === weaponType(String(sheet.luckyWeapon || "")) ? stat("fixedLuck") : 0;
      const augur = combatAugur(sheet, weapon, rules.modifiers, combat);
      const bonus = stat(mode + "Attack") + lucky + augur.weapon + (backstab ? stat("backstab") : 0);
      const total = natural + deedTotal + bonus + adjustment;
      const outcome =
        offhand && pairedRule
          ? pairedOutcome(
              natural,
              rolls[1 - i].rolls[0],
              i === 0,
              sides,
              total,
              ac,
              stat("agility"),
              pairedRule,
              combat
            )
          : attackOutcome(natural, sides, total, ac, sheet.criticalThreatRange, combat, backstab);
      const label = access.row.name + " · " + dccWeaponLabel(weapon, canBackstab ? combat.backstabWeapons : undefined);
      const strengthDamage =
        mode === "missile" && input.data.closeRange && combat.closeStrengthWeapons.includes(weaponType(weapon))
          ? (dccSheetModifier(sheet, "strength", rules.modifiers) ?? 0)
          : 0;
      const actions: DccAttackRecord["actions"] = {};
      if (outcome !== "Fumble" && outcome !== "Miss") {
        const alternate = backstab
          ? weaponProfile(weapon, sheet, characterItemsFor(access.row.system, room).equipment ?? [], "", combat)
              .backstab
          : undefined;
        actions.damage = {
          expression: alternate ?? damage,
          modifier: stat(mode + "Damage") + strengthDamage + deedTotal + augur.weapon
        };
      }
      if (outcome.startsWith("Critical"))
        actions.critical = {
          expression: String(sheet.criticalDie || rules.creation.baseCombat.criticalDie),
          modifier: luck + augur.critical,
          table: String(sheet.criticalTable || rules.creation.baseCombat.criticalTable)
        };
      if (outcome === "Fumble")
        actions.fumble = {
          expression: String(sheet.fumbleDie || rules.creation.fumbleDice[0]),
          modifier: -luck + augur.fumble,
          table: combat.fumbleTable
        };
      const detail = [
        "1d" + sides + " [" + natural + "]",
        offhand && (i === 0 ? "Primary hand" : "Off hand"),
        mode + " " + signed(bonus),
        deed && (previous ? "same-round deed " : "deed ") + deed + " → " + deedTotal,
        adjustment && "modifier " + signed(adjustment),
        ac !== undefined && "AC " + ac
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        body: label + (backstab ? " backstab → " : " attack → ") + total + (outcome ? " · " + outcome : ""),
        detail,
        record: {
          label,
          targetAc: ac ?? null,
          outcome,
          actions,
          ...(reuseDeed && { deed: { character: access.row.id, total: deedTotal, reused: sameRound } })
        } satisfies DccAttackRecord
      };
    });
    db.exec("BEGIN IMMEDIATE");
    let messages;
    try {
      messages = records.map(({ body, detail, record }) => saveMessage(room, account, body, detail, record));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    for (const message of messages) broadcastRoom(room, { type: "message", message });
    res.json({
      message: messages[0],
      messages,
      diceAnimations: rolls.flatMap((roll) => presentDice(room, account, roll, "room"))
    });
  }
);
dccAttackRouter.post("/rooms/:roomId/dcc-attacks/:messageId/:action", requireAuth, async (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId),
    account = req.account!.id;
  const row = one<{ dcc_attack_json: string; system: string; detail: string | null; body: string }>(
    "SELECT m.dcc_attack_json,m.detail,m.body,r.system FROM messages m JOIN rooms r ON r.id=m.room_id WHERE m.id=? AND m.room_id=? AND m.account_id=?",
    Number(req.params.messageId),
    room,
    account
  );
  if (!roomRole(account, room) || !row?.dcc_attack_json) return res.status(404).json({ error: "Attack unavailable." });
  const attack: DccAttackRecord = JSON.parse(row.dcc_attack_json);
  if (req.params.action === "miss") {
    if (!canMarkDccMiss(attack, row.detail, row.body))
      return res.status(409).json({ error: "This attack cannot be marked as a miss." });
    const sourceId = Number(req.params.messageId);
    db.exec("BEGIN IMMEDIATE");
    let message;
    try {
      const updated = db
        .prepare("UPDATE messages SET dcc_attack_json=? WHERE id=? AND dcc_attack_json=?")
        .run(JSON.stringify({ ...attack, actions: {} }), sourceId, row.dcc_attack_json);
      if (!updated.changes) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "This attack has already been resolved." });
      }
      message = saveMessage(room, account, attack.label + " · Miss", "", {
        label: attack.label,
        actions: {},
        followUp: { attackId: sourceId, action: "miss" }
      });
      db.exec("COMMIT");
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    }
    broadcastRoom(room, { type: "message", message });
    return res.json({ message, diceAnimations: [] });
  }
  const action = z.enum(["damage", "backstab", "critical", "fumble"]).safeParse(req.params.action);
  const isDamage = action.success && (action.data === "damage" || action.data === "backstab");
  const choice = action.success && attack.actions[action.data];
  if (!choice || !action.success || !(isDamage ? damageValue : die).safeParse(choice.expression).success)
    return res.status(400).json({ error: "This roll is unavailable. Check the dice on the character sheet." });
  const roll = /^\d+$/.test(choice.expression)
    ? undefined
    : await withRoomDice(room, account, () => rollDice(choice.expression));
  const subtotal = (roll?.total ?? Number(choice.expression)) + choice.modifier;
  const total = isDamage ? Math.max(1, subtotal) : subtotal;
  const table = choice.table;
  const combat = systemOrThrow(row.system).dccAdvancement?.combat;
  const entry = table && combat ? combatTableEntry(combat, table, total) : undefined;
  if (table && !entry)
    return res
      .status(409)
      .json({ error: "Install a system package with the matching combat result table before resolving this roll." });
  const pendingDamage = action.data === "critical" ? attack.actions.damage : undefined;
  const criticalMiss = entry?.miss === true;
  const damageRoll =
    pendingDamage && !criticalMiss && !/^\d+$/.test(pendingDamage.expression)
      ? await withRoomDice(room, account, () => rollDice(pendingDamage.expression))
      : undefined;
  const detail = [
    roll?.detail ?? choice.expression + " fixed damage",
    "modifier " + signed(choice.modifier),
    table && (action.data === "fumble" ? table : "Crit Table " + table),
    entry?.text
  ]
    .filter(Boolean)
    .join(" · ");
  const sourceId = Number(req.params.messageId);
  let message;
  let includeDamage = false;
  db.exec("BEGIN IMMEDIATE");
  try {
    // A second request may have resolved damage while the physical dice were rolling.
    const current = one<{ dcc_attack_json: string }>(
      "SELECT dcc_attack_json FROM messages WHERE id=? AND room_id=? AND account_id=?",
      sourceId,
      room,
      account
    );
    const remaining: DccAttackRecord | undefined = current && JSON.parse(current.dcc_attack_json);
    if (!remaining?.actions[action.data]) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "This result has already been rolled." });
    }
    includeDamage = Boolean(pendingDamage && remaining.actions.damage);
    delete remaining.actions[action.data];
    if (isDamage || includeDamage) {
      delete remaining.actions.damage;
      delete remaining.actions.backstab;
    }
    db.prepare("UPDATE messages SET dcc_attack_json=? WHERE id=?").run(JSON.stringify(remaining), sourceId);
    let result = (action.data === "backstab" ? "backstab damage" : action.data) + " → " + total;
    let description = detail;
    if (includeDamage && pendingDamage) {
      const damage = criticalMiss
        ? 0
        : Math.max(1, (damageRoll?.total ?? Number(pendingDamage.expression)) + pendingDamage.modifier);
      result += " · weapon damage → " + damage;
      if (!criticalMiss)
        description +=
          "\nWeapon damage: " +
          pendingDamage.expression +
          " " +
          signed(pendingDamage.modifier) +
          (damageRoll ? " " + damageRoll.detail : " fixed damage");
    }
    message = saveMessage(room, account, attack.label + " · " + result, description, {
      label: attack.label,
      actions: {},
      followUp: { attackId: sourceId, action: action.data },
      ...((isDamage || includeDamage) && { damageFor: sourceId })
    });
    db.exec("COMMIT");
  } catch (cause) {
    db.exec("ROLLBACK");
    throw cause;
  }
  broadcastRoom(room, { type: "message", message });
  res.json({
    message,
    diceAnimations: [
      ...(roll ? presentDice(room, account, roll, "room") : []),
      ...(includeDamage && damageRoll ? presentDice(room, account, damageRoll, "room") : [])
    ]
  });
});
