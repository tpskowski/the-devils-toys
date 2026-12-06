import { expect, it } from "vitest";
import type { CharacterSheetDefinition } from "@devils-toys/shared";
import { sheetEntryLayout } from "./sheet-entry-layout";

it("places imported entry fields below the sheet in declared order when present on the class", () => {
  const definition: CharacterSheetDefinition = {
    layout: { kind: "rails", fullWidthEntries: ["rituals", "prayers", "rituals"] },
    sections: [
      {
        id: "faith",
        label: "Faith",
        fields: [
          { key: "deity", label: "Deity", kind: "text" },
          { key: "prayers", label: "Prayers", kind: "entries" }
        ]
      }
    ],
    lists: []
  };
  const result = sheetEntryLayout(definition, false);
  expect(result.sections[0].fields.map((field) => field.key)).toEqual(["deity"]);
  expect(result.fullWidthEntries.map((field) => field.key)).toEqual(["prayers"]);
  expect(sheetEntryLayout({ ...definition, sections: [] }, false).fullWidthEntries).toEqual([]);
});
