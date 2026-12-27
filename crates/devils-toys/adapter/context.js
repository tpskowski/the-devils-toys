// A pending request only runs again when the Rust scheduler re-enters it.
// Locals belong to the request, so an interleaved player cannot inherit a
// preview, an admin session or a partially prepared throw from another tab.
export class AsyncLocalStorage {
  getStore() {
    return globalThis.requestLocals?.get(this);
  }
  run(store, fn, ...args) {
    const locals = globalThis.requestLocals ?? new Map();
    const saved = locals.get(this);
    locals.set(this, store);
    let pending;
    try {
      const value = fn(...args);
      if (value instanceof Promise) {
        pending = value.finally(() => {
          locals.set(this, saved);
        });
        return pending;
      }
      return value;
    } finally {
      if (!pending) locals.set(this, saved);
    }
  }
}
