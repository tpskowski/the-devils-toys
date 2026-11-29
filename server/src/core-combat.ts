import {
  assessCoreDifficulty,
  coreAttackGrit,
  coreCoverModifier,
  coreCoverMoveCost,
  coreStatblockDifficulty,
  coreTargetDiceModifier,
  type CoreCoverLevel,
  type CoreCoverOptions,
  type CoreDifficulty,
  type CoreRollGear,
  type MatchingPoolResult
} from "@devils-toys/shared";
import { all, db, one } from "./db.js";
import { readCoreParty } from "./core-party.js";
import { roomSystemConfiguration } from "./system-composition.js";
import { roomHasFeature } from "./system-rules.js";
import { systemOrThrow } from "./systems.js";

export interface CoreEncounterAttack {
  heroId: number;
  encounterId: number;
  targetId: number;
  targetName: string;
  defense: CoreDifficulty;
  reactionDifficulty?: CoreDifficulty;
  reactionRound?: number;
}

export class CoreCombatFeatError extends Error {}

export function corePunchReloadUsed(attack: CoreEncounterAttack) {
  return Boolean(
    one(
      "SELECT 1 FROM core_punch_reloads WHERE encounter_id = ? AND character_id = ?",
      attack.encounterId,
      attack.heroId
    )
  );
}

export function recordCorePunchReload(attack: CoreEncounterAttack) {
  const result = db
    .prepare("INSERT OR IGNORE INTO core_punch_reloads (encounter_id, character_id) VALUES (?, ?)")
    .run(attack.encounterId, attack.heroId);
  if (!result.changes) throw new CoreCombatFeatError("This Hero has already used Punch Reload in this encounter.");
}

export function isCoreCombatRoom(roomId: number, system: string) {
  if (!systemOrThrow(system).coreHeroCreation) return false;
  const configuration = roomSystemConfiguration(roomId)?.resolved;
  return !configuration || configuration.base.id === "core";
}

function coreTargets(roomId: number, accountId: number, heroId: number) {
  const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
  if (!room || !isCoreCombatRoom(roomId, room.system) || !roomHasFeature(roomId, "core-combat-rolls", true)) return [];
  const rows = all<{
    encounterId: number;
    reactionRound: number;
    id: number;
    name: string;
    hpCurrent: number;
    hpMax: number;
    statblock: string;
  }>(
    `SELECT e.id AS encounterId, e.core_reaction_round AS reactionRound, target.id, target.name,
            target.hp_current AS hpCurrent, target.hp_max AS hpMax,
            target.statblock_json AS statblock
     FROM encounters e JOIN memberships m ON m.room_id = e.room_id AND m.account_id = ? AND m.active_character_id = ?
     JOIN encounter_combatants hero ON hero.encounter_id = e.id AND hero.character_id = m.active_character_id
       AND hero.included = 1 AND hero.side = 'party'
     JOIN characters c ON c.id = hero.character_id AND c.owner_account_id = m.account_id
     JOIN encounter_combatants target ON target.encounter_id = e.id AND target.kind = 'npc'
       AND target.included = 1 AND target.side = 'enemies'
     WHERE e.room_id = ? AND e.active = 1 ORDER BY target.sort_order, target.id`,
    accountId,
    heroId,
    roomId
  );
  return rows.flatMap((row) => {
    if (
      !Number.isInteger(row.hpCurrent) ||
      !Number.isInteger(row.hpMax) ||
      row.hpCurrent < 0 ||
      row.hpCurrent > row.hpMax
    )
      return [];
    const fields = JSON.parse(row.statblock) as Record<string, unknown>;
    const defense = coreStatblockDifficulty(fields.defense);
    if (!defense) return [];
    const hotBoxes =
      typeof fields.hotBoxes === "string" ? fields.hotBoxes.split(",").map((box) => Number(box.trim())) : [];
    const hardToKill =
      typeof fields.activeFeats === "string" &&
      /(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?Hard to Kill\b/i.test(fields.activeFeats);
    const relentless =
      typeof fields.activeFeats === "string" &&
      /(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?Relentless\b/i.test(fields.activeFeats);
    const piercing =
      typeof fields.activeFeats === "string" &&
      /(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?Piercing Bullets\b/i.test(fields.activeFeats);
    const armored =
      typeof fields.activeFeats === "string" &&
      /(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?Armored\b/i.test(fields.activeFeats);
    const vests =
      typeof fields.activeFeats === "string" &&
      /(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?Bulletproof Vests?\b/i.test(fields.activeFeats);
    const fighters =
      typeof fields.activeFeats === "string" &&
      /(?:^|[\n,;])\s*(?:[-*]\s*)?(?:\*\*)?Fighters\b/i.test(fields.activeFeats);
    return [
      {
        ...row,
        defense,
        attack: coreStatblockDifficulty(fields.attack),
        hotBoxes,
        hardToKill,
        relentless,
        piercing,
        attackDice: { ranged: 0 - Number(armored) - Number(vests), melee: 0 - Number(armored) - Number(fighters) }
      }
    ];
  });
}

export function coreEncounterTargets(roomId: number, accountId: number, heroId: number) {
  const targets = coreTargets(roomId, accountId, heroId);
  return {
    targets: targets.map(({ id, name, attackDice }) => ({ id, name, attackDice })),
    reactionTargets: targets.flatMap(({ id, name, attack }) => (attack ? [{ id, name, attackDifficulty: attack }] : []))
  };
}

export function prepareCoreEncounterAttack(
  roomId: number,
  accountId: number,
  heroId: number,
  targetId: number,
  reaction: boolean
): CoreEncounterAttack | undefined {
  const target = coreTargets(roomId, accountId, heroId).find(({ id }) => id === targetId);
  if (target && (!reaction || target.attack))
    return {
      heroId,
      targetId,
      targetName: target.name,
      encounterId: target.encounterId,
      defense: target.defense,
      reactionDifficulty: reaction ? target.attack : undefined,
      reactionRound: reaction && target.reactionRound > 0 ? target.reactionRound : undefined
    };
}

function currentCoreEncounterTarget(roomId: number, accountId: number, attack: CoreEncounterAttack) {
  const target = coreTargets(roomId, accountId, attack.heroId).find(({ id }) => id === attack.targetId);
  if (
    target?.encounterId === attack.encounterId &&
    (!attack.reactionDifficulty || target.attack === attack.reactionDifficulty)
  )
    return target;
}

export function currentCoreReaction(roomId: number, accountId: number, attack: CoreEncounterAttack) {
  return Boolean(currentCoreEncounterTarget(roomId, accountId, attack));
}

export function coreEnemyAttackModifier(
  roomId: number,
  accountId: number,
  attack: CoreEncounterAttack,
  ranged: boolean,
  explosive: boolean
) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  if (!target || attack.reactionDifficulty) return 0;
  return coreTargetDiceModifier(target, ranged, explosive);
}

export function coreCoveringFireOptions(roomId: number, accountId: number, heroId: number) {
  const targets = coreTargets(roomId, accountId, heroId);
  const target = targets[0];
  if (target)
    return {
      available: target.reactionRound <= 0 && targets.some(({ hpCurrent }) => hpCurrent > 0),
      reactionDice: coveringFireGrants(target.encounterId, heroId).length
    };
}

function savedAim(encounterId: number, heroId: number) {
  return one<{ id: number; targetId: number | null; weaponIndex: number; weaponLabel: string; actionTurn: number }>(
    `SELECT id, target_id AS targetId, weapon_index AS weaponIndex, weapon_label AS weaponLabel, action_turn AS actionTurn
     FROM core_accurate_aims WHERE encounter_id = ? AND character_id = ?`,
    encounterId,
    heroId
  );
}

function lastCommittedActionTurn(encounterId: number, heroId: number) {
  return one<{ action_turn: number }>(
    "SELECT action_turn FROM core_encounter_action_commits WHERE encounter_id = ? AND character_id = ?",
    encounterId,
    heroId
  )?.action_turn;
}

function savedCover(encounterId: number, heroId: number) {
  return one<{ level: CoreCoverLevel; quick_turn: number | null; full_turn: number | null }>(
    "SELECT level, quick_turn, full_turn FROM core_combat_cover WHERE encounter_id = ? AND character_id = ?",
    encounterId,
    heroId
  );
}

export function coreEncounterAllies(roomId: number, system: string, encounterId: number, heroId: number) {
  const party = all<{ character_id: number }>(
    `SELECT character_id FROM encounter_combatants
    WHERE encounter_id = ? AND included = 1 AND side = 'party' AND character_id IS NOT NULL`,
    encounterId
  );
  const included = new Set(party.map(({ character_id }) => character_id));
  return readCoreParty(roomId, system).filter(
    ({ row, pending }) => row.id !== heroId && !pending && included.has(row.id)
  );
}

export function coreCoverOptions(
  roomId: number,
  system: string,
  accountId: number,
  heroId: number
): CoreCoverOptions | undefined {
  const target = coreTargets(roomId, accountId, heroId)[0];
  if (!target) return;
  const turn = Math.abs(target.reactionRound);
  const cover = savedCover(target.encounterId, heroId);
  const open =
    target.reactionRound <= 0 && cover?.full_turn !== turn && savedAim(target.encounterId, heroId)?.actionTurn !== turn;
  return {
    level: cover?.level ?? "none",
    actionTurn: target.reactionRound <= 0 ? turn : undefined,
    quickAvailable: open && cover?.quick_turn !== turn,
    fullAvailable: open && cover?.quick_turn !== turn && lastCommittedActionTurn(target.encounterId, heroId) !== turn,
    fullSpent: cover?.full_turn === turn,
    allies: coreEncounterAllies(roomId, system, target.encounterId, heroId).map(({ row }) => ({
      id: row.id,
      name: row.name,
      level: savedCover(target.encounterId, row.id)?.level ?? "none"
    }))
  };
}

export function coreCoverRoll(roomId: number, accountId: number, attack: CoreEncounterAttack) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  const cover = savedCover(attack.encounterId, attack.heroId);
  const level = cover?.level ?? "none";
  const reaction = Boolean(attack.reactionDifficulty);
  if (!reaction && target && cover?.full_turn === Math.abs(target.reactionRound))
    throw new CoreCombatFeatError("This Hero spent the Action Turn moving into Total Cover.");
  return {
    modifier: reaction && target?.piercing && level === "partial" ? 0 : coreCoverModifier(level, reaction),
    automatic: Boolean(target && reaction && level === "total"),
    actionTurn: target && !reaction && target.reactionRound <= 0 ? Math.abs(target.reactionRound) : undefined
  };
}

export function moveCoreCover(
  roomId: number,
  system: string,
  accountId: number,
  attack: CoreEncounterAttack,
  actionTurn: number,
  level: CoreCoverLevel,
  recipients: number[],
  extraBudget?: number
) {
  const options = coreCoverOptions(roomId, system, accountId, attack.heroId);
  if (options?.actionTurn !== actionTurn || !currentCoreEncounterTarget(roomId, accountId, attack))
    throw new CoreCombatFeatError("The active encounter or Action Turn changed.");
  const people = [{ id: attack.heroId, level: options.level, name: "you" }, ...options.allies];
  const chosen = people.filter(({ id }) => recipients.includes(id));
  if (
    chosen.length !== recipients.length ||
    !chosen.length ||
    chosen.length > 2 ||
    (chosen.length === 2 && (!recipients.includes(attack.heroId) || level === "none")) ||
    chosen.some(
      (person) =>
        person.level === level ||
        (person.level === "total" && level === "partial") ||
        (level === "none" && person.id !== attack.heroId)
    )
  )
    throw new CoreCombatFeatError("Choose eligible Heroes and a different cover position.");
  const cost = coreCoverMoveCost(level, recipients.length);
  if (extraBudget === undefined) {
    if (recipients.length !== 1 || (level === "total" ? !options.fullAvailable : !options.quickAvailable))
      throw new CoreCombatFeatError("This Hero no longer has the required free action for that cover move.");
    const field = level === "total" ? "full_turn" : "quick_turn";
    db.prepare(
      `INSERT INTO core_combat_cover (encounter_id, character_id, ${field}) VALUES (?, ?, ?)
      ON CONFLICT(encounter_id, character_id) DO UPDATE SET ${field} = excluded.${field}`
    ).run(attack.encounterId, attack.heroId, actionTurn);
  } else if (extraBudget < cost) {
    throw new CoreCombatFeatError("This roll has too few extra successes for that cover move.");
  }
  const setCover = db.prepare(`INSERT INTO core_combat_cover (encounter_id, character_id, level) VALUES (?, ?, ?)
    ON CONFLICT(encounter_id, character_id) DO UPDATE SET level = excluded.level`);
  for (const { id } of chosen) setCover.run(attack.encounterId, id, level);
  return extraBudget === undefined ? 0 : cost;
}

export function recordCoreEncounterAction(roomId: number, accountId: number, attack: CoreEncounterAttack) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  if (!target || target.reactionRound > 0 || attack.reactionDifficulty) return;
  db.prepare(
    `INSERT INTO core_encounter_action_commits (encounter_id, character_id, action_turn) VALUES (?, ?, ?)
    ON CONFLICT(encounter_id, character_id) DO UPDATE SET action_turn = excluded.action_turn`
  ).run(attack.encounterId, attack.heroId, Math.abs(target.reactionRound));
}

export function coreAimOptions(roomId: number, accountId: number, heroId: number) {
  const targets = coreTargets(roomId, accountId, heroId);
  const current = targets[0];
  if (!current) return;
  const aim = savedAim(current.encounterId, heroId);
  const turn = Math.abs(current.reactionRound);
  const ready = Boolean(aim && current.reactionRound <= 0 && turn === aim.actionTurn + 1);
  const target =
    aim && turn <= aim.actionTurn + 1
      ? targets.find(({ id, hpCurrent }) => id === aim.targetId && hpCurrent > 0)
      : undefined;
  return {
    available:
      current.reactionRound <= 0 &&
      aim?.actionTurn !== turn &&
      lastCommittedActionTurn(current.encounterId, heroId) !== turn &&
      savedCover(current.encounterId, heroId)?.full_turn !== turn &&
      targets.some(({ hpCurrent }) => hpCurrent > 0),
    target: target ? { id: target.id, name: target.name } : undefined,
    weapon: target && aim ? { index: aim.weaponIndex, label: aim.weaponLabel } : undefined,
    ready
  };
}

export function recordCoreAim(roomId: number, accountId: number, attack: CoreEncounterAttack, weapon: CoreRollGear) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  if (!target || target.reactionRound > 0 || !target.hpCurrent || attack.reactionDifficulty)
    throw new CoreCombatFeatError("Choose an active enemy during the Action Turn to take aim.");
  const turn = Math.abs(target.reactionRound);
  if (savedAim(attack.encounterId, attack.heroId)?.actionTurn === turn)
    throw new CoreCombatFeatError("This Hero already used this Action Turn to take aim.");
  if (
    lastCommittedActionTurn(attack.encounterId, attack.heroId) === turn ||
    savedCover(attack.encounterId, attack.heroId)?.full_turn === turn
  )
    throw new CoreCombatFeatError("This Hero already acted in this Action Turn.");
  db.prepare(
    `INSERT OR REPLACE INTO core_accurate_aims (encounter_id, character_id, target_id, weapon_index, weapon_label, action_turn)
    VALUES (?, ?, ?, ?, ?, ?)`
  ).run(attack.encounterId, attack.heroId, attack.targetId, weapon.index, weapon.label, turn);
}

export function coreAimAction(
  roomId: number,
  accountId: number,
  attack: CoreEncounterAttack,
  weapons: readonly CoreRollGear[]
) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  const aim = target && savedAim(attack.encounterId, attack.heroId);
  if (!target || !aim || attack.reactionDifficulty) return;
  const turn = Math.abs(target.reactionRound);
  if (aim.actionTurn === turn || (target.reactionRound > 0 && turn <= aim.actionTurn + 1))
    throw new CoreCombatFeatError("Wait for the next Action Turn after taking aim.");
  const bonus = Number(
    turn === aim.actionTurn + 1 &&
      aim.targetId === attack.targetId &&
      target.hpCurrent > 0 &&
      weapons.some(({ index, label }) => index === aim.weaponIndex && label === aim.weaponLabel)
  );
  return { id: aim.id, bonus };
}

export function useCoreAim(aim: NonNullable<ReturnType<typeof coreAimAction>>) {
  if (!db.prepare("DELETE FROM core_accurate_aims WHERE id = ?").run(aim.id).changes)
    throw new CoreCombatFeatError("This Hero’s aim was already used. Roll again.");
}

function coveringFireGrants(encounterId: number, heroId: number) {
  return all<{ id: number }>(
    "SELECT id FROM core_covering_fire WHERE encounter_id = ? AND character_id = ? ORDER BY id",
    encounterId,
    heroId
  ).map(({ id }) => id);
}

export function coreCoveringReaction(roomId: number, accountId: number, attack: CoreEncounterAttack) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  const grants = target && attack.reactionDifficulty ? coveringFireGrants(attack.encounterId, attack.heroId) : [];
  return { grants, dice: target?.relentless ? 0 : grants.length };
}

export function useCoreCoveringReaction(
  roomId: number,
  accountId: number,
  attack: CoreEncounterAttack,
  expected: ReturnType<typeof coreCoveringReaction>
) {
  const current = coreCoveringReaction(roomId, accountId, attack);
  const present = new Set(current.grants);
  if (expected.grants.some((id) => !present.has(id)) || expected.dice !== (current.dice ? expected.grants.length : 0))
    throw new CoreCombatFeatError(
      "Covering Fire changed before the Reaction Roll. Roll again to use the current bonus."
    );
  const remove = db.prepare("DELETE FROM core_covering_fire WHERE id = ?");
  for (const id of expected.grants) remove.run(id);
}

export function layCoreCoveringFire(
  roomId: number,
  system: string,
  accountId: number,
  attack: CoreEncounterAttack,
  rapidFire: boolean,
  jammed: boolean
) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  if (!target || target.reactionRound > 0 || !target.hpCurrent || attack.reactionDifficulty)
    throw new CoreCombatFeatError("Choose an active enemy during the Action Turn for Covering Fire.");
  if (jammed) return "Covering Fire jammed · Used one mag";
  if (target.relentless) return "Covering Fire · Used one mag · No Reaction bonus against this enemy";
  const allies = all<{ character_id: number }>(
    `SELECT character_id FROM encounter_combatants
    WHERE encounter_id = ? AND included = 1 AND side = 'party' AND character_id IS NOT NULL`,
    attack.encounterId
  );
  const included = new Set(allies.map(({ character_id }) => character_id));
  const recipients = readCoreParty(roomId, system).filter(
    ({ row, pending }) => !pending && included.has(row.id) && (row.id !== attack.heroId || rapidFire)
  );
  const add = db.prepare("INSERT INTO core_covering_fire (encounter_id, character_id) VALUES (?, ?)");
  for (const { row } of recipients) add.run(attack.encounterId, row.id);
  return recipients.length
    ? `Covering Fire · Used one mag · +1 to the next Reaction Roll for ${recipients.map(({ row }) => row.name).join(", ")}`
    : "Covering Fire · Used one mag";
}

export function coreEncounterShotMissed(
  roomId: number,
  accountId: number,
  attack: CoreEncounterAttack,
  result: MatchingPoolResult
) {
  if (currentCoreEncounterTarget(roomId, accountId, attack)?.defense !== attack.defense) return;
  const assessment = assessCoreDifficulty(result, attack.defense);
  return assessment.met < assessment.required;
}

export function currentCoreProtectionTurn(roomId: number, accountId: number, attack: CoreEncounterAttack) {
  return Boolean(
    attack.reactionRound &&
    currentCoreEncounterTarget(roomId, accountId, attack)?.reactionRound === attack.reactionRound
  );
}

export function applyCoreEncounterAttack(
  roomId: number,
  accountId: number,
  attack: CoreEncounterAttack,
  result: MatchingPoolResult,
  hitLimit: number,
  successValue?: number,
  combo = 0
) {
  const target = currentCoreEncounterTarget(roomId, accountId, attack);
  if (!target || target.defense !== attack.defense) return;
  const base = coreAttackGrit(
    result,
    target.defense,
    hitLimit,
    target.hpCurrent,
    target.hpMax,
    target.hotBoxes,
    target.hardToKill,
    successValue
  );
  if (combo && target.hpCurrent === base.after)
    throw new CoreCombatFeatError("Combo requires a hit that marks enemy Grit.");
  const damage = combo
    ? coreAttackGrit(
        result,
        target.defense,
        hitLimit,
        target.hpCurrent,
        target.hpMax,
        target.hotBoxes,
        target.hardToKill,
        successValue,
        combo
      )
    : base;
  const lost = target.hpCurrent - damage.after;
  if (lost)
    db.prepare("UPDATE encounter_combatants SET hp_current = ? WHERE id = ?").run(damage.after, attack.targetId);
  if (damage.adrenaline)
    db.prepare("UPDATE encounters SET core_adrenaline = core_adrenaline + ? WHERE id = ?").run(
      damage.adrenaline,
      attack.encounterId
    );
  return { ...damage, lost, combo: base.after - damage.after };
}
