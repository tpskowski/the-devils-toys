import { describe, expect, it } from "vitest";
import { characterSheetDefaults, refuseSheetChoices } from "./sheet-choices.js";
import type { CharacterSheetDefinition } from "@devils-toys/shared";
import { coreAdvancementChange, type CoreHeroCreation } from "@devils-toys/shared";

const sheet: CharacterSheetDefinition = {
  sections: [
    {
      id: "hero",
      label: "Hero",
      fields: [
        { key: "role", label: "Role", kind: "text", options: [{ value: "The Agent", label: "The Agent" }] },
        { key: "grit", label: "Grit", kind: "number", defaultValue: 0 },
        { key: "notes", label: "Notes", kind: "textarea" }
      ]
    }
  ],
  lists: []
};

describe("Core advancement", () => {
  const feat = { catalogueId: "prepared", title: "Prepared", text: "Hero Feat" };
  const definition: CoreHeroCreation = {
    skills: [
      { key: "drive", label: "Drive" },
      { key: "detect", label: "Detect" }
    ],
    roles: [],
    tropes: [],
    attributes: [],
    feats: [feat],
    youngFeat: "young"
  };
  it("adds two points, a Feat and capped Adrenaline at an early milestone", () => {
    const initial = { drive: 1, detect: 2, adrenaline: 6, advancements: 2 };
    expect(
      coreAdvancementChange(
        definition,
        initial,
        "showdown",
        { type: "advance", skills: ["drive", "drive"], feat: "prepared" },
        [feat]
      ).patch
    ).toEqual({ drive: 3, feats: [feat], advancements: 3, adrenaline: 6 });
    expect(() =>
      coreAdvancementChange(
        definition,
        initial,
        "showdown",
        { type: "advance", skills: ["detect", "detect"], feat: "prepared" },
        [feat]
      )
    ).toThrow(/Detect must stay/);
  });

  it("offers a two-point transfer or Adrenaline after the third advancement", () => {
    const maxed = { drive: 3, detect: 1, adrenaline: 2, advancements: 3 };
    expect(
      coreAdvancementChange(
        definition,
        maxed,
        "turning-point",
        { type: "refine", remove: ["drive", "drive"], add: ["detect", "detect"] },
        [feat]
      ).patch
    ).toEqual({ drive: 1, detect: 3 });
    expect(
      coreAdvancementChange(definition, maxed, "turning-point", { type: "refine", remove: [], add: [] }, [feat]).patch
    ).toEqual({ adrenaline: 3 });
  });
});
describe("manual sheets with fixed choices", () => {
  it("seeds declared defaults, allowing supplied values to override them", () => {
    expect(characterSheetDefaults(sheet)).toEqual({ grit: 0 });
    expect({ ...characterSheetDefaults(sheet), grit: 8 }).toEqual({ grit: 8 });
  });
  it("permits unfinished sheets and manual numbers but rejects unavailable choices", () => {
    expect(refuseSheetChoices(sheet, {})).toBeUndefined();
    expect(refuseSheetChoices(sheet, { role: "", grit: 100 })).toBeUndefined();
    expect(refuseSheetChoices(sheet, { role: "The Agent" })).toBeUndefined();
    expect(refuseSheetChoices(sheet, { role: "The Armored" })).toMatch(/Role/);
    expect(refuseSheetChoices(sheet, { role: 1 })).toMatch(/Role/);
  });
});
