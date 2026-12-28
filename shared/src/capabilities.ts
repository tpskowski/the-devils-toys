export interface ClassReservation {
  field: string;
  label: string;
  exclusive?: boolean;
  values?: string[];
}
export type GuideAppearance = "theme" | "floral";
export interface PortraitLibrary {
  field: string;
  title: string;
  gallery: number[];
  portraitPrefix: string;
  profiles: { name: string; portrait?: number; mirror?: boolean }[];
  mirrorLabel?: string;
  appearance?: GuideAppearance;
}
export interface NameGenerator {
  templates: string[];
  pools: { id: string; values: string[]; when?: { field: string; equals: string } }[];
}
export interface SystemCapabilities {
  classReservation?: ClassReservation;
  portraits?: PortraitLibrary;
  nameGenerator?: NameGenerator;
}
export const nameTokens = /\{([a-z][a-z0-9-]*)\}/g;
export function validateNames(generator: NameGenerator, fields: Set<string>) {
  const widths = new Map<string, number>();
  for (const pool of generator.pools) {
    if (pool.when && !fields.has(pool.when.field)) throw new Error("Unknown name condition field: " + pool.when.field);
    widths.set(pool.id, Math.max(widths.get(pool.id) ?? 0, ...pool.values.map((v) => v.length)));
  }
  for (const template of generator.templates) {
    const expanded = template.replace(nameTokens, (_, id: string) => {
      const width = widths.get(id);
      if (!width) throw new Error("Unknown name pool: " + id);
      return "x".repeat(width);
    });
    if (!template.includes("{") || /[{}]/.test(expanded) || expanded.length > 80)
      throw new Error("A name template needs valid pool references and must fit in 80 characters.");
  }
}

// A pool can have alternatives selected by sheet values. Without a match,
// prefer the unconditional pool, or combine all variants for an open choice.
export function generateName(
  generator: NameGenerator,
  sheet: Record<string, unknown>,
  current: string,
  random = Math.random
) {
  const pick = <T>(values: T[]) => values[Math.floor(random() * values.length)];
  const choices = new Map<string, string[]>();
  function pool(id: string) {
    const cached = choices.get(id);
    if (cached) return cached;
    const all = generator.pools.filter((p) => p.id === id);
    const matches = all.filter((p) => p.when && String(sheet[p.when.field] ?? "") === p.when.equals);
    const defaults = all.filter((p) => !p.when);
    const values = (matches.length ? matches : defaults.length ? defaults : all).flatMap((p) => p.values);
    choices.set(id, values);
    return values;
  }
  const template = pick(generator.templates);
  const result = template.replace(nameTokens, (_, id: string) => pick(pool(id)));
  if (result !== current.trim()) return result;
  // Find a distinct result without materializing the Cartesian product.
  for (const pattern of [template, ...generator.templates]) {
    const tokens = [...pattern.matchAll(nameTokens)];
    const base = pattern === template ? result : pattern.replace(nameTokens, (_, id: string) => pool(id)[0]);
    if (base !== result) return base;
    for (let i = tokens.length - 1; i >= 0; i--) {
      const values = pool(tokens[i][1]);
      for (const alternative of [values[0], values.find((v) => v !== values[0])]) {
        if (!alternative) continue;
        let index = 0;
        const candidate = pattern.replace(nameTokens, (_, id: string) => (index++ === i ? alternative : pool(id)[0]));
        if (candidate !== result) return candidate;
      }
    }
  }
  return result;
}
