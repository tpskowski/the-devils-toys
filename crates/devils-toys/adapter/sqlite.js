// One persistent, statement-cached rusqlite connection per database.
export class DatabaseSync {
  constructor() {
    this.id = 0;
  }
  get isTransaction() {
    return native("sql.transaction", this.id);
  }
  exec(sql) {
    return native("sql.exec", [this.id, sql]);
  }
  prepare(sql) {
    const perform = (method, params) => {
      const bind = params.map((p) => (p instanceof Uint8Array ? { bytes: Buffer.from(p).toString("base64") } : p));
      const result = native(method, [this.id, sql, bind]);
      if (method === "sql.run") return result;
      for (const row of result)
        for (const k in row) if (row[k]?.bytes !== undefined) row[k] = Buffer.from(row[k].bytes, "base64");
      return method === "sql.get" ? result[0] : result;
    };
    return {
      iterate: function* (...params) {
        let offset = 0;
        for (;;) {
          const page = native("sql.all", [this.id, sql + " LIMIT 500 OFFSET ?", [...params, offset]]);
          yield* page;
          if (page.length < 500) break;
          offset += page.length;
        }
      }.bind(this),
      run: (...values) => perform("sql.run", values),
      get: (...values) => perform("sql.get", values),
      all: (...values) => perform("sql.all", values)
    };
  }
}
