import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RollDetail } from "./RollDetail";

describe("DCC chat table results", () => {
  it("separates critical dice, table, effect and combined weapon damage", () => {
    const detail = "[9] · modifier +1 · Crit Table III · **Stunned** · one round\nWeapon damage: 1d8 [3] +2 +4 (deed)";
    const html = renderToStaticMarkup(<RollDetail dccAttack detail={detail} />);
    expect(html).toContain("<span>[9] · modifier +1</span><strong>Crit Table III</strong>");
    expect(html).toContain(
      "<strong>Stunned</strong> · one round</span><span>Weapon damage: 1d8 [3] +2 +4 (deed)</span>"
    );
  });

  it("formats saved fumbles with no extra damage or follow-up metadata", () => {
    const detail = "[1] · modifier -2 · Fumbles · You stumble.";
    const html = renderToStaticMarkup(<RollDetail dccAttack detail={detail} />);
    expect(html).toContain("<span>[1] · modifier -2</span><strong>Fumbles</strong>");
    expect(html).toContain("You stumble.</span></span>");
  });

  it("leaves normal damage and unrelated messages alone", () => {
    expect(renderToStaticMarkup(<RollDetail dccAttack detail="[3] +2 +4 (deed)" />)).toContain("inline-markdown");
    expect(renderToStaticMarkup(<RollDetail detail="[1] · Fumbles · Example" />)).not.toContain("dcc-table-result");
  });
});
