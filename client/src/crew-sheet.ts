import { characterFieldApplies, type CharacterSheetSection } from "@devils-toys/shared";

// Reuse the installed sheet keys so older characters keep their notes and spent items.
export function crewSheetLayout(sections: readonly CharacterSheetSection[], sheet: Record<string, unknown>) {
  const intro = sections.find((section) => section.id === "introduction");
  const heist = sections.find((section) => section.id === "heist");
  const legacy = sections.find((section) => section.id === "legacy");
  if (!intro || !heist || !legacy) return;
  const notes = heist.fields.find((field) => field.key === "notes");
  return {
    intro,
    goal: heist.fields.find((field) => field.key === "goal"),
    uses: heist.fields.filter(
      (field) => field.kind === "checkbox" && characterFieldApplies("boy-problems", field.key, sheet)
    ),
    body: sections.filter((section) => section !== intro && section !== heist && section !== legacy),
    legacy: {
      ...legacy,
      label: "Character legacy and notes",
      fields: notes ? [...legacy.fields, { ...notes, label: "Notes" }] : legacy.fields
    }
  };
}
