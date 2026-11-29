import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CharacterFieldDefinition, CharacterSheetDefinition } from "@devils-toys/shared";
import { SheetMeter } from "./SheetMeter";
import { fieldDisplayValue, meterCapacity, meterCapacityValue } from "./sheet-field-values";

const field: CharacterFieldDefinition = {
  key: "loss",
  label: "Grit lost",
  kind: "number",
  meter: {
    max: 12,
    capacityKey: "capacity",
    shape: "shield",
    clickable: true,
    markers: [
      { at: 8, label: "Bad", reminder: "Suffer a condition" },
      { at: 12, label: "Hot", reminder: "Gain resource" }
    ]
  }
};
const definition: CharacterSheetDefinition = {
  lists: [],
  sections: [
    {
      id: "grit",
      label: "Grit",
      fields: [field, { key: "capacity", label: "Capacity", kind: "number", defaultValue: 12 }]
    }
  ]
};
const render = (capacityValue?: unknown, value: unknown = 3, canEdit = true, definition = field) =>
  renderToStaticMarkup(
    <SheetMeter
      field={definition}
      id="loss"
      value={value}
      capacityValue={capacityValue}
      canEdit={canEdit}
      editing={false}
      onChange={() => {
        throw new Error("Rendering must never save");
      }}
    />
  );

it("offers exact bullet counts on both loaded and empty Death Roulette chambers", () => {
  const bullets: CharacterFieldDefinition = {
    key: "lethalBullets",
    label: "Lethal Bullets",
    kind: "number",
    meter: { max: 6, shape: "circle", presentation: "cylinder", clickable: true }
  };
  const markup = render(undefined, 3, true, bullets);
  expect(markup).toContain(
    'data-filled="true" role="button" tabindex="0" aria-label="Chamber 1: set to 1 bullet" aria-disabled="false"'
  );
  expect(markup).toContain(
    'data-filled="false" role="button" tabindex="0" aria-label="Chamber 6: set to 6 bullets" aria-disabled="false"'
  );
  expect(render(undefined, 3, false, bullets)).toContain(
    'aria-label="Chamber 1: set to 1 bullet" aria-disabled="true"'
  );
});

describe("manual meter capacity", () => {
  it("shows each label and reminder when one mark has two thresholds", () => {
    const stacked = {
      ...field,
      meter: {
        ...field.meter!,
        markers: [...field.meter!.markers!, { at: 8, label: "Inspect", reminder: "Check equipment manually" }]
      }
    };
    const html = render(10, 8, true, stacked);
    expect(html).toContain('aria-label="Grit lost: 8 (Bad / Inspect)"');
    expect(html).toContain(">Bad / Inspect</small>");
    expect(html).toContain("Suffer a condition");
    expect(html).toContain("Check equipment manually");
    expect(render(7, 8, true, stacked)).not.toContain("Inspect");
  });

  it("crosses out only rightmost unavailable boxes and removes their marker reminders", () => {
    const html = render(10);
    expect((html.match(/data-unavailable="true"/g) ?? []).length).toBe(2);
    expect(html).toMatch(/disabled=""[^>]*aria-label="Grit lost: 11 \(unavailable\)"/);
    expect(html).toContain('aria-label="Grit lost: 8 (Bad)"');
    expect(html).toContain("Suffer a condition");
    expect(html).not.toContain("Gain resource");
    expect(html).toContain("10 of 12 boxes available");
    expect(html).not.toContain("<input");
  });

  it("supports zero capacity, restores the full track when absent and respects read-only access", () => {
    expect((render(0).match(/data-unavailable="true"/g) ?? []).length).toBe(12);
    expect(render(0)).not.toContain("Suffer a condition");
    expect(render()).not.toContain("data-unavailable");
    expect(render()).toContain("Gain resource");
    expect((render(10, 3, false).match(/disabled=""/g) ?? []).length).toBe(12);
  });

  it("retains recorded loss above capacity and reports invalid capacity without rewriting values", () => {
    expect(render(7, 11)).toContain("Recorded loss is 11, above the available 7 boxes");
    for (const value of [-1, 13, 2.5, "", "x", true, null]) {
      expect(meterCapacity(12, value)).toEqual({ available: 12, configured: true, invalid: true });
      expect(render(value)).toContain("saved values are unchanged");
    }
    expect(meterCapacity(12, "10").available).toBe(10);
  });

  it("ignores hidden capacity fields and uses defaults only for missing saved values", () => {
    const sheet = { capacity: 6, loss: 9 };
    expect(meterCapacityValue(field, definition, sheet)).toBe(6);
    expect(
      meterCapacityValue(field, { ...definition, sections: [{ ...definition.sections[0], fields: [field] }] }, sheet)
    ).toBeUndefined();
    expect(meterCapacityValue(field, definition, {})).toBe(12);
    expect(meterCapacityValue(field, definition, { capacity: "" })).toBe("");
    expect(meterCapacityValue(field, definition, { capacity: null })).toBeNull();
    expect(sheet).toEqual({ capacity: 6, loss: 9 });
  });

  it("shows earlier checkboxes as numeric counts while preserving their stored type", () => {
    const count: CharacterFieldDefinition = { key: "exhausted", label: "Exhausted instances", kind: "number" };
    expect(fieldDisplayValue(count, true)).toBe(1);
    expect(fieldDisplayValue(count, false)).toBe(0);
    expect(fieldDisplayValue(count, 3)).toBe(3);
    expect(fieldDisplayValue({ ...count, kind: "checkbox" }, true)).toBe(true);
  });
});
