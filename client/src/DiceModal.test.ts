import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiceModal, rollVisibilityNotice } from "./DiceModal";

it("shows blank Hero controls alongside the manual dice count for a GM with no active Hero", () => {
  const html = renderToStaticMarkup(
    createElement(DiceModal, {
      roomId: 1,
      diceRules: { defaultSides: 6, matchingPool: "directors-cut" },
      isGm: true,
      resultHost: null,
      closedResults: [],
      onResultToken: () => {},
      onRolled: () => {},
      onClose: () => {},
      rollRulesQuery: "Rolling"
    })
  );
  for (const label of ["Attribute", "Skill", "Sacrifice gear for +1 die"]) {
    expect(html).toContain(`<label>${label}<select disabled=""><option value="" selected=""></option></select>`);
  }
  expect(html).toContain('<label>Adrenaline<input type="number" disabled="" value=""/></label>');
  expect(html).toContain('<label>Dice after modifiers<input type="number" min="2" max="9" value="3"/></label>');
});

describe("dice roll visibility notice", () => {
  it("tells a player that the GM also sees a private roll", () => {
    expect(rollVisibilityNotice("private", false)).toBe(
      "Only you and the GM see the result. The table is told a roll was made."
    );
  });

  it("uses the GM-specific private and invisible notices", () => {
    expect(rollVisibilityNotice("private", true)).toBe(
      "Saved in the GM’s roll history. The table is told a roll was made."
    );
    expect(rollVisibilityNotice("invisible", true)).toBe("Saved in the GM’s roll history. The table is told nothing.");
  });
});
