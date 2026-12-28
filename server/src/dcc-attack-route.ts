import { maintenanceBlocked } from "./maintenance.js";
import { Router } from "express";
import { z } from "zod";
import {
  readGear,
  equipmentAttack,
  gearLabel,
  dccDeedDie,
  dccChecks,
  dccInteger,
  dccAbilityModifier,
  thiefSkill,
  thiefResult,
  dccCheckLabel,
  type ThiefRoll,
  trainingOptions,
  checkProfile,
  prepareDccCheck,
  canMarkDccMiss,
  dccWeaponLabel,
  DIE_SIDES_PATTERN,
  attackOutcome,
  attackBonusRules,
  maneuverInput,
  maneuverResult,
  combatTableEntry,
  pairedAttackRule,
  lightweightWeapon,
  hasEquippedShield,
  pairedOutcome,
  offhandWeapons,
  offhandGear,
  shieldConflict,
  type GearWeapon,
  combatAugur,
  dccSheetModifier,
  weaponType,
  weaponProfile,
  type DccAttackRecord
} from "@devils-toys/shared";
import { requireAuth, roomRole, type AuthedRequest } from "./auth.js";
import { characterItemsFor } from "./character-items.js";
import { characterSheet } from "./character-links.js";
import { findAccessibleCharacter, updateCharacter } from "./characters.js";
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
  itemId: z.string().min(1).max(100).optional(),
  weapon: z.string().trim().min(1).max(500),
  sides: z.number().int(),
  mode: z.enum(["melee", "missile"]),
  adjustment: z.number().int().min(-100).max(100),
  damage: damageValue,
  backstab: z.boolean().default(false),
  mightyDeed: z
    .object({
      name: z.string().trim().min(1).max(160),
      description: z.string().trim().min(1).max(300).optional()
    })
    .strict()
    .optional(),
  sameRound: z.boolean().default(false),
  offhand: z
    .object({
      itemId: z.string().min(1).max(100).optional(),
      weapon: z.string().trim().min(1).max(500),
      sides: z.number().int(),
      damage: damageValue
    })
    .optional(),
  closeRange: z.boolean().default(false),
  ac: z.number().int().min(-100).max(100).optional()
});
function saveMessage(
  room: number,
  account: number,
  body: string,
  detail: string,
  attack?: DccAttackRecord,
  skill?: ThiefRoll
) {
  const inserted = db
    .prepare(
      "INSERT INTO messages(room_id,account_id,kind,body,detail,dcc_attack_json,dcc_skill_json) VALUES (?,?,'roll',?,?,?,?)"
    )
    .run(room, account, body, detail, attack ? JSON.stringify(attack) : null, skill ? JSON.stringify(skill) : null);
  const row = one<Parameters<typeof publicMessage>[0]>(
    "SELECT m.*, a.username FROM messages m JOIN accounts a ON a.id=m.account_id WHERE m.id=?",
    Number(inserted.lastInsertRowid)
  )!;
  return publicMessage(row);
}
const checkRequest = z.object({
  key: z.enum(dccChecks),
  actionSides: z.number().int().optional(),
  twoHanded: z.boolean().optional(),
  applyArmor: z.boolean().optional(),
  training: z.enum(trainingOptions).optional(),
  adjustment: z.number().int().min(-100).max(100).optional(),
  dc: z.number().int().min(-100).max(100).optional()
});
dccAttackRouter.post("/rooms/:roomId/characters/:characterId/check", requireAuth, async (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId);
  const account = req.account!.id;
  const access = findAccessibleCharacter(account, room, Number(req.params.characterId));
  if (!access || access.row.owner_account_id !== account)
    return res.status(404).json({ error: "Character unavailable." });
  const system = systemOrThrow(access.row.system);
  const rules = system.dccAdvancement;
  const input = checkRequest.safeParse(req.body);
  const sheet = characterSheet(access.row);
  const check =
    rules &&
    input.success &&
    prepareDccCheck(sheet, rules.modifiers, input.data, rules.creation.thiefChecks, checkProfile(rules, sheet));
  if (!check) return res.status(400).json({ error: "Check the character's score and roll options." });
  // Capture the encounter before dice animation so a switch cannot target a new fight.
  const encounter =
    input.success && input.data.key === "initiative" && system.initiative.model === "individual"
      ? one<{ id: number }>("SELECT id FROM encounters WHERE room_id=? AND active=1", room)
      : undefined;
  const roll = await withRoomDice(room, account, () => rollDice(check.die));
  if (maintenanceBlocked(req, res)) return;
  const body = [access.row.name, check.label, check.formula + " → " + check.result(roll.total)].join(" · ");
  let skill: ThiefRoll | undefined;
  let detail = check.formula + " · " + roll.detail;
  if (input.success && thiefSkill(input.data.key) && check.rule) {
    const die = String(
      sheet.luckDie || rules.classes[String(sheet.class)]?.rows[Number(sheet.level) - 1]?.luckDie || ""
    )
      .trim()
      .replace(/^1d/i, "d")
      .toLowerCase();
    skill = {
      character: access.row.id,
      skill: input.data.key,
      total: check.total(roll.total),
      dc: check.target,
      trigger: roll.total === 1 ? check.rule.naturalOne : undefined,
      failure: check.rule.failure,
      luckDie:
        new RegExp(`^d(${DIE_SIDES_PATTERN})$`).test(die) && (rules.combat?.dice.includes(Number(die.slice(1))) ?? true)
          ? die
          : undefined
    };
    detail = [
      roll.detail,
      "skill " + signed(check.value),
      check.armor && "armor " + signed(check.armor),
      input.data.adjustment && "extra " + signed(input.data.adjustment)
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const message = saveMessage(room, account, body, detail, undefined, skill);
  if (encounter) {
    const updated = db
      .prepare(
        `UPDATE encounter_combatants SET initiative=?, updated_at=CURRENT_TIMESTAMP
       WHERE encounter_id=? AND kind='character' AND character_id=? AND included=1
       AND EXISTS (SELECT 1 FROM encounters WHERE id=? AND room_id=? AND active=1)`
      )
      .run(check.total(roll.total), encounter.id, access.row.id, encounter.id, room);
    if (updated.changes) broadcastRoom(room, { type: "encounters-updated" });
  }
  broadcastRoom(room, { type: "message", message });
  res.json({ message, diceAnimations: presentDice(room, account, roll, "room") });
});

dccAttackRouter.post("/rooms/:roomId/thief-checks/:messageId/luck", requireAuth, async (req: AuthedRequest, res) => {
  const room = Number(req.params.roomId),
    account = req.account!.id,
    sourceId = Number(req.params.messageId);
  const input = z.object({ points: z.number().int().min(1).max(20) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ error: "Choose between 1 and 20 Luck points." });
  const source = one<{ dcc_skill_json: string }>(
    "SELECT dcc_skill_json FROM messages WHERE id=? AND room_id=? AND account_id=? AND dcc_skill_json IS NOT NULL",
    sourceId,
    room,
    account
  );
  if (!source || !roomRole(account, room)) return res.status(404).json({ error: "Skill check unavailable." });
  const skill: ThiefRoll = JSON.parse(source.dcc_skill_json);
  if (skill.spent || skill.sourceId || !skill.luckDie)
    return res.status(409).json({ error: "Luck cannot be burned again on this check." });
  const access = findAccessibleCharacter(account, room, skill.character);
  if (!access || access.row.owner_account_id !== account)
    return res.status(404).json({ error: "Character unavailable." });
  const sheet = characterSheet(access.row);
  const rules = systemOrThrow(access.row.system).dccAdvancement;
  const { points } = input.data;
  const current = dccInteger(sheet.luck);
  if (!rules || !checkProfile(rules, sheet).skills || current === undefined || current < points)
    return res.status(400).json({ error: "Check the character’s current Luck." });
  const formula = points + skill.luckDie;
  const roll = await withRoomDice(room, account, () => rollDice(formula));
  if (maintenanceBlocked(req, res)) return;
  const luck = current - points;
  const revised = { ...skill, spent: points, sourceId, total: skill.total + roll.total };
  let message: ReturnType<typeof saveMessage> | undefined;
  const result = updateCharacter(
    account,
    room,
    skill.character,
    {
      expectedSheetJson: access.row.sheet_json,
      sheetPatch: {
        luck,
        startingLuck: dccInteger(sheet.startingLuck) ?? current,
        luckModifier: dccAbilityModifier(luck, rules.modifiers) ?? "",
        dccLastLuckBurn: sourceId
      }
    },
    () => {
      const claimed = db
        .prepare("UPDATE messages SET dcc_skill_json=? WHERE id=? AND room_id=? AND account_id=? AND dcc_skill_json=?")
        .run(
          JSON.stringify({ ...skill, spent: points, revisedTotal: revised.total }),
          sourceId,
          room,
          account,
          source.dcc_skill_json
        );
      if (!claimed.changes) return false;
      message = saveMessage(
        room,
        account,
        [access.row.name, dccCheckLabel(skill.skill), "Burn Luck → " + thiefResult(revised)].join(" · "),
        skill.total + " + " + formula + " " + roll.detail + " = " + revised.total + " · Luck " + current + " → " + luck,
        undefined,
        revised
      );
      return true;
    }
  );
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  broadcastRoom(room, { type: "message", message: message! });
  res.json({ message, diceAnimations: presentDice(room, account, roll, "room") });
});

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
    const pairedRule = pairedAttackRule(combat, sheet);
    if (offhand && (!pairedRule || mode !== "melee" || backstab || !combat.dice.includes(offhand.sides)))
      return res.status(400).json({ error: "Choose a valid paired melee attack." });
    const inventory = String(sheet.weapons ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim());
    const structured =
      rules.inventory && (sheet.dccInventory !== undefined || input.data.itemId || offhand?.itemId)
        ? readGear(sheet, characterItemsFor(access.row.system, room).equipment ?? [], rules)
        : undefined;
    function resolveWeapon(label: string, id?: string) {
      const matches = structured?.filter(
        (i): i is GearWeapon => i.kind === "weapon" && (!id || i.id === id) && gearLabel(i) === label
      );
      return matches?.length === 1 ? matches[0] : undefined;
    }
    const grant = structured && equipmentAttack(combat, sheet, structured);
    const extra = grant && grant.item.id === input.data.itemId && gearLabel(grant.item) === weapon ? grant : undefined;
    if (extra && (backstab || mode !== "melee" || offhand))
      return res.status(400).json({ error: "Choose a separate melee attack." });
    const gear = extra?.item ?? resolveWeapon(weapon, input.data.itemId);
    const secondary = offhand && resolveWeapon(offhand.weapon, offhand.itemId);
    if (
      structured
        ? !gear || (offhand && !secondary)
        : input.data.itemId ||
          offhand?.itemId ||
          !inventory.includes(weapon) ||
          (offhand && !inventory.includes(offhand.weapon))
    )
      return res.status(409).json({ error: "Save this weapon on the character sheet before attacking." });
    if (
      offhand &&
      (structured && gear && secondary
        ? !offhandGear(structured, gear).includes(secondary)
        : !offhandWeapons(inventory, weapon, combat).includes(offhand.weapon))
    )
      return res.status(400).json({ error: "Choose two available one-handed weapons." });
    if (
      offhand &&
      pairedRule &&
      "critical" in pairedRule &&
      !lightweightWeapon(combat, secondary?.name ?? offhand.weapon, secondary?.lightweight)
    )
      return res.status(400).json({ error: "Choose a lightweight off-hand weapon." });
    if (rules.inventory) {
      // Older clients submit only the weapon label, even on a legacy sheet with a worn shield.
      const rows = structured ?? readGear(sheet, characterItemsFor(access.row.system, room).equipment ?? [], rules);
      if (offhand && hasEquippedShield(rows))
        return res.status(400).json({ error: "Unequip your shield before fighting with two weapons." });
      const conflict = gear
        ? shieldConflict(rows, gear)
        : combat.twoHandedWeapons?.includes(weaponType(weapon)) && hasEquippedShield(rows);
      if (conflict)
        return res.status(400).json({ error: "Unequip your shield before attacking with a two-handed weapon." });
    }
    const canBackstab = combat.backstabClasses.includes(String(sheet.class));
    if (backstab && !canBackstab) return res.status(400).json({ error: "This character cannot backstab." });
    const stat = (key: string) => Number.parseInt(String(sheet[key]), 10) || 0;
    const deed = dccDeedDie(sheet, rules);
    if (deed && !die.safeParse(deed).success)
      return res.status(400).json({ error: "Check the attack bonus die on the sheet." });
    const luck = dccSheetModifier(sheet, "luck", rules.modifiers) ?? 0;
    const declaration = input.data.mightyDeed;
    const { reuse: reuseDeed, options, rules: maneuver } = attackBonusRules(combat, sheet.class, deed);
    const bonusLabel = maneuver?.label.toLowerCase() ?? "bonus";
    const standard = options?.find((option) => option.name === declaration?.name);
    if (declaration) {
      const input = maneuverInput(maneuver, declaration.name);
      if (
        !options ||
        (declaration.name !== "Custom" && !standard) ||
        (maneuver?.dialog && !maneuver.dialog.choices.some((c) => c.value === declaration.name)) ||
        (input?.required && !declaration.description) ||
        (!input && declaration.description)
      )
        return res.status(400).json({ error: "Choose an available maneuver and follow its description requirements." });
    }
    const characterId = access.row.id;
    function activeRound() {
      if (!reuseDeed && !extra?.rule.oncePerRound) return;
      return one<{ id: number; round: number; result: number | null }>(
        `SELECT e.id, e.dcc_round AS round, d.result FROM encounters e
         JOIN encounter_combatants c ON c.encounter_id=e.id AND c.included=1 AND c.kind='character'
         LEFT JOIN dcc_round_deeds d ON d.encounter_id=e.id AND d.character_id=c.character_id AND d.round=e.dcc_round
         WHERE e.room_id=? AND e.active=1 AND c.character_id=?`,
        room,
        characterId
      );
    }
    const round = activeRound();
    let previous: { total: number } | undefined;
    const limitedAction =
      round && extra?.rule.oncePerRound ? ([round.id, characterId, round.round, extra.rule.name] as const) : undefined;
    const exhausted = { error: "This attack has already been used this round." };
    if (
      limitedAction &&
      one(
        "SELECT 1 FROM encounter_action_uses WHERE encounter_id=? AND character_id=? AND round=? AND action=?",
        ...limitedAction
      )
    )
      return res.status(409).json(exhausted);
    if (round && reuseDeed) {
      if (round.result !== null) previous = { total: round.result };
    } else if (sameRound) {
      if (!reuseDeed) return res.status(400).json({ error: "This attack has no round bonus die." });
      previous = one<{ total: number }>(
        `SELECT json_extract(dcc_attack_json,'$.deed.total') AS total FROM messages
        WHERE room_id=? AND account_id=? AND json_extract(dcc_attack_json,'$.deed.character')=? AND json_extract(dcc_attack_json,'$.deed.reused') IS NOT 1 ORDER BY id DESC LIMIT 1`,
        room,
        account,
        access.row.id
      );
      if (!previous)
        return res.status(409).json({ error: "Roll the first attack of the round before reusing its bonus." });
    }
    const hands = [{ weapon, sides, damage }, ...(offhand ? [offhand] : [])];
    const rolls: ReturnType<typeof rollDccAttackDice>[] = [];
    for (const hand of hands)
      rolls.push(
        await withRoomDice(room, account, () => rollDccAttackDice(hand.sides, previous || rolls.length ? "" : deed))
      );
    if (maintenanceBlocked(req, res)) return;
    const deedTotal = previous?.total ?? rolls[0].total - rolls[0].rolls[0];
    const records = hands.map(({ weapon, sides, damage }, i) => {
      const equipped = i === 0 ? gear : secondary;
      const natural = rolls[i].rolls[0];
      const reused = !!previous || i > 0;
      const lucky = weaponType(weapon) === weaponType(String(sheet.luckyWeapon || "")) ? stat("fixedLuck") : 0;
      const augur = combatAugur(sheet, weapon, rules.modifiers, combat);
      const bonus =
        stat(mode + "Attack") + (equipped?.attack ?? 0) + lucky + augur.weapon + (backstab ? stat("backstab") : 0);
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
        mode === "missile" &&
        input.data.closeRange &&
        (equipped?.closeStrength ?? combat.closeStrengthWeapons.includes(weaponType(weapon)))
          ? (dccSheetModifier(sheet, "strength", rules.modifiers) ?? 0)
          : 0;
      const actions: DccAttackRecord["actions"] = {};
      if (outcome !== "Fumble" && outcome !== "Miss") {
        const alternate = backstab
          ? weaponProfile(
              weapon,
              sheet,
              characterItemsFor(access.row.system, room).equipment ?? [],
              "",
              combat,
              equipped
            ).backstab
          : undefined;
        actions.damage = {
          expression: alternate ?? damage,
          modifier: stat(mode + "Damage") + (equipped?.extraDamage ?? 0) + strengthDamage + deedTotal + augur.weapon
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
        deed && (reused ? "same-round " : "") + bonusLabel + " " + deed + " → " + deedTotal,
        round && "round " + round.round + (reused ? " (reused)" : ""),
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
          ...(declaration &&
            maneuver && {
              mightyDeed: maneuverResult(maneuver, declaration.name, declaration.description, standard, deedTotal)
            }),
          ...(deed && { deed: { label: bonusLabel, character: access.row.id, total: deedTotal, reused } })
        } satisfies DccAttackRecord
      };
    });
    db.exec("BEGIN IMMEDIATE");
    let messages;
    try {
      // Room dice may have awaited an animation while another attack or round advance finished.
      const current = activeRound();
      if (current?.id !== round?.id || current?.round !== round?.round || current?.result !== round?.result) {
        db.exec("ROLLBACK");
        return res.status(409).json({ error: "The combat round or bonus roll changed. Roll the attack again." });
      }
      if (
        limitedAction &&
        !db
          .prepare(
            "INSERT OR IGNORE INTO encounter_action_uses(encounter_id,character_id,round,action) VALUES (?,?,?,?)"
          )
          .run(...limitedAction).changes
      ) {
        db.exec("ROLLBACK");
        return res.status(409).json(exhausted);
      }
      if (round && reuseDeed && !previous) {
        db.prepare("INSERT INTO dcc_round_deeds(encounter_id,character_id,round,result) VALUES (?,?,?,?)").run(
          round.id,
          characterId,
          round.round,
          records[0].record.deed!.total
        );
      }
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
        .run(JSON.stringify({ ...attack, outcome: "Miss", actions: {} }), sourceId, row.dcc_attack_json);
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
  if (maintenanceBlocked(req, res)) return;
  // The saved modifier includes the original attack's deed, even after a later attack.
  function damageDetail(base: string, modifier: number) {
    if (!attack.deed) return base + " · modifier " + signed(modifier);
    const deed = attack.deed.total;
    return (
      base +
      " " +
      signed(modifier - deed) +
      " " +
      signed(deed) +
      " (" +
      (attack.deed.label ?? combat?.maneuver?.label.toLowerCase() ?? "bonus") +
      ")"
    );
  }
  const detail = [
    isDamage ? damageDetail(roll?.detail ?? choice.expression + " fixed damage", choice.modifier) : roll?.detail,
    !isDamage && "modifier " + signed(choice.modifier),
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
    if (criticalMiss) remaining.outcome = "Miss";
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
          damageDetail(
            pendingDamage.expression + (damageRoll ? " " + damageRoll.detail : " fixed damage"),
            pendingDamage.modifier
          );
    }
    message = saveMessage(room, account, attack.label + " · " + result, description, {
      label: attack.label,
      actions: {},
      followUp: { attackId: sourceId, action: action.data, ...(criticalMiss && { criticalMiss }) },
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
