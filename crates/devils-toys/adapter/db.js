import { DatabaseSync } from "./sqlite.js";
export const db = new DatabaseSync();
export const one = (sql, ...parameters) => db.prepare(sql).get(...parameters);
export const all = (sql, ...parameters) => db.prepare(sql).all(...parameters);
