import { describe, expect, it } from "vitest";
import { PasionBuilder } from "./PasionBuilder";
import { feminine, masculine, surnames, rollStarName } from "./pasion-names";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResolvedCreationDefinition } from "@devils-toys/shared";
import { castProfiles, occupiedPlaybooks, pasionBooks, playbookPrompts, scriptFields, twinBook } from "./pasion";
import { bookPortrait, pasionPortraitChoices, PasionInvitation, twinChoices } from "./PasionPortraits";

function definition(): ResolvedCreationDefinition {
  return {
    label: "Enter the script",
    steps: [
      { step: { kind: "rules", id: "session-zero", label: "Agreements", rulesQuery: "Start" } },
      {
        step: { kind: "packet", id: "playbook", label: "Playbook", under: "Playbooks", into: { field: "playbook" } },
        options: Array.from(castProfiles, ([name, { feature }]) => ({
          name,
          tables: [],
          gear: ["Your Question", "Last Time On", feature, "First move", "Second move"]
            .filter(Boolean)
            .map((title) => "**" + title + ":** Prompt?")
        }))
      },
      {
        step: {
          id: "starting-cards",
          kind: "grant",
          label: "Cards",
          reviewFrom: ["playbook"],
          entryInto: { field: "cards" }
        }
      },
      ...Object.entries(scriptFields).map(([id, field]) => ({ step: { id, field, label: id, kind: "text" as const } })),
      { step: { kind: "rules", id: "curtain-up", label: "Review", rulesQuery: "Finish" } }
    ]
  };
}

describe("Pasión character creation", () => {
  it("resumes portrait selection before Name and skips it for El Gemelo", () => {
    const render = (playbook: string, stepId: string) =>
      renderToStaticMarkup(
        <PasionBuilder
          roomId={1}
          draftKey="test"
          books={pasionBooks(definition())!}
          rulesMarkdown=""
          character={{
            id: 1,
            ownerAccountId: 1,
            ownerUsername: "Actor",
            name: "New character",
            sheet: { playbook },
            warnings: [],
            portraitUrl: null,
            activeBy: [],
            creation: { system: "pasion-de-las-pasiones", stepId, steps: {} }
          }}
          onCharacter={() => {}}
          onClose={() => {}}
          onStandard={() => {}}
        />
      );
    const normal = render("El Caballero", "session-zero");
    expect(normal).toContain("Pick a portrait");
    expect(normal).toContain("pasion-gallery-grid");
    expect(normal).toMatch(/aria-label="Playbook".*aria-label="Portrait".*aria-label="Name"/);
    const twin = render(twinBook, "name");
    expect(twin).not.toContain('aria-label="Portrait"');
    expect(twin).toContain("Pick your twin");
  });
  it("counts active drafts and room characters but skips self and other rooms", () => {
    const star = { id: 1, activeBy: [{}], poolRoomId: null, creation: {}, sheet: { playbook: "El Jefe" } };
    expect([
      ...occupiedPlaybooks(
        [
          star,
          { ...star, id: 2, sheet: { playbook: "La Belleza" } },
          { ...star, id: 3, activeBy: [], poolRoomId: 7, creation: null },
          { ...star, id: 4, activeBy: [], poolRoomId: 8, sheet: { playbook: twinBook } }
        ],
        7,
        1
      )
    ]).toEqual([
      ["La Belleza", "In progress"],
      ["El Jefe", "Taken"]
    ]);
    expect(occupiedPlaybooks([star], 7, 1).size).toBe(0);
  });
  it("keeps reference and feature cards separate from the move allowance", () => {
    const books = pasionBooks(definition())!;
    expect(books.map((b) => [b.name, b.profile.moves, b.fixed.length])).toEqual([
      ["La Belleza", 2, 2],
      ["El Caballero", 2, 2],
      ["La Doña", 2, 3],
      ["La Empleada", 1, 3],
      ["El Gemelo", 1, 2],
      ["El Jefe", 1, 3]
    ]);
    expect(books.every((book) => book.moves.map((c) => c.title).join() === "First move,Second move")).toBe(true);
    expect(books[0].fixed[0].raw).toBe("**Your Question:** Prompt?");
  });
  it("leaves incompatible or incomplete packages to the standard builder", () => {
    const config = definition();
    config.steps[1].options![2].gear.splice(2, 1);
    expect(pasionBooks(config)).toBeUndefined();
    expect(pasionBooks({ ...definition(), steps: definition().steps.slice(1) })).toBeUndefined();
  });
  it("offers 40 distinct given names and 30 surnames and excludes the current full name", () => {
    expect(masculine).toHaveLength(20);
    expect(feminine).toHaveLength(20);
    expect(new Set([...masculine, ...feminine]).size).toBe(40);
    expect(surnames).toHaveLength(30);
    expect(new Set(surnames).size).toBe(30);
    expect(rollStarName("He/him", "", () => 0)).toBe("Alejandro Aguilar");
    expect(rollStarName("She/her", "", () => 0)).toBe("Altagracia Aguilar");
    expect(rollStarName("She/her", "Altagracia Aguilar", () => 0)).toBe("Altagracia Alcázar");
    for (const choice of ["They/them", "She/they", ""]) {
      expect(rollStarName(choice, "", () => 0)).toBe("Alejandro Aguilar");
      expect(rollStarName(choice, "", () => 0.99999)).toBe("Ximena Zamora");
    }
  });
  it("uses the selected playbook's suggestions, preserving accents and scene numbers", () => {
    const text =
      "#### Name and look for La Doña\n\nLuz, Sofía.\n\n- Hair, eyes\n\n#### Relationships for La Doña\n\n- First.\n- Second.\n\n#### Last Time On for La Doña\n\n1. Arrival.\n2. Return.\n\n#### Name and look for El Gemelo\n\nChoose a similar name.";
    expect(playbookPrompts(text, "La Doña")).toEqual({
      connections: ["First.", "Second."],
      recaps: ["1. Arrival.", "2. Return."]
    });
  });
  it("never offers a gallery portrait to El Gemelo, and excludes self, drafts and empty portraits", () => {
    expect(pasionPortraitChoices(twinBook)).toEqual([]);
    expect(bookPortrait(twinBook)).toBeUndefined();
    const person = { name: "Iris", id: 2, sheet: {}, portraitUrl: "/portrait" };
    expect(
      twinChoices(
        [person, { ...person, id: 3 }, { ...person, id: 4, creation: {} }, { ...person, id: 5, portraitUrl: null }],
        2
      )
    ).toEqual([{ name: "Iris", id: 3, src: "/portrait", filename: "tdt-twin-3.webp" }]);
  });
  it("offers the right book portrait plus the separate local gallery when prepared", () => {
    const alternatives = pasionPortraitChoices("");
    if (!alternatives.length) return;
    expect(alternatives).toHaveLength(25);
    for (const [name, profile] of castProfiles) {
      if (!profile.portrait) continue;
      const [original, ...rest] = pasionPortraitChoices(name);
      expect(original.id).toBe(profile.portrait);
      expect(original.name).toBe(name);
      expect(rest).toEqual(alternatives);
    }
  });
  it("offers an existing character only when there is one to choose", () => {
    const props = { label: "Enter the script", busy: false, onStart: () => {}, onDismiss: () => {} };
    const invitation = renderToStaticMarkup(<PasionInvitation {...props} />);
    expect(invitation).toContain("Enter the script");
    expect(invitation).not.toContain("Choose an existing character");
    expect(renderToStaticMarkup(<PasionInvitation {...props} onChooseExisting={() => {}} />)).toContain(
      "Choose an existing character"
    );
  });
});
