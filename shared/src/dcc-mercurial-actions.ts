import { legacyActions, resolveLegacyMercurial } from "./dcc-legacy-spells.js";
import { arcaneFumbleEffect } from "./dcc-spell-entries.js";

export function mercurialStep(index: number, option: number, target = "") {
  const key = target.trim().toLowerCase();
  return index + ":" + option + (key ? ":" + key : "");
}

export type EffectStep = {
  op: "roll" | "save" | "chance" | "entry" | "text" | "draw" | "set";
  when?: [string, "eq" | "between" | "ge", number, number?];
  key?: string;
  label?: string;
  sides?: number;
  count?: number | "rank";
  value?: number | string;
  bonus?: number | string;
  add?: number | string;
  divide?: number;
  multiply?: number;
};
export type EffectActions = Record<string, { label: string; target?: string; steps: EffectStep[] }[]>;
export function mercurialNeedsTarget(score: number, actions?: EffectActions) {
  return !!actions?.[score]?.some((action) => action.target);
}
export function mercurialActions(score: number, actions?: EffectActions) {
  return actions?.[score]?.map((action) => action.label) ?? [];
}
export type MercurialState = {
  karmaDue?: number;
  condition?: number;
  burst?: number;
  rifts?: number;
  dispelled?: boolean;
};
export function resolveMercurial(
  score: number,
  option: number,
  rules: string,
  rank: number,
  sheet: Record<string, unknown>,
  state: MercurialState,
  targetBonus: number,
  expression: string,
  draw: (expression: string) => number,
  actions?: EffectActions
) {
  if (actions === legacyActions)
    return resolveLegacyMercurial(score, option, rules, rank, sheet, state, targetBonus, expression, draw);
  const lines: string[] = [];
  const next = { ...state };
  // A bounded list of typed operations. No expressions or user-provided property paths.
  const values = new Map<string, number>([
    ["rank", rank],
    ["target", targetBonus]
  ]);
  for (const key of ["fortitudeSave", "willSave", "intelligenceModifier"]) values.set(key, Number(sheet[key]) || 0);
  for (const key of ["rifts", "burst", "condition", "dispelled"] as const) values.set(key, Number(state[key]) || 0);
  const number = (value: string | number | undefined) =>
    typeof value === "string" ? (values.get(value) ?? 0) : (value ?? 0);
  const format = (label: string) => label.replace(/\{(\w+)\}/g, (_, key) => String(number(key)));
  function roll(label: string, sides: number, count = 1, bonus = 0) {
    const formula = count + "d" + sides + (bonus ? (bonus > 0 ? "+" : "") + bonus : "");
    const result = draw(formula);
    lines.push(label + " (" + formula + ") = " + result);
    return result;
  }
  for (const step of actions?.[score]?.[option]?.steps ?? []) {
    if (step.when) {
      const [key, op, lower, upper] = step.when;
      const current = values.get(key);
      if (
        current === undefined ||
        !(op === "eq" ? current === lower : op === "ge" ? current >= lower : current >= lower && current <= upper!)
      )
        continue;
    }
    const value = Math.floor(((number(step.value) + number(step.add)) * (step.multiply ?? 1)) / (step.divide ?? 1));
    const label = format(step.label ?? "");
    let result: number;
    switch (step.op) {
      case "text":
        lines.push(label);
        continue;
      case "entry": {
        const index = step.value === undefined ? number("last") : value;
        lines.push(arcaneFumbleEffect(rules, index) ?? "See effect " + index + " in the rules.");
        continue;
      }
      case "draw":
        lines.push(label + " (" + expression + ") = " + draw(expression));
        continue;
      case "roll":
        result = roll(label, step.sides!, number(step.count ?? 1), number(step.bonus));
        values.set("last", result);
        break;
      case "chance": {
        const percent = Math.min(100, value);
        result = Number(roll("Chance " + percent + "%", 100) <= percent);
        values.set("passed", result);
        break;
      }
      case "save": {
        const face = roll(label, step.sides!);
        const total = face + number(step.bonus);
        result = Number(total >= value);
        lines.push(total + " vs DC " + value + (result ? " · Pass" : " · Fail"));
        values.set("passed", result);
        values.set("passedFace", result ? face : 0);
        break;
      }
      case "set":
        result = value;
        break;
    }
    if (step.key) {
      values.set(step.key, result);
      switch (step.key) {
        case "rifts":
        case "condition":
        case "burst":
          next[step.key] = result;
          break;
        case "dispelled":
          next.dispelled = !!result;
          break;
      }
    }
  }
  return {
    lines,
    next,
    actionDie: values.get("actionDie"),
    adjustment: values.get("adjustment"),
    spellLost: values.has("spellLost") ? !!values.get("spellLost") : undefined
  };
}
