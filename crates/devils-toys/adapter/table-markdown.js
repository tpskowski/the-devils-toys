export const tableLines = (table) => native("tables.rows", [table]);
export const serializeTable = (table, level = 3) => native("tables.serialize", [table, level]);
export const spliceTable = (markdown, table) => native("tables.splice", [markdown, table]);
export const appendTable = (markdown, table, level = 3) => native("tables.append", [markdown, table, level]);
export const retargetTableLinks = (markdown, from, to) => native("tables.retarget", [markdown, from, to]);
export const serializeSet = (tables, title) => native("tables.set", [tables, title]);
