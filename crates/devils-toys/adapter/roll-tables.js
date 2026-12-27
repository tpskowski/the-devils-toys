// Keep per-cell accessors local to avoid serializing a table just to read
// one field. Parsing, inference, validation and source edits are native.
export {
  rowForRoll,
  rowText,
  escapeCell,
  tableSummary,
  unreachableRows,
  freeRollSides
} from "../../../shared/src/roll-tables.js";
export const SUPPORTED_DIE_SIDES = native("tables.sides", []);
export const DIE_SIDES_PATTERN = SUPPORTED_DIE_SIDES.join("|");
export const cells = (line) => native("tables.cells", [line]);
export const parseRowLabel = (label) => native("tables.range", [label]);
export const parseRollTables = (source, exclude = []) => native("tables.parse", [source, exclude]);
export const diceMaximum = (dice) => native("tables.max", [dice]);
export const diceMinimum = (dice) => native("tables.min", [dice]);
export const tableLinkProblems = (tables) => native("tables.links", [tables]);
