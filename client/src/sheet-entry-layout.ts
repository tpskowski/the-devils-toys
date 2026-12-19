import type { CharacterSheetDefinition } from "@devils-toys/shared";

export function sheetEntryLayout(
  definition: CharacterSheetDefinition | undefined,
  legacyDcc: boolean,
  sheet?: Record<string, unknown>
) {
  const original = definition?.sections ?? [];
  // Older installed DCC packages keep occupation and deity training in separate sections.
  const source = legacyDcc
    ? original.flatMap((section) => {
        if (["zero", "funnel-history"].includes(section.id)) return [];
        if (section.id === "gear" && !section.fields.some((field) => field.key === "trainedWeapon")) {
          return [
            {
              ...section,
              fields: [...section.fields, { key: "trainedWeapon", label: "Trained weapons", kind: "textarea" as const }]
            }
          ];
        }
        if (
          section.id === "notes" &&
          sheet?.occupationNotes &&
          !section.fields.some((field) => field.key === "occupationNotes")
        ) {
          return [
            {
              ...section,
              fields: [
                ...section.fields,
                { key: "occupationNotes", label: "Occupation notes", kind: "textarea" as const }
              ]
            }
          ];
        }
        if (section.fields.some((field) => field.key === "weaponTraining") && section.id !== "gear")
          return [{ ...section, fields: section.fields.filter((field) => field.key !== "weaponTraining") }];
        return [section];
      })
    : original;
  const layout = definition?.layout;
  const keys = layout?.kind === "rails" ? layout.fullWidthEntries : undefined;
  // Older DCC imports predate declarative placement of the class spell list.
  const requested = keys ?? (legacyDcc ? ["spells"] : []);
  const fields = source.flatMap((section) => section.fields);
  const fullWidthEntries = [...new Set(requested)].flatMap((key) => {
    const field = fields.find((item) => item.key === key && item.kind === "entries");
    return field ? [field] : [];
  });
  const sections = fullWidthEntries.length
    ? source.flatMap((section) => {
        const remaining = section.fields.filter((field) => !fullWidthEntries.includes(field));
        if (remaining.length === section.fields.length) return [section];
        return remaining.length ? [{ ...section, fields: remaining }] : [];
      })
    : source;
  return { sections, fullWidthEntries };
}
