import { coreGritLoss } from "@devils-toys/shared";
import {
  CoreCombatFeatError,
  coreEncounterAllies,
  currentCoreReaction,
  type CoreEncounterAttack
} from "./core-combat.js";
import { writeCoreHero } from "./core-party.js";

type Exposure = { melee: number[]; nearby: number[] };

export function prepareShootingGamble(roomId: number, system: string, attack: CoreEncounterAttack, exposure: Exposure) {
  const allies = coreEncounterAllies(roomId, system, attack.encounterId, attack.heroId);
  function select(ids: number[]) {
    const selected = allies.filter(({ row }) => ids.includes(row.id));
    if (selected.length !== ids.length)
      throw new CoreCombatFeatError("Choose each eligible ally only once in each list.");
    return selected.map(({ row }) => ({ id: row.id, name: row.name }));
  }
  return { melee: select(exposure.melee), nearby: select(exposure.nearby) };
}

export type ShootingGamble = ReturnType<typeof prepareShootingGamble>;

export function applyShootingGrit(
  roomId: number,
  system: string,
  accountId: number,
  attack: CoreEncounterAttack,
  exposure: ShootingGamble,
  snakeEyes: number,
  blastLoss: number
) {
  if (!currentCoreReaction(roomId, accountId, attack))
    throw new CoreCombatFeatError("The encounter changed before the shooting Gamble was kept.");
  const risks = new Map(exposure.melee.map(({ id }) => [id, snakeEyes]));
  if (blastLoss > 0) for (const { id } of exposure.nearby) risks.set(id, Math.max(risks.get(id) ?? 0, blastLoss));
  const allies = coreEncounterAllies(roomId, system, attack.encounterId, attack.heroId).filter(({ row }) =>
    risks.has(row.id)
  );
  if (allies.length !== risks.size)
    throw new CoreCombatFeatError("One of the exposed Heroes is no longer eligible for this shooting Gamble.");
  return allies.map((hero) => {
    const adrenalineField = hero.fields.find(({ key, meter }) => key === "adrenaline" && meter?.max === 6);
    const grit = hero.sheet[hero.grit.key] ?? hero.grit.defaultValue;
    const adrenaline = adrenalineField && (hero.sheet[adrenalineField.key] ?? adrenalineField.defaultValue);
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
      throw new CoreCombatFeatError(
        `Correct ${hero.row.name}’s Grit and Adrenaline before applying the shooting Gamble.`
      );
    const loss = coreGritLoss(grit, adrenaline, risks.get(hero.row.id)!);
    if (loss.after !== loss.before) {
      hero.sheet[hero.grit.key] = loss.after;
      if (loss.adrenalineGained) hero.sheet.adrenaline = loss.adrenalineAfter;
      writeCoreHero(hero);
    }
    return { row: hero.row, loss };
  });
}
