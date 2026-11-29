import type { CharacterSheetDefinition } from "@devils-toys/shared";

export function characterSheetDefaults(definition: CharacterSheetDefinition): Record<string, unknown> {
  return Object.fromEntries(
    definition.sections
      .flatMap((section) => section.fields)
      .filter((field) => field.defaultValue !== undefined)
      .map((field) => [field.key, field.defaultValue])
  );
}

/** Fixed choices are checked even when the rest of a sheet is manually edited. */
export function refuseSheetChoices(definition: CharacterSheetDefinition, sheet: Record<string, unknown>) {
  for (const field of definition.sections.flatMap((section) => section.fields)) {
    const value = sheet[field.key];
    if (field.options && value !== undefined && value !== "" && !field.options.some((option) => option.value === value))
      return `${field.label} must be one of the options enabled by this system.`;
  }
  return undefined;
}
