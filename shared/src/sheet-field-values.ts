import type { CharacterFieldDefinition, CharacterSheetDefinition } from "./index.js";

/** A former checkbox becomes a count without mutating saved data on read. */
export function fieldDisplayValue(field: CharacterFieldDefinition, value: unknown) {
  return field.kind === "number" && typeof value === "boolean" ? Number(value) : value;
}

/** Only a capacity control in the effective character sheet can affect its track. */
export function meterCapacityValue(
  field: CharacterFieldDefinition,
  definition: CharacterSheetDefinition | undefined,
  sheet: Readonly<Record<string, unknown>>
) {
  const key = field.meter?.capacityKey;
  if (!key || !definition) return undefined;
  const control = definition.sections
    .flatMap((section) => section.fields)
    .find((candidate) => candidate.key === key && candidate.kind === "number");
  return control ? (key in sheet ? sheet[key] : control.defaultValue) : undefined;
}

export function meterCapacity(maximum: number, value: unknown) {
  if (value === undefined) return { available: maximum, configured: false, invalid: false };
  const numeric = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  const valid = Number.isInteger(numeric) && numeric >= 0 && numeric <= maximum;
  return { available: valid ? numeric : maximum, configured: true, invalid: !valid };
}

/** The effective Hero sheet alone declares the resources available in a fight. */
export interface EncounterResource {
  field: CharacterFieldDefinition;
  value?: unknown;
  capacityValue?: unknown;
}

export function encounterResources(
  definition: CharacterSheetDefinition,
  sheet: Readonly<Record<string, unknown>>
): EncounterResource[] {
  return definition.sections
    .flatMap((section) => section.fields)
    .filter(
      (field) =>
        field.inEncounter &&
        field.kind === "number" &&
        field.meter?.clickable &&
        field.meter.presentation !== "cylinder" &&
        !field.meter.check
    )
    .map((field) => ({ field, value: sheet[field.key], capacityValue: meterCapacityValue(field, definition, sheet) }));
}
