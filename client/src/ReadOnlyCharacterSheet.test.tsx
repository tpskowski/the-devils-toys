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
  it("shows Auto-Hack only to the Hacker and the taser to everyone", () => {
    const job: CharacterSheetDefinition = {
      sections: [
        { id: "introduction", label: "Introduction", fields: [{ key: "role", label: "Role", kind: "text" }] },
        {
          id: "heist",
          label: "On the job",
          fields: [
            { key: "goal", label: "Character goal", kind: "textarea" },
            { key: "notes", label: "Heist notes", kind: "textarea" },
            { key: "autoHackSpent", label: "Auto-Hack used", kind: "checkbox", rulesQuery: "The Hacker" },
            { key: "taserSpent", label: "Taser fired", kind: "checkbox" }
          ]
        },
        { id: "legacy", label: "Character legacy", fields: [{ key: "family", label: "Family", kind: "textarea" }] }
      ],
      lists: [{ key: "gear", label: "Gear", slots: ["1"] }]
    };
    const render = (role: string) =>
      renderToStaticMarkup(
        <ReadOnlyCharacterSheet
          system="boy-problems"
          definition={job}
          character={{ ...character, sheet: { role, autoHackSpent: true, goal: "Find a friend", notes: "Old note" } }}
        />
      );
    const hacker = render("The Hacker");
    expect(hacker).not.toContain("On the job");
    expect(hacker).toMatch(/Find a friend.*Gear.*Auto-Hack used.*Character legacy and notes.*Notes.*Old note/);
    for (const role of ["", "The Driver", "The Leader"]) {
      expect(render(role)).not.toContain("Auto-Hack");
      expect(render(role)).toContain("Taser fired");
    }
  });

  it("shows the DCC class title starting at level one", () => {
    const profile: CharacterSheetDefinition = {
      sections: [{ id: "profile", label: "Details", fields: [{ key: "title", label: "Title", kind: "text" }] }],
      lists: []
    };
    const render = (sheet: Record<string, unknown>) =>
      renderToStaticMarkup(
        <ReadOnlyCharacterSheet
          character={{ ...character, abilityTable: { order: [], modifiers: [] }, sheet }}
          definition={profile}
          system="dcc"
        />
      );
    expect(render({ level: 0 })).not.toContain(">Title<");
    expect(render({ class: "zero" })).not.toContain(">Title<");
    const thief = { class: "thief", level: 1, title: "Beggar" };
    expect(render(thief)).toContain("<h3>Orchid the Beggar</h3>");
    expect(render({ ...thief, titleConnector: "known as" })).toContain("<h3>Orchid known as Beggar</h3>");
    expect(render({ ...thief, titleConnector: "" })).toContain("<h3>Orchid Beggar</h3>");
    expect(render({ ...thief, level: 0 })).toContain("<h3>Orchid</h3>");
  });

  it("uses the Hero’s resolved Core roulette section and only shows the recovery action on an editable sheet", () => {
    const heroDefinition: CharacterSheetDefinition = {
      lists: [],
      sections: [
        {
          id: "roulette",
          label: "Death Roulette",
          fields: [
            {
              key: "lethalBullets",
              kind: "number",
              label: "Lethal Bullets",
              meter: {
                max: 6,
                shape: "circle",
                check: {
                  label: "Death Roulette",
                  sides: 6,
                  successLabel: "Safe",
                  failureLabel: "Failed",
                  successSound: "empty",
                  failureSound: "shot"
                }
              }
            },
            { key: "rouletteNotes", kind: "textarea", label: "Roulette notes" }
          ]
        }
      ]
    };
    function render(leftForDead: boolean, profile = "core") {
      return renderToStaticMarkup(
        <ReadOnlyCharacterSheet
          character={{
            ...character,
            sheetDefinition: heroDefinition,
            ruleContext: { profile, modules: [], resolutions: {} },
            sheet: { lethalBullets: 3, "left-for-dead": leftForDead, rouletteNotes: "Old note" }
          }}
          definition={definition}
          system="outgunned"
        />
      );
    }
    const fallen = render(true);
    expect(fallen).toContain("Left for Dead");
    expect(fallen).toContain("record a Scar");
    expect(fallen).not.toMatch(/Lethal Bullets|Roulette notes|Old note|<button/);
    const active = render(false);
    expect(active).toContain("Lethal Bullets");
    expect(active).not.toMatch(/Roulette notes|Old note|Left for Dead/);
    expect(render(true, "adventure")).toContain("Old note");
  });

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
