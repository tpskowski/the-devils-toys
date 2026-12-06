import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DccLuckySign } from "./DccLuckySign";
import { SheetRuleContext } from "./DccRuleBook";

describe("DCC lucky sign", () => {
  it.each([
    [0, "+0"],
    [2, "+2"],
    [-1, "-1"]
  ])("shows the fixed modifier %i for this sign only", (modifier, signed) => {
    const sheet = { luckyRoll: "Lucky sign: Saving throws", birthAugurModifier: modifier, luck: 3 };
    for (const party of [true, false]) {
      const html = renderToStaticMarkup(
        <SheetRuleContext.Provider value={(_, label, body) => <aside aria-label={label}>{body}</aside>}>
          <DccLuckySign sheet={sheet} party={party} />
        </SheetRuleContext.Provider>
      );
      expect(html).toContain("Saving throws " + signed);
      expect(html).toContain("starting Luck");
      expect(html).not.toContain("Harsh winter");
    }
  });
});
