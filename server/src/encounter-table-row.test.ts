import { expect, it } from "vitest";
import { encounterTableRow } from "./roll-tables.js";

it("advances only repeated random attacks and wraps at the final row", () => {
  expect(encounterTableRow(2, null, true, 6)).toEqual({ index: 2, advanced: false });
  expect(encounterTableRow(2, 1, true, 6)).toEqual({ index: 2, advanced: false });
  expect(encounterTableRow(2, 2, true, 6)).toEqual({ index: 3, advanced: true });
  expect(encounterTableRow(5, 5, true, 6)).toEqual({ index: 0, advanced: true });
  expect(encounterTableRow(5, 5, false, 6)).toEqual({ index: 5, advanced: false });
});
