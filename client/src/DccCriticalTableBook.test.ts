import { expect, it } from "vitest";
import { criticalTableExcerpt, fumbleTableExcerpt } from "./DccCriticalTableBook";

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

it("reads the full fumble table without the neighboring combat rules", () => {
  const rows = "**Roll** Result\n\n**0 or less** Minimum.\n\n**16+** Maximum.";
  const heading = "#### Table 4-2: Fumbles";
  const markdown = `Before\n\n${heading}\n\n${rows}\n\n### Combat · page 81\n\nCritical hits`;
  expect(fumbleTableExcerpt(markdown)).toBe(rows);
  expect(fumbleTableExcerpt(markdown.replaceAll("\n", "\r\n"))).toBe(rows.replaceAll("\n", "\r\n"));
  expect(fumbleTableExcerpt(rows)).toBe("");
  expect(fumbleTableExcerpt(markdown.replace("16+", "15"))).toBe("");
});
