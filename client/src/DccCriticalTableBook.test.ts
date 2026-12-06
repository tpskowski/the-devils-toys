import { expect, it } from "vitest";
import { criticalTableExcerpt } from "./DccCriticalTableBook";

it("reads only the rolls preceding each critical table caption", () => {
  const numerals = ["I", "II", "III", "IV", "V"];
  const markdown = numerals
    .map(
      (n, i) =>
        `### Combat · page ${82 + i}\n\n**Roll** Result\n\n**0 or less** Minimum ${i}.\n\n**20+** Maximum ${i}.\n\n${i < 3 ? "#### " : ""}Crit Table ${n}: Classes`
    )
    .join("\n\n");
  numerals.forEach((n, i) =>
    expect(criticalTableExcerpt(markdown, n)).toBe(
      `**Roll** Result\n\n**0 or less** Minimum ${i}.\n\n**20+** Maximum ${i}.`
    )
  );
  expect(criticalTableExcerpt(markdown, "VI")).toBe("");
});
