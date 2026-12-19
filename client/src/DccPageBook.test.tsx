import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RoomRules } from "./PlayRules";
import { DccCitedNote } from "./DccPageBook";
import { RulesMarkdown } from "./RulesMarkdown";

it("links a halfling review note to the room's rulebook without printing the page range", () => {
  const html = renderToStaticMarkup(
    <RoomRules.Provider
      value={{
        system: "variant",
        advancement: {
          play: { citations: { "60": { heading: "Halfling", label: "Good Luck Charm" } } }
        } as unknown as import("@devils-toys/shared").DccAdvancement
      }}
    >
      <DccCitedNote
        roomId={9}
        markdown=""
        note="Listed action dice are for one weapon. See Two-weapon Fighting and Good Luck Charm (pp. 60–61)."
      />
    </RoomRules.Provider>
  );
  expect(html).toContain('href="/rules/variant?room=9#standalone-rule-halfling-page-60"');
  expect(html).toContain("Good Luck Charm.");
  expect(html).not.toContain("pp.");
});

it("resolves a printed citation within the reader and from a sheet excerpt", () => {
  const citation = "See [page 322](judge.md#judges-rules--page-322).";
  const render = (markdown: string) =>
    renderToStaticMarkup(
      <RoomRules.Provider value={{ system: "variant" }}>
        <RulesMarkdown roomId={9} idPrefix="reader" markdown={markdown} />
      </RoomRules.Provider>
    );
  expect(render(citation + "\n\n### Judge’s Rules · page 322")).toContain('href="#reader-judge-s-rules-page-322"');
  expect(render(citation)).toContain('href="/rules/variant?room=9#standalone-rule-judge-s-rules-page-322"');
});
