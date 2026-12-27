// Only called on the Rust application worker. Arguments to the host are data.
// Large byte slices use typed arrays and never pass through JSON.
globalThis.native = (operation, args = null, bytes) => {
  const result = __call(operation, JSON.stringify(args), bytes);
  if (typeof result !== "string") return result;
  const reply = JSON.parse(result);
  if (reply.error !== undefined) throw Object.assign(new Error(reply.error), { code: reply.code });
  return reply.value;
};
globalThis.process = {
  env: native("config"),
  stdout: { write: (line) => native("log", line) },
  stderr: { write: (line) => native("log", line) },
  cwd: () => "/app"
};
globalThis.console = Object.fromEntries(
  ["debug", "info", "log", "warn", "error"].map((level) => [level, (...args) => native("log", args.join(" "))])
);
globalThis.global = globalThis;
globalThis.structuredClone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
globalThis.TextEncoder = class {
  encode(s = "") {
    return native("encode", ["utf8", String(s)]);
  }
};
globalThis.TextDecoder = class {
  constructor(encoding, options) {
    this.encoding = encoding || "utf8";
    this.fatal = !!options?.fatal;
  }
  decode(data) {
    return native("decode", [this.encoding, this.fatal], data instanceof Uint8Array ? data : new Uint8Array(data));
  }
};
globalThis.Buffer = class Buffer extends Uint8Array {
  static from(value, encoding = "utf8") {
    if (typeof value === "string") value = native("encode", [encoding, value]);
    return Object.setPrototypeOf(value instanceof Uint8Array ? value : new Uint8Array(value), Buffer.prototype);
  }
  static concat(parts) {
    const buf = Buffer.alloc(parts.reduce((n, p) => n + p.length, 0));
    let pos = 0;
    for (const part of parts) {
      buf.set(part, pos);
      pos += part.length;
    }
    return buf;
  }
  static isBuffer(data) {
    return data instanceof Buffer;
  }
  static alloc(length) {
    return new Buffer(length);
  }
  static byteLength(value) {
    return Buffer.from(value).length;
  }
  toString(encoding = "utf8", start = 0, end = this.length) {
    return native("decode", [encoding, false], this.subarray(start, end));
  }
  get view() {
    return new DataView(this.buffer, this.byteOffset, this.byteLength);
  }
  readUInt16BE(offset = 0) {
    return this.view.getUint16(offset);
  }
  readUInt32BE(offset = 0) {
    return this.view.getUint32(offset);
  }
  readUInt16LE(offset = 0) {
    return this.view.getUint16(offset, true);
  }
  readUInt32LE(offset = 0) {
    return this.view.getUint32(offset, true);
  }
  equals(other) {
    return this.length === other.length && this.every((v, i) => v === other[i]);
  }
};
globalThis.URL = class {
  constructor(url, base) {
    Object.assign(this, native("url", [String(url), base ? String(base) : null]));
  }
  toString() {
    return this.href;
  }
};
const timers = new Map();
let seq = 0;
globalThis.setTimeout = (fn, ms, ...args) => {
  const id = ++seq;
  timers.set(id, () => fn(...args));
  native("timer", [id, ms]);
  return {
    id,
    unref() {
      return this;
    }
  };
};
globalThis.clearTimeout = (t) => timers.delete(t?.id);
globalThis.fireTimer = async (id) => {
  const run = timers.get(id);
  timers.delete(id);
  await run?.();
  return "{}";
};

// Rust drains every runnable promise on this thread before changing the
// active request. The only promises allowed to outlive a turn are jobs
// registered here. They carry no JavaScript references across threads.
const active = new Map();
let current;
function enter(scope) {
  current = scope;
  globalThis.requestLocals = scope?.locals;
}
globalThis.deferWork = (kind, args) =>
  new Promise((resolve, reject) => {
    if (!current) throw new Error("Background work needs an active request");
    const job = ++current.sequence;
    native("defer", [job, kind, args]);
    current.jobs.set(job, { resolve, reject });
  });
globalThis.beginRequest = (id, req) => {
  const scope = { jobs: new Map(), locals: new Map(), sequence: 0 };
  active.set(id, scope);
  enter(scope);
  scope.promise = globalThis.invoke(req);
  return scope.promise;
};
globalThis.resumeRequest = (id, job, error, value) => {
  const scope = active.get(id);
  enter(scope);
  const waiting = scope.jobs.get(job);
  scope.jobs.delete(job);
  if (error != null) waiting.reject(new Error(error));
  else waiting.resolve(value);
  return scope.promise;
};
globalThis.leaveRequest = (id, done) => {
  enter(undefined);
  if (done) active.delete(id);
};
