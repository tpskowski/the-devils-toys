// Work with slash-separated virtual paths. Rust resolves them inside the
// immutable application tree or the explicit data directory.
function normalize(input) {
  const parts = [];
  for (const part of input.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length) parts.pop();
      else if (!input.startsWith("/")) parts.push("..");
    } else parts.push(part);
  }
  return (input.startsWith("/") ? "/" : "") + parts.join("/") || ".";
}
const join = (...parts) => normalize(parts.join("/"));
const resolve = (...parts) =>
  normalize(parts.reduce((root, item) => (item.startsWith("/") ? item : root + "/" + item), "/app"));
const basename = (file, suffix) => {
  const name = file.replace(/\/+$/, "").split("/").at(-1);
  return suffix && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
};
const dirname = (file) => {
  const pos = file.lastIndexOf("/");
  return pos === 0 ? "/" : pos < 0 ? "." : file.slice(0, pos);
};
const extname = (file) => {
  const name = basename(file);
  const pos = name.lastIndexOf(".");
  return pos > 0 ? name.slice(pos) : "";
};
const relative = (root, file) => {
  const a = resolve(root).split("/"),
    b = resolve(file).split("/");
  while (a.length && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  return [...a.map(() => ".."), ...b].join("/");
};
const path = {
  normalize,
  join,
  resolve,
  basename,
  dirname,
  extname,
  relative,
  sep: "/",
  isAbsolute: (s) => s.startsWith("/")
};
export default path;
