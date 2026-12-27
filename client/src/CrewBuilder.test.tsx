import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ResolvedCreationDefinition, ResolvedCreationStep } from "@devils-toys/shared";
import { crewGoals, crewSteps } from "./CrewBuilder";
import { heistNameLists, suggestHeistName } from "./crew-names";
import { CrewPersonality, CrewPortrait } from "./CrewProfile";
import { crewPortraitChoices, crewPortraitSource } from "./CrewPortraitPicker";
import { CrewPronouns } from "./CrewPronouns";

function packet(id: string, names: string[], gear: string[] = []): ResolvedCreationStep {
  return {
    step: { id, kind: "packet", label: id, under: id, into: { field: id } },
    options: names.map((name) => ({ name, gear, tables: [] }))
  };
}

function definition(): ResolvedCreationDefinition {
  return {
    label: "Test crew",
    steps: [
      packet("style", ["Cool"]),
      packet("role", ["The Driver"], ["Tool"]),
      packet("number", ["2", "3", "4", "5"]),
      { step: { kind: "text", id: "name", label: "Name", field: "$name" } },
      { step: { kind: "text", id: "pronouns", label: "Pronouns", field: "pronouns" } },
      { step: { kind: "text", id: "goal", label: "Goal", field: "goal" } },
      {
        step: {
          kind: "grant",
          id: "kit",
          label: "Kit",
          items: ["Top", "Hat", "Shoes"],
          listKey: "gear",
          reviewFrom: ["role"]
        }
      }
    ]
  };
}

describe("Crew files", () => {
  it("offers the three pronoun presets and preserves existing custom entries", () => {
    const render = (value: string) => renderToStaticMarkup(<CrewPronouns value={value} onChange={() => {}} />);
    for (const preset of ["He/him", "She/her", "They/them"]) {
      expect(render(preset)).toContain(`aria-pressed="true">${preset}</button>`);
    }
    expect(render("She/they")).toContain('aria-pressed="true">She/they</button>');
    expect(render("She/they")).not.toContain(">Custom</button>");
    expect(render("")).toContain('aria-pressed="false">Custom</button>');
    expect(render("").match(/<button /g)).toHaveLength(4);
  });
  it("puts just the selected original first, then the 22 independent portraits", () => {
    const alternatives = crewPortraitChoices("");
    expect(alternatives).toHaveLength(22);
    const assets = new Set<string>();
    for (const role of [
      "The Fixer",
      "The Driver",
      "The Muscle",
      "The Inside Man",
      "The Hacker",
      "The Leader",
      "The Grifter",
      "The New Kid"
    ]) {
      const choices = crewPortraitChoices(role);
      expect(choices[0].name).toBe(role);
      expect(choices.slice(1)).toEqual(alternatives);
      expect(new Set(choices.map((item) => item.filename)).size).toBe(23);
      choices.forEach((item) => assets.add(item.src));
    }
    expect(assets.size).toBe(30);
    for (const item of alternatives) expect(crewPortraitSource(item.filename, "/old")).toBe(item.src);
    expect(crewPortraitSource("my-photo.webp", "/upload")).toBe("/upload");
  });
  it("pairs the two word lists independently and excludes the current name on rerolls", () => {
    const lists = heistNameLists(
      "### Heist Name Tables\n| A | B |\n| --- | --- |\n| Ink | Spark |\n| Paper | Mirror |\n## Other\n| Another | Table |"
    );
    expect(lists).toEqual({ first: ["Ink", "Paper"], second: ["Spark", "Mirror"] });
    expect([0, 1, 2, 3].map((i) => suggestHeistName(lists, "", () => i / 4))).toEqual([
      "Ink Spark",
      "Ink Mirror",
      "Paper Spark",
      "Paper Mirror"
    ]);
    expect([0, 1, 2].map((i) => suggestHeistName(lists, " Ink Mirror ", () => i / 3))).toEqual([
      "Ink Spark",
      "Paper Spark",
      "Paper Mirror"
    ]);
  });
  it("offers 400 different suggestions on installations without the name tables", () => {
    const lists = heistNameLists("");
    expect(lists.first).toHaveLength(20);
    expect(lists.second).toHaveLength(20);
    const pairs = new Set(
      Array.from({ length: 400 }, (_, index) => suggestHeistName(lists, "", () => (index + 0.5) / 400))
    );
    expect(pairs.size).toBe(400);
    expect(pairs.has("Atlas Frequency")).toBe(true);
    expect(pairs.has("Dust Catalyst")).toBe(true);
  });
  it("only takes goal suggestions from the goal section, with all four defaults on earlier installations", () => {
    expect(crewGoals("### Character Goal\n\n- Get the map\n- Leave unseen\n\n## Gear\n- Key")).toEqual([
      "Get the map",
      "Leave unseen"
    ]);
    expect(crewGoals("### Character Goal\nChoose a goal.")).toEqual([
      "Steal an item of great value",
      "Break into a secure location",
      "Get into a fight",
      "Trick/seduce someone"
    ]);
  });
  it("reads the room's role, style and kit using stable IDs across packet order changes", () => {
    const book = definition();
    const resolved = crewSteps(book);
    expect(resolved?.roles[0].gear).toEqual(["Tool"]);
    expect(resolved?.styles[0].name).toBe("Cool");
    expect(resolved?.kit).toEqual(["Top", "Hat", "Shoes"]);
    expect(crewSteps({ ...book, steps: [...book.steps].reverse() })).toEqual(resolved);
    expect(renderToStaticMarkup(<CrewPortrait role="The Driver" />)).toContain("33.333");
  });
  it("uses the standard builder for extra decisions, unsupported ranges and ambiguous kit choices", () => {
    const book = definition();
    book.steps.push({ step: { kind: "text", id: "secret", label: "Secret", field: "secret" } });
    expect(crewSteps(book)).toBeUndefined();
    book.steps.pop();
    book.steps[2] = packet("number", ["1", "2", "3", "4", "5"]);
    expect(crewSteps(book)).toBeUndefined();
    const variant = definition();
    variant.steps[1] = packet("role", ["The Driver"], ["Key", "Tool"]);
    expect(crewSteps(variant)).toBeUndefined();
  });
  it.each([2, 3, 4, 5])("shows strict comparisons and one exact match for %i", (number) => {
    const markup = renderToStaticMarkup(<CrewPersonality value={String(number)} id="personality" />);
    expect(Array.from(markup.matchAll(/data-result="([^"]+)"/g), (match) => match[1])).toEqual([
      ...Array(number - 1).fill("Swords"),
      "Cut to the Feeling",
      ...Array(6 - number).fill("E•MO•TIONS")
    ]);
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toMatch(/<input[^>]+disabled/);
    expect(markup.match(/<button[^>]+disabled/g)).toHaveLength(4);
  });
  it("leaves blank sheets undecided", () => {
    const markup = renderToStaticMarkup(<CrewPersonality value="" compact id="blank" onChange={() => {}} />);
    expect(markup).not.toContain('aria-pressed="true"');
    expect(markup).not.toContain("data-result=");
    expect(markup).not.toContain("disabled");
  });
});
