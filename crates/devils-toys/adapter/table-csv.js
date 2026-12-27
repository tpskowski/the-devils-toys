export { CSV_FIXED_COLUMNS, SAMPLE_CSV } from "../../../shared/src/table-csv.js";
export const parseCsv = (text) => native("tables.parseCsv", [text]);
export const tablesFromCsv = (text) => native("tables.fromCsv", [text]);
export const tableToCsv = (table) => native("tables.toCsv", [table]);
