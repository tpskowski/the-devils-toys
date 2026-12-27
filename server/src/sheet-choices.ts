import type { CharacterSheetDefinition } from "@devils-toys/shared";

export function characterSheetDefaults(definition: CharacterSheetDefinition): Record<string, unknown> {
  return Object.fromEntries(
    definition.sections
      .flatMap((section) => section.fields)
      .filter((field) => field.defaultValue !== undefined)
      .map((field) => [field.key, field.defaultValue])
  );
}

function characterValueIssue(kind: string, value: unknown) {
  const record = (entry: unknown): entry is Record<string, unknown> =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry);
  switch (kind) {
    case "number":
      return value === "" || Number.isFinite(value) ? undefined : "must be a number or an empty string";
    case "text":
    case "textarea":
      return typeof value === "string" ? undefined : "must be text";
    case "checkbox":
      return typeof value === "boolean" ? undefined : "must be a boolean";
    case "list":
      return Array.isArray(value) && value.every((slot) => slot === null || typeof slot === "string")
        ? undefined
        : "must be an array of text slots";
    case "entries":
      // Older sheets store one text block, or a list of strings.
      return typeof value === "string" ||
        (Array.isArray(value) &&
          value.every(
            (entry) =>
              typeof entry === "string" ||
              (record(entry) &&
                (typeof entry.title === "string" || typeof entry.text === "string") &&
                [entry.title, entry.text, entry.catalogueId, entry.creationGrant].every(
                  (part) => part === undefined || typeof part === "string"
                ))
          ))
        ? undefined
        : "must contain text or character entries";
    case "vices":
      return Array.isArray(value) &&
        value.every(
          (vice) =>
            record(vice) &&
            typeof vice.name === "string" &&
            [vice.triggers, vice.satisfying].every((part) => part === undefined || typeof part === "string")
        )
        ? undefined
        : "must be an array of named vices";
  }
}

export function refuseImportedSheet(definition: CharacterSheetDefinition, sheet: Record<string, unknown>) {
  const fields = definition.sections.flatMap((section) => section.fields);
  for (const { key, kind } of [...fields, ...definition.lists.map(({ key }) => ({ key, kind: "list" }))]) {
    if (!Object.hasOwn(sheet, key)) continue;
    const issue = characterValueIssue(kind, sheet[key]);
    if (issue) return `sheet.${key} ${issue}.`;
  }
  return refuseSheetChoices(definition, sheet);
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
