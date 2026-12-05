import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DccLevelButton } from "./DccLevelUp";
import { DccAbilityTable } from "./DccAbilityTable";

function header(sheet: Record<string, unknown>, gm = false, editable = true) {
  return renderToStaticMarkup(
    createElement(DccLevelButton, {
      sheet,
      gm,
      editable,
      busy: false,
      onOpen() {},
      rules: { creation: { survivorPromotion: true }, xp: [10, 50, 110, 190, 290, 410, 550, 710, 890, 1090] }
    })
  );
}
describe("DCC sheet advancement", () => {
  it("shows a handwritten modifier in preference to the score table", () => {
    const table = renderToStaticMarkup(createElement(DccAbilityTable, {
      sheet: { stamina: 9, staminaModifier: "+1" },
      order: ["stamina"],
      modifiers: Array(16).fill(0)
    }));
    expect(table).toContain("<td>+1</td>");
  });
  it("shows cumulative progress and enables the next level at its threshold", () => {
    expect(header({ level: 1, xp: 42 })).toMatch(/42 \/ 50 XP.*disabled/);
    expect(header({ level: 1, xp: 50 })).not.toContain("disabled");
    expect(header({ level: 1, xp: 550 })).toContain("550 / 50 XP");
  });
  it("offers the explicit survivor exception only to the judge", () => {
    expect(header({ class: "zero", xp: 2 })).toContain("disabled");
    expect(header({ class: "zero", xp: 2 }, true)).toContain("Promote funnel survivor");
    expect(header({ class: "zero", xp: 10 }, true)).not.toContain("Promote funnel survivor");
  });
  it("lets a legacy class sheet supply its level and ends core advancement at ten", () => {
    expect(header({ class: "elf", level: "", xp: 42 })).not.toContain("disabled");
    expect(header({ class: "elf", level: 10, xp: 2000 })).not.toContain("<button");
    expect(header({ class: "elf", level: 10, xp: 2000 })).toContain("End of core progression");
    expect(header({ level: 1, xp: 80 }, false, false)).not.toContain("<button");
  });
});
