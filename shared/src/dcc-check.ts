import { dccAbilities } from "./dcc-abilities.js";
import { dccInteger, dccSheetModifier } from "./dcc-advancement.js";

export const dccSaves = ["reflexSave", "fortitudeSave", "willSave"] as const;
export const thiefSkills = [
  "sneakSilently",
  "hideInShadows",
  "pickPocket",
  "climbSheerSurfaces",
  "pickLock",
  "findTrap",
  "disableTrap",
  "forgeDocument",
  "disguiseSelf",
  "readLanguages",
  "handlePoison"
] as const;
export type ThiefSkill = (typeof thiefSkills)[number];
export interface ThiefRule {
  help: string;
  presets: { dc: number; label: string }[];
  armor?: boolean;
  fixedDc?: number;
  failure?: string;
  naturalOne?: string;
}
export interface ThiefRoll {
  character: number;
  skill: ThiefSkill;
  total: number;
  dc?: number;
  trigger?: string;
  failure?: string;
  luckDie?: string;
  spent?: number;
  sourceId?: number;
  revisedTotal?: number;
}
export function thiefSkill(key: string): key is ThiefSkill {
  return thiefSkills.some((skill) => skill === key);
}
export type CheckProfile = {
  dice?: import("./dcc-advancement.js").PlayRules["checks"];
  initiativePerLevel?: boolean;
  skills?: boolean;
};
export function checkProfile(
  rules: import("./dcc-advancement.js").DccAdvancement,
  sheet: Record<string, unknown>
): CheckProfile {
  const cls = String(sheet.class);
  const profile = rules.classes?.[cls];
  const dice = rules.play?.checks;
  return {
    dice,
    initiativePerLevel: profile?.promotion?.initiativePerLevel,
    skills: dice ? dice.skillClasses.includes(cls) : !!profile?.rows?.some((r) => r.luckDie)
  };
}
// Legacy wire defaults for packages without check settings.
export const defaultCheckDice = { base: 20, skillDice: [14, 16], twoHanded: 16, untrained: 10, partialBonus: 2 };
export function thiefActionDice(sheet: Record<string, unknown>, config = defaultCheckDice) {
  const dice = String(sheet.actionDice ?? "").matchAll(/d(\d+)/gi);
  return [
    ...new Set([config.base, ...Array.from(dice, (m) => Number(m[1])).filter((n) => config.skillDice.includes(n))])
  ];
}
export function thiefResult(roll: Pick<ThiefRoll, "total" | "dc" | "trigger" | "failure">) {
  const { total, dc, trigger, failure } = roll;
  // A triggered outcome takes precedence over the total, including after a reroll or Luck spend.
  if (trigger) return [dc === undefined ? String(total) : total + " vs DC " + dc, trigger].join(" · ");
  const result =
    dc === undefined ? String(total) : total + " vs DC " + dc + (total >= dc ? " · Success" : " · Failure");
  return [result, dc !== undefined && total < dc && failure].filter(Boolean).join(" · ");
}
export const dccChecks = [...dccSaves, ...dccAbilities, "initiative", ...thiefSkills] as const;
export type DccCheck = (typeof dccChecks)[number];
export const trainingOptions = ["Trained", "Untrained", "Partial"] as const;
export type CheckOptions = {
  key: DccCheck;
  training?: (typeof trainingOptions)[number];
  adjustment?: number;
  dc?: number;
  twoHanded?: boolean;
  applyArmor?: boolean;
  actionSides?: number;
};

export function dccCheckLabel(key: DccCheck) {
  if (key === "initiative") return "Initiative";
  if (thiefSkill(key)) return key[0].toUpperCase() + key.slice(1).replace(/[A-Z]/g, (c) => " " + c.toLowerCase());
  return key[0].toUpperCase() + key.slice(1).replace("Save", " save") + (key.endsWith("Save") ? "" : " check");
}

// Generated totals already include Agility, the birth augur and any warrior levels.
// A manually created character can leave the total blank and use the base rule.
function initiativeModifier(sheet: Record<string, unknown>, modifiers: readonly number[], perLevel?: boolean) {
  if (String(sheet.initiative ?? "").trim()) return dccInteger(sheet.initiative);
  const agility = dccSheetModifier(sheet, "agility", modifiers);
  const level = perLevel ? dccInteger(sheet.level) : 0;
  if (agility !== undefined && level !== undefined) return agility + level;
}

export function prepareDccCheck(
  sheet: Record<string, unknown>,
  modifiers: readonly number[],
  options: CheckOptions,
  rules?: Partial<Record<ThiefSkill, ThiefRule>>,
  profile: CheckProfile = {}
) {
  const { key, training = "Trained", adjustment = 0, dc } = options;
  const dice = profile.dice ?? defaultCheckDice;
  const thief = thiefSkill(key);
  const rule = thief ? rules?.[key] : undefined;
  if (thief && (!rule || !profile.skills || !thiefActionDice(sheet, dice).includes(options.actionSides ?? dice.base)))
    return;
  const ability = dccAbilities.find((a) => a === key);
  const luck = key === "luck";
  const skill = ability && !luck;
  const value =
    key === "initiative"
      ? initiativeModifier(sheet, modifiers, profile.initiativePerLevel)
      : ability && !luck
        ? dccSheetModifier(sheet, ability, modifiers)
        : dccInteger(sheet[key]);
  if (value === undefined) return;
  const sides = thief
    ? (options.actionSides ?? dice.base)
    : key === "initiative" && options.twoHanded
      ? dice.twoHanded
      : skill && training !== "Trained"
        ? dice.untrained
        : dice.base;
  const die = "1d" + sides;
  const armor = (skill || thief) && (options.applyArmor ?? rule?.armor) ? (dccInteger(sheet.dccArmorPenalty) ?? 0) : 0;
  const bonus = luck ? 0 : value + armor + adjustment + (skill && training === "Partial" ? dice.partialBonus : 0);
  const formula = die + (bonus ? (bonus > 0 ? "+" : "") + bonus : "");
  const target = luck ? value : key === "initiative" ? undefined : (rule?.fixedDc ?? dc);
  const label = dccCheckLabel(key) + (skill ? " (" + training.toLowerCase() + ")" : "");
  return {
    armor,
    value,
    rule,
    total: (face: number) => face + bonus,
    sides,
    die,
    label,
    formula,
    target,
    result(face: number) {
      const total = face + bonus;
      if (rule)
        return thiefResult({
          total,
          dc: target,
          trigger: face === 1 ? rule.naturalOne : undefined,
          failure: rule.failure
        });
      if (target === undefined) return String(total);
      const passed = luck ? total <= target : total >= target;
      return total + (luck ? " vs Luck " : " vs DC ") + target + (passed ? " · Success" : " · Failure");
    }
  };
}
