import { Router } from "express";
import { z } from "zod";
import {
  attackDice,
  attackOutcome,
  combatTableEntry,
  closeRangeStrength,
  combatAugur,
  dccSheetModifier,
  weaponType,
  type DccAttackRecord
} from "@devils-toys/shared";
import { requireAuth, roomRole, type AuthedRequest } from "./auth.js";
import { characterSheet } from "./character-links.js";
import { findAccessibleCharacter } from "./characters.js";
import { publicMessage } from "./chat-messages.js";
import { db, one } from "./db.js";
import { withRoomDice, presentDice } from "./dice-3d.js";
import { rollDccAttackDice } from "./dcc-attack-dice.js";
import { rollDice } from "./dice.js";
import { broadcastRoom } from "./realtime.js";
import { rulesMarkdown, systemOrThrow } from "./systems.js";

export const dccAttackRouter = Router();
const die = z.string().regex(/^(?:[1-9]|1[0-9]|20)?d(?:3|4|5|6|7|8|10|12|14|16|20|24|30)(?:[+-]\d{1,2})?$/i);
const damageValue = z.union([die, z.string().regex(/^\d{1,3}$/)]);
const request = z.object({
  weapon: z.string().trim().min(1).max(500),
  sides: z
    .number()
    .int()
    .refine((n) => attackDice.includes(n)),
  mode: z.enum(["melee", "missile"]),
  adjustment: z.number().int().min(-100).max(100),
  damage: damageValue,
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
function activeRound(room: number, character: number) {
  return one<{ id: number; round: number; result: number | null }>(
    "SELECT e.id, e.dcc_round AS round, d.result FROM encounters e " +
      "JOIN encounter_combatants c ON c.encounter_id=e.id AND c.included=1 " +
      "LEFT JOIN dcc_round_deeds d ON d.encounter_id=e.id AND d.round=e.dcc_round AND d.character_id=c.character_id " +
      "WHERE e.room_id=? AND e.active=1 AND c.character_id=?",
    room,
    character
  );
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
    if (!rules || !input.success)
      return res.status(400).json({ error: "Check the attack die, damage dice and modifiers." });
    const { weapon, sides, mode, adjustment, damage, ac } = input.data;
    if (
      !String(sheet.weapons ?? "")
        .split(/\r?\n/)
        .some((line) => line.trim() === weapon)
    )
      return res.status(409).json({ error: "Save this weapon on the character sheet before attacking." });
    const stat = (key: string) => Number.parseInt(String(sheet[key]), 10) || 0;
    const deed = String(sheet.deedDie || "").replace(/^\+/, "");
    if (deed && !die.safeParse(deed).success)
      return res.status(400).json({ error: "Check the deed die on the sheet." });
    const luck = dccSheetModifier(sheet, "luck", rules.modifiers) ?? 0;
    const lucky = weaponType(weapon) === weaponType(String(sheet.luckyWeapon || "")) ? stat("fixedLuck") : 0;
    const character = access.row.id;
    const round = deed ? activeRound(room, character) : undefined;
    let reused = round?.result != null;
    const rollAttack = (includeDeed: boolean) =>
      withRoomDice(room, account, () => rollDccAttackDice(sides, includeDeed ? deed : ""));
    let attack = await rollAttack(!reused);
    let current = deed ? activeRound(room, character) : undefined;
    if (!reused && current?.result != null && current.id === round?.id && current.round === round.round) {
      // A concurrent attack established the deed while the dice were rolling.
      reused = true;
      attack = await rollAttack(false);
      current = activeRound(room, character);
    }
    if (current?.id !== round?.id || current?.round !== round?.round)
      return res.status(409).json({ error: "The combat round changed. Roll the attack again." });
    const natural = attack.rolls[0];
    const deedTotal = current?.result ?? attack.total - natural;
    if (round && !reused)
      db.prepare("INSERT INTO dcc_round_deeds(encounter_id,character_id,round,result) VALUES (?,?,?,?)").run(
        round.id,
        character,
        round.round,
        deedTotal
      );
    const augur = combatAugur(sheet, weapon, rules.modifiers);
    const bonus = stat(mode + "Attack") + lucky + augur.weapon;
    const total = natural + deedTotal + bonus + adjustment;
    const outcome = attackOutcome(natural, sides, total, ac, sheet.criticalThreatRange);
    const label = access.row.name + " · " + weapon;
    const strengthDamage =
      mode === "missile" && input.data.closeRange && closeRangeStrength(weapon)
        ? (dccSheetModifier(sheet, "strength", rules.modifiers) ?? 0)
        : 0;
    const actions: DccAttackRecord["actions"] = {};
    if (outcome !== "Fumble" && outcome !== "Miss")
      actions.damage = {
        expression: damage,
        modifier: stat(mode + "Damage") + strengthDamage + deedTotal + augur.weapon
      };
    if (outcome.startsWith("Critical"))
      actions.critical = {
        expression: String(sheet.criticalDie || "1d4"),
        modifier: luck + augur.critical,
        table: String(sheet.criticalTable || "I")
      };
    if (outcome === "Fumble")
      actions.fumble = {
        expression: String(sheet.fumbleDie || "1d4"),
        modifier: -luck + augur.fumble,
        table: "Fumbles"
      };
    const detail = [
      "1d" + sides + " [" + natural + "]",
      mode + " " + signed(bonus),
      deed &&
        "deed " + deed + " → " + deedTotal + (round ? " (round " + round.round + (reused ? ", reused)" : ")") : ""),
      adjustment && "modifier " + signed(adjustment),
      ac !== undefined && "AC " + ac
    ]
      .filter(Boolean)
      .join(" · ");
    const message = saveMessage(
      room,
      account,
      label + " attack → " + total + (outcome ? " · " + outcome : ""),
      detail,
      {
        label,
        actions
      }
    );
    broadcastRoom(room, { type: "message", message });
    res.json({
      message,
      diceAnimations: presentDice(room, account, attack, "room")
    });
  }
);
dccAttackRouter.post("/rooms/:roomId/dcc-attacks/:messageId/:action", requireAuth, async (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId),
    account = req.account!.id;
  const row = one<{ dcc_attack_json: string; system: string }>(
    "SELECT m.dcc_attack_json,r.system FROM messages m JOIN rooms r ON r.id=m.room_id WHERE m.id=? AND m.room_id=? AND m.account_id=?",
    Number(req.params.messageId),
    room,
    account
  );
  if (!roomRole(account, room) || !row?.dcc_attack_json) return res.status(404).json({ error: "Attack unavailable." });
  const attack: DccAttackRecord = JSON.parse(row.dcc_attack_json);
  const action = z.enum(["damage", "critical", "fumble"]).safeParse(req.params.action);
  const choice = action.success && attack.actions[action.data];
  if (
    !choice ||
    !action.success ||
    !(action.data === "damage" ? damageValue : die).safeParse(choice.expression).success
  )
    return res.status(400).json({ error: "This roll is unavailable. Check the dice on the character sheet." });
  const roll = /^\d+$/.test(choice.expression)
    ? undefined
    : await withRoomDice(room, account, () => rollDice(choice.expression));
  const subtotal = (roll?.total ?? Number(choice.expression)) + choice.modifier;
  const total = action.data === "damage" ? Math.max(1, subtotal) : subtotal;
  const table = choice.table;
  const entry = table && combatTableEntry(rulesMarkdown(row.system, "player"), table, total);
  const detail = [
    roll?.detail ?? choice.expression + " fixed damage",
    "modifier " + signed(choice.modifier),
    table && (table === "Fumbles" ? table : "Crit Table " + table),
    table && (entry || "Table entry unavailable.")
  ]
    .filter(Boolean)
    .join(" · ");
  const sourceId = Number(req.params.messageId);
  const actionPath = "$.actions." + action.data;
  let message;
  db.exec("BEGIN IMMEDIATE");
  try {
    const claimed = db
      .prepare(
        `UPDATE messages SET dcc_attack_json=json_remove(dcc_attack_json, ?)
      WHERE id=? AND room_id=? AND account_id=? AND json_type(dcc_attack_json, ?)='object'`
      )
      .run(actionPath, sourceId, room, account, actionPath);
    if (!claimed.changes) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "This result has already been rolled." });
    }
    message = saveMessage(room, account, attack.label + " \u00b7 " + action.data + " \u2192 " + total, detail, {
      label: attack.label,
      actions: {},
      followUp: { attackId: sourceId, action: action.data },
      ...(action.data === "damage" && { damageFor: sourceId })
    });
    db.exec("COMMIT");
  } catch (cause) {
    db.exec("ROLLBACK");
    throw cause;
  }
  broadcastRoom(room, { type: "message", message });
  res.json({ message, diceAnimations: roll ? presentDice(room, account, roll, "room") : [] });
});
