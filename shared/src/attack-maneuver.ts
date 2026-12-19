export interface ManeuverRules {
  title: string;
  label: string;
  minimum: number;
  help: string[];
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
