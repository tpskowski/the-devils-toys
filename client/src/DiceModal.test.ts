import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DiceModal, rollVisibilityNotice } from "./DiceModal";

it("opens a tiered preset with its fixed outcome ranges and no editable difficulty", () => {
  const html = renderToStaticMarkup(
    createElement(DiceModal, {
      roomId: 1,
      diceRules: {
        skillCheck: {
          dice: "2d6",
          success: "equal-or-over",
          defaultDifficulty: 7,
          label: "Move",
          tiers: { miss: "Miss", weakHit: "Weak Hit", strongHit: "Strong Hit", strongHitAt: 10 }
        }
      },
      isGm: false,
      rollRulesQuery: "Rolling",
      resultHost: null,
      closedResults: [],
      onResultToken: () => {},
      onRolled: () => {},
      onClose: () => {}
    })
  );
  for (const text of ["Move", "Roll 2d6", "6−", "Miss", "7–9", "Weak Hit", "10+", "Strong Hit"])
    expect(html).toContain(text);
  expect(html).not.toContain("Difficulty");
  expect(html).not.toContain("skill and attribute");
});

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
