import type { CharacterSheetDefinition } from "./index.js";
import { DUAL_WIELD_KEY, OFFHAND_SLOT_KEY, WEAPON_SLOT_KEY, weaponOverrideKey } from "./character-items.js";
import { CORE_GEAR_PURCHASE_PRICES } from "./core-time-out.js";

export type CoreSpotlightAction = { type: "exchange" } | { type: "extreme" } | { type: "clear-condition"; key: string };

export function coreConditionFields(definition: CharacterSheetDefinition) {
  return (
    definition.sections
      .find(({ id }) => id === "conditions")
      ?.fields.filter(({ kind, key }) => kind === "checkbox" && key !== "left-for-dead") ?? []
  );
}

export function coreResourceCounts(definition: CharacterSheetDefinition, sheet: Readonly<Record<string, unknown>>) {
  const fields = definition.sections.flatMap((section) => section.fields);
  const count = (key: string, max: number) => {
    const field = fields.find((candidate) => candidate.key === key && candidate.meter?.max === max);
    const value = field && (sheet[field.key] ?? field.defaultValue);
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : undefined;
  };
  return { spotlight: count("spotlight", 3), adrenaline: count("adrenaline", 6) };
}

export function concurrentCharacterFields(definition: CharacterSheetDefinition, core: boolean) {
  const stats = core && definition.layout?.kind === "folio" ? definition.layout.stats : [];
  const skills = definition.sections
    .filter(({ id }) => stats.includes(id))
    .flatMap(({ id, fields }) => fields.filter(({ key }) => key !== id));
  const resourceKeys = core
    ? new Set([
        "spotlight",
        "adrenaline",
        "cash",
        "left-for-dead",
        "advancements",
        "role",
        "trope",
        "feats",
        ...coreConditionFields(definition).map(({ key }) => key),
        ...skills.map(({ key }) => key)
      ])
    : new Set<string>();
  for (const { recovery } of definition.sections) {
    if (!recovery?.partial) continue;
    for (const key of [
      ...recovery.clear,
      recovery.partial.reportField,
      ...recovery.pools.flatMap((p) => [p.current, p.maximum]),
      ...recovery.partial.options.map((option) => option.usedField)
    ])
      resourceKeys.add(key);
  }
  const fields: { key: string; label: string }[] = definition.sections
    .flatMap((section) => section.fields)
    .filter(
      (field) =>
        field.entryMarking ||
        field.spendOptions ||
        (field.inEncounter && !field.meter?.check) ||
        resourceKeys.has(field.key)
    );
  for (const field of definition.protectedFields ?? [])
    if (!fields.some(({ key }) => key === field.key)) fields.push(field);
  if (!core) return fields;
  const gear = definition.lists
    .filter(({ key }) => key === "inventory" || key === "storage")
    .flatMap(({ key, label }) => [
      { key, label },
      { key: weaponOverrideKey(key), label }
    ]);
  return [
    ...fields,
    ...gear,
    { key: CORE_GEAR_PURCHASE_PRICES, label: "Gear purchase prices" },
    { key: WEAPON_SLOT_KEY, label: "Readied weapon" },
    { key: OFFHAND_SLOT_KEY, label: "Off-hand weapon" },
    { key: DUAL_WIELD_KEY, label: "Dual wielding" }
  ];
}
