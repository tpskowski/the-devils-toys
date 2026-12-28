import { describe, expect, it } from "vitest";
import { BUILTIN_SYSTEM_IDS, THEME_IDS } from "@devils-toys/shared";

describe("client system options", () => {
  it("lists the built-in themes and ships no game system", () => {
    // The server adds installed room and dice palettes to these at runtime.
    expect(BUILTIN_SYSTEM_IDS).toEqual([]);
    expect(THEME_IDS).toEqual([
      "used",
      "grim",
      "shinji",
      "production-type",
      "roanapur-1995",
      "chinese-cigarettes",
      "classic-dungeons",
      "christmas-town",
      "paper",
      "jacaranda"
    ]);
  });
});
