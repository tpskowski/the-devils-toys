export interface ManeuverIconPath {
  d: string;
  fill?: "ink" | "metal" | "cut" | "none";
  stroke?: "ink" | "metal" | "cut" | "none";
  rotate?: number;
  width?: number;
}
export interface ManeuverDialog {
  title: string;
  helpLabel: string;
  groupLabel: string;
  chooseLabel: string;
  backLabel: string;
  rollLabel: string;
  pairedLabel: string;
  unreachable: string;
  instructions: Record<"new" | "reuse" | "automatic", string>;
  columns: number;
  width: number;
  buttonHeight: number;
  iconSize: number;
  colors: Record<"paper" | "ink" | "line" | "button" | "metal" | "active" | "contrast" | "accent" | "roll", string>;
  choices: {
    value: string;
    label: string;
    wide?: boolean;
    hint?: string;
    roundHint?: string;
    detail?: string;
    icon?: ManeuverIconPath[];
    previews?: string[];
    input?: { label: string; required: boolean };
  }[];
}

export function maneuverInput(rules: ManeuverRules | undefined, name: string) {
  if (!name || !rules) return;
  if (rules.dialog) return rules.dialog.choices.find((c) => c.value === name)?.input;
  const required = name === "Custom";
  return { required, label: required ? "Describe your " + rules.label : "Describe your maneuver (optional)" };
}

export interface ManeuverRules {
  title: string;
  label: string;
  minimum: number;
  help: string[];
  dialog?: ManeuverDialog;
}
export interface ManeuverOption {
  name: string;
  effects: string[];
  contextStart?: number[];
}

export interface ManeuverRecord {
  minimum?: number;
  label?: string;
  name: string;
  description?: string;
  effect?: string;
  context?: string[];
}
export function maneuverResult(
  rules: ManeuverRules,
  name: string,
  description: string | undefined,
  option: ManeuverOption | undefined,
  total: number
) {
  const effects = option?.effects;
  const tier = Math.min(total - rules.minimum, (effects?.length ?? 0) - 1);
  const effect = effects?.[tier];
  // Older tables omit reference metadata. Keep earlier tiers available in the collapsed details.
  const start = option?.contextStart?.[tier] ?? 0;
  return {
    name,
    description,
    effect,
    context: start < tier ? effects?.slice(start, tier) : undefined,
    minimum: rules.minimum,
    label: rules.label
  };
}
