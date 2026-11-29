import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CharacterSheetDefinition } from "@devils-toys/shared";
import { ReadOnlyCharacterSheet, type ReadOnlyCharacter } from "./ReadOnlyCharacterSheet";

const definition: CharacterSheetDefinition = {
  sections: [
    {
      id: "attributes",
      label: "Attributes",
      layout: "paired-current-max",
      fields: [
        { key: "strCurrent", label: "STR current", kind: "number", roll: { kind: "save", label: "STR" } },
        { key: "strMax", label: "STR maximum", kind: "number" }
      ]
    },
    {
      id: "notes",
      label: "Notes",
      fields: [
        { key: "deprived", label: "Deprived", kind: "checkbox" },
        { key: "notes", label: "Notes", kind: "textarea" },
        { key: "talents", label: "Talents", kind: "entries" }
      ]
    }
  ],
  lists: [{ key: "inventory", label: "Inventory", slots: ["Slot 1", "Slot 2"] }]
};

const character: ReadOnlyCharacter = {
  id: 4,
  ownerAccountId: 9,
  ownerUsername: "sam",
  name: "Orchid",
  sheet: {
    strCurrent: 8,
    strMax: 10,
    deprived: false,
    notes: "**Pilot:** Keeps watch.",
    talents: [{ title: "Patchwork", text: "Can repair field equipment." }],
    inventory: ["Medkit", ""]
  },
  portraitUrl: null,
  warnings: [],
  activeBy: [{ accountId: 9, username: "sam", displayName: "sam as Orchid" }]
};

describe("read-only character sheet", () => {
  it("renders sheet values without edit or roll controls", () => {
    const html = renderToStaticMarkup(
      <ReadOnlyCharacterSheet character={character} definition={definition} system="cairn" />
    );

    expect(html).toContain("Orchid");
    expect(html).toContain("<strong>Pilot:</strong> Keeps watch.");
    expect(html).toContain("Patchwork");
    expect(html).toContain("Medkit");
    expect(html).not.toMatch(/<(button|input|textarea|select)\b/);
    expect(html).not.toContain("Roll STR");
  });

  it("makes a portrait available as a full-size image", () => {
    const html = renderToStaticMarkup(
      <ReadOnlyCharacterSheet
        character={{ ...character, portraitUrl: "/portraits/orchid.webp" }}
        definition={definition}
        system="cairn"
      />
    );

    expect(html).toContain('aria-label="View Orchid portrait full size"');
    expect(html).toContain('src="/portraits/orchid.webp"');
  });

  it("shows legacy stacked counts and the active manual track capacity without mutating the sheet", () => {
    const sheet = { exhausted: true, lost: 4, capacity: 9 };
    const fields: CharacterSheetDefinition = {
      lists: [],
      sections: [
        {
          id: "conditions",
          label: "Conditions",
          fields: [
            { key: "exhausted", label: "Exhausted instances", kind: "number" },
            {
              key: "lost",
              label: "Grit lost",
              kind: "number",
              meter: { max: 12, shape: "box", capacityKey: "capacity" }
            },
            { key: "capacity", label: "Capacity", kind: "number" }
          ]
        }
      ]
    };
    const html = renderToStaticMarkup(
      <ReadOnlyCharacterSheet character={{ ...character, sheet }} definition={fields} system="toybox" />
    );
    expect(html).toContain('<dt>Exhausted instances</dt><dd class="">1</dd>');
    expect(html).toContain("9 of 12 boxes available");
    expect(sheet).toEqual({ exhausted: true, lost: 4, capacity: 9 });
  });
});
