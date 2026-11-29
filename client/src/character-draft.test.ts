import { describe, expect, it } from "vitest";
import { rebaseCharacterDraft } from "./character-draft";

describe("rebaseCharacterDraft", () => {
  it("keeps a later field edit when the first save returns", () => {
    const submitted = { name: "Hero", sheet: { alien: true, gritLost: 3 } };
    const draft = { name: "Hero", sheet: { ...submitted.sheet, species: "Droid" } };
    const saved = { name: "Hero", sheet: { alien: true, gritLost: 4 } };

    expect(rebaseCharacterDraft(submitted, draft, saved)).toEqual({
      name: "Hero",
      sheet: { alien: true, species: "Droid", gritLost: 4 }
    });
  });

  it("keeps pending names and removals while adopting an external sheet update", () => {
    const baseline = { name: "First name", sheet: { bonus: 2, experiences: [] } };
    const draft = { name: "New name", sheet: { bonus: undefined, experiences: [] } };
    const saved = { name: "First name", sheet: { bonus: 2, experiences: [{ title: "New shared Bond" }] } };

    expect(rebaseCharacterDraft(baseline, draft, saved)).toEqual({
      name: "New name",
      sheet: { experiences: [{ title: "New shared Bond" }] }
    });
  });

  it("accepts the server snapshot when the view has no pending edits", () => {
    const baseline = { name: "Hero", sheet: { lethalBullets: 1, gritLost: 0 } };
    const saved = { name: "Renamed Hero", sheet: { lethalBullets: 2, gritLost: 0 } };

    expect(rebaseCharacterDraft(baseline, structuredClone(baseline), saved)).toEqual(saved);
  });
});
