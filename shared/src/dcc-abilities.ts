export const dccAbilities = ["strength", "agility", "stamina", "personality", "intelligence", "luck"] as const;

export function dccAbilityModifier(score: unknown, modifiers: readonly number[]): number | undefined {
  if (typeof score !== "number" && typeof score !== "string") return undefined;
  const value = Number(score);
  return Number.isInteger(value) ? modifiers[value - 3] : undefined;
}

export function formatDccModifier(score: unknown, modifiers: readonly number[]) {
  const modifier = dccAbilityModifier(score, modifiers);
  if (modifier === undefined) return "";
  return modifier > 0 ? "+" + modifier : String(modifier);
}

export function isDccAbility(key: string) {
  return dccAbilities.some((ability) => ability === key);
}

export function isDccAbilityModifier(key: string) {
  return dccAbilities.some((ability) => ability + "Modifier" === key);
}
