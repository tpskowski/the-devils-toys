import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SpellbookRules } from "./DccSheetSpell";

it.each([
  ["An overview.", "**Manifestation** A silver mist.\n\n**12-13** Spell succeeds."],
  ["An overview.\n\n| Manifestation | A silver mist. |\n| --- | --- |\n| Misfire | Spell succeeds. |", ""]
])("collapses manifestation and all subsequent rules", (overview, effects) => {
  const html = renderToStaticMarkup(<SpellbookRules overview={overview} effects={effects} id="spell" />);
  const disclosure = html.match(/<details[^>]*>[\s\S]*?<\/details>/)?.[0];
  expect(disclosure).toContain("<summary>Manifestation</summary>");
  expect(disclosure).toContain("A silver mist.");
  expect(disclosure).not.toContain(" open");
  expect(disclosure).toContain("Spell succeeds.");
  expect(html.replace(disclosure!, "")).not.toContain("Spell succeeds.");
});

it("removes the See below placeholder and keeps the entire result range inside the disclosure", () => {
  const effects = "**Manifestation** See below.\n\n**1-11** Failure.\n\n**32+** Full success.";
  const html = renderToStaticMarkup(<SpellbookRules overview="Detect magic." effects={effects} id="detect" />);
  expect(html).toMatch(/Detect magic[\s\S]*<details[^>]*>[\s\S]*Failure[\s\S]*Full success[\s\S]*<\/details>/);
  expect(html).not.toContain("See below");
});

it("separates transcribed plain-text spell titles before their level and range", async () => {
  const { dccSpellEntries } = await import("./dcc-spell-entries");
  const text = [
    "#### LEVEL 5 WIZARD SPELLS",
    "First spell",
    "Level: 5 Range: Self",
    "**Manifestation** Clouds.",
    "Second spell",
    "Level: 5 Range: Touch",
    "**Manifestation** Sparks."
  ].join("\n\n");
  const entries = dccSpellEntries(text, "wizard");
  expect(entries.get("first spell")?.effects).toBe("**Manifestation** Clouds.");
  expect(entries.get("second spell")?.effects).toBe("**Manifestation** Sparks.");
});

it("rejoins an installed Invoke Patron header while preserving spell result tables", async () => {
  const { dccSpellEntries } = await import("./dcc-spell-entries");
  const results = "| Roll | Result |\n| --- | --- |\n| 12 | Aid |";
  const source = [
    "#### LEVEL 1 WIZARD SPELLS",
    "#### Invoke Patron",
    "| Level: 1 | Range: Self | Duration: Varies | Casting time: 1 round, limited |\n| --- | --- | --- | --- |\n| | by patron bond. | | Save: None |",
    "**Manifestation** Varies",
    results
  ].join("\n\n");
  const spell = dccSpellEntries(source, "wizard").get("invoke patron")!;
  expect(spell.overview).toBe(
    "Level: 1 Range: Self Duration: Varies Casting time: 1 round, limited by patron bond. Save: None"
  );
  expect(spell.effects).toContain(results);
});
