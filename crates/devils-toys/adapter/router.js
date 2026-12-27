// Compile only the registrar surface used by the retained server modules.
// Rust owns method/path matching, streaming and socket lifetimes.
import path from "./path.js";
const pass = (_req, _res, next) => next();
const routes = [];
class Router {
  constructor() {
    this.layers = [];
  }
  use(...args) {
    const prefix = typeof args[0] === "string" ? args.shift() : "";
    for (const value of args) this.layers.push({ prefix, value });
  }
  disable() {}
  listen() {
    this.compile("");
  }
  compile(mount, outer = [], onError = []) {
    const handlers = outer.slice();
    const errors = [...this.layers.flatMap((l) => (l.value?.length === 4 ? [l.value] : [])), ...onError];
    for (const layer of this.layers) {
      if (layer.value instanceof Router) layer.value.compile(mount + layer.prefix, handlers, errors);
      else if (layer.value) {
        if (layer.value.length !== 4) handlers.push(layer);
      } else {
        const { method, pattern, chain } = layer;
        if (pattern === "/{*splat}") continue;
        const steps = [...handlers.filter((h) => pattern.startsWith(h.prefix)).map((h) => h.value), ...chain];
        const upload = steps.find((f) => f.upload)?.upload;
        routes.push({ method, path: (mount + pattern).replace(/\/$/, ""), steps, errors, upload });
      }
    }
  }
}
for (const method of ["get", "post", "patch", "put", "delete", "head"]) {
  Router.prototype[method] = function (pattern, ...chain) {
    for (const name of [pattern].flat())
      this.layers.push({ method: method.toUpperCase(), pattern: name, chain: chain.flat() });
    return this;
  };
}
const express = () => new Router();
express.Router = express;
express.json = express.static = () => pass;
export default express;
globalThis.routeManifest = () => JSON.stringify(routes.map(({ method, path, upload }) => ({ method, path, upload })));
class Response {
  constructor() {
    this.output = { status: 200, headers: {} };
  }
  status(code) {
    this.output.status = code;
    return this;
  }
  setHeader(name, value) {
    this.output.headers[name.toLowerCase()] = String(value);
    return this;
  }
  set(name, value) {
    if (typeof name === "object") {
      for (const [key, item] of Object.entries(name)) this.setHeader(key, item);
      return this;
    }
    return this.setHeader(name, value);
  }
  type(mime) {
    return this.setHeader("content-type", mime);
  }
  attachment(filename) {
    // Filenames may include non-ASCII room names. Preserve both parameters.
    const safe = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return this.setHeader(
      "content-disposition",
      'attachment; filename="' +
        safe +
        '"' +
        (safe === filename ? "" : "; filename*=UTF-8''" + encodeURIComponent(filename))
    );
  }
  end() {
    this.headersSent = true;
    return this;
  }
  send(value) {
    if (value instanceof Uint8Array) this.output.bytes = Buffer.from(value).toString("base64");
    else if (typeof value === "string") this.output.body = value;
    else if (value !== undefined) return this.json(value);
    return this.end();
  }
  json(value) {
    this.type("application/json; charset=utf-8");
    this.output.body = JSON.stringify(value);
    return this.end();
  }
  sendStatus(code) {
    return this.status(code).end();
  }
  redirect(code, target) {
    return this.status(code).set("location", target).end();
  }
  sendFile(file, options, callback) {
    if (options?.root && (file.split("/").includes("..") || file.startsWith("/"))) throw new Error("Invalid file path");
    const name = options?.root ? path.join(options.root, file) : file;
    if (callback && !native("exists", name)) return callback(new Error("Missing file"));
    this.output.file = name;
    return this.end();
  }
  cookie(name, value, { expires }) {
    return this.set(
      "set-cookie",
      name + "=" + value + "; Path=/; Expires=" + expires.toUTCString() + "; HttpOnly; SameSite=Strict"
    );
  }
  clearCookie(name) {
    return this.set("set-cookie", name + "=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  }
}
globalThis.invoke = async (req) => {
  let route = routes[req.route];
  const res = new Response();
  req.query = Object.assign(Object.create(null), req.query);
  req.originalUrl = req.url;
  req.cookies = { devils_session: req.session };
  if (req.payload !== undefined) req.body = JSON.parse(req.payload);
  const dispatch = async (index, error, errorIndex = 0) => {
    const fn = error ? route.errors[errorIndex] : route.steps[index];
    if (!fn) {
      if (error) throw error;
      return;
    }
    let next;
    const advance = (cause) => {
      if (cause === "route") {
        const after = routes.find(
          (entry, i) => i > req.route && entry.method === route.method && entry.path === route.path
        );
        if (!after) throw new Error("Missing continuation");
        route = after;
        return (next = dispatch(0));
      }
      return (next = dispatch(index + 1, cause, error ? errorIndex + 1 : 0));
    };
    try {
      const result = error ? fn(error, req, res, advance) : fn(req, res, advance);
      await result;
      if (next && result !== next) await next;
    } catch (cause) {
      if (error || next) throw cause;
      await dispatch(index + 1, cause);
    }
  };
  await dispatch(0);
  return JSON.stringify(res.output);
};
export { express as Router };
