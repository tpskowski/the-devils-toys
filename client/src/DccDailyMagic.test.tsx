import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { readEntries, updateEntry } from "./character-entries";
import { DccDisapprovalTracker } from "./DccDisapprovalTracker";
import { RoomRules } from "./PlayRules";
import { DccSheetSpell } from "./DccSheetSpell";

it("preserves spell loss and the original spell source when the sheet is edited and reopened", () => {
  const entries = readEntries([{ title: "Tear", spellSource: "Mending", text: "" }, "Sleep"], true);
  const saved = updateEntry(entries, 0, { lostForDay: true });
  expect(saved[1]).toEqual({ title: "Sleep", text: "" });
  expect(readEntries(JSON.parse(JSON.stringify(saved)))[0]).toMatchObject({ lostForDay: true, spellSource: "Mending" });
  expect(readEntries(updateEntry(saved, 0, { lostForDay: false }))).toEqual(entries);
});

it.each(["elf", "wizard", "cleric"])("shows lost status on the appropriate %s spell card", (cls) => {
  const html = renderToStaticMarkup(
    <RoomRules.Provider
      value={{
        system: "test",
        advancement: {
          classes: {
            [cls]: {
              promotion: { castingAbility: "intelligence" },
              rows: [cls === "cleric" ? { divineSpells: [1] } : { spellCapacity: 1 }]
            }
          }
        } as unknown as import("@devils-toys/shared").DccAdvancement
      }}
    >
      <DccSheetSpell
        index={0}
        characterClass={cls}
        name="Sleep"
        note=""
        markdown=""
        loading={false}
        requestRules={() => {}}
        lostForDay
      />
    </RoomRules.Provider>
  );
  if (cls === "cleric") expect(html).not.toContain("checkbox");
  else expect(html).toMatch(/type="checkbox"[^>]*disabled=""[^>]*checked=""/);
});

it.each([
  ["1–7", "1–7"],
  ["1-4", "1–4"],
  ["", "1"],
  ["special", "special"]
])("reads existing disapproval %s", (value, expected) => {
  const view = renderToStaticMarkup(<DccDisapprovalTracker id="range" value={value} />);
  expect(view).toContain(">" + expected + "</output>");
  expect(view).not.toContain("<button");
  const editable = renderToStaticMarkup(<DccDisapprovalTracker id="range" value={value} onChange={() => {}} />);
  expect(editable).toContain("Failed check +1");
  expect(editable).toContain("Reset to 1");
});
