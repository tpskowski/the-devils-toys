// There is only one request at a time in this interpreter. Scope must be
// restored even when an authentication or roll handler throws.
export class AsyncLocalStorage {
  getStore() {
    return this.store;
  }
  run(store, fn, ...args) {
    const saved = this.store;
    this.store = store;
    let pending;
    try {
      const value = fn(...args);
      if (value instanceof Promise) {
        pending = value.finally(() => {
          this.store = saved;
        });
        return pending;
      }
      return value;
    } finally {
      if (!pending) this.store = saved;
    }
  }
}
