import { describe, expect, it } from "vitest";
import { crewRollHelp, crewRollLabel } from "./crew-roll.js";

describe("Boy Problems sheet d6", () => {
  it("labels each approach before the die and keeps older rolls neutral", () => {
    expect(crewRollLabel("Disco Paradox", "swords")).toBe("Disco Paradox · Rolling Swords · 1d6");
    expect(crewRollLabel("Disco Paradox", "emotions")).toBe("Disco Paradox · Rolling E•MO•TIONS · 1d6");
    expect(crewRollLabel("Disco Paradox")).toBe("Disco Paradox · 1d6");
    expect(crewRollHelp(6, 4, "swords")).toBe("Above 4. Misses and things get worse.");
  });

  it.each([2, 3, 4, 5])("explains every face for number %i", (target) => {
    for (let face = 1; face <= 6; face++) {
      const help = crewRollHelp(face, target);
      for (const approach of ["swords", "emotions"] as const) {
        const result = crewRollHelp(face, target, approach);
        expect(result).not.toMatch(/Swords|E•MO•TIONS/);
        if (face === target) expect(result).toContain(`Matched ${target} — Cut to the Feeling`);
        else expect(result).toContain(face < target === (approach === "swords") ? "Succeeds" : "Misses");
      }
      if (face === target) {
        expect(help).toMatch(/Cut to the Feeling.*honest answer.*change your action.*succeed/);
        expect(help).not.toContain("misses");
      } else {
        expect(help).toContain(face < target ? "Swords succeeds" : "E•MO•TIONS succeeds");
        expect(help).toContain(face < target ? "E•MO•TIONS misses" : "Swords misses");
        expect(help).toContain("cost");
      }
    }
  });
});
