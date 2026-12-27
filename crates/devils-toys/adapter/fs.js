const stat = (path, follow = true) => {
  const data = native("stat", [path, follow]);
  return {
    ...data,
    isDirectory: () => data.kind === "dir",
    isFile: () => data.kind === "file",
    isSymbolicLink: () => data.kind === "link"
  };
};
function existsSync(path) {
  try {
    return native("exists", String(path));
  } catch {
    return false;
  }
}
export { existsSync };
const fs = {
  existsSync,
  statSync: stat,
  lstatSync: (path) => stat(path, false),
  mkdirSync: (path, opts) => native("mkdir", [path, !!opts?.recursive]),
  mkdtempSync: (prefix) => native("mkdirTemp", prefix),
  readdirSync: (path, opts) => {
    const names = native("readdir", path);
    return opts?.withFileTypes ? names.map((name) => ({ name, ...stat(path + "/" + name, false) })) : names;
  },
  readFileSync: (path, encoding) => (encoding ? native("text", path) : Buffer.from(native("read", path))),
  writeFileSync: (path, value, opts) => native("write", [path, opts?.flag ?? "w"], Buffer.from(value)),
  appendFileSync: (path, value) => native("write", [path, "a"], Buffer.from(value)),
  renameSync: (from, to) => native("rename", [from, to]),
  copyFileSync: (from, to, flags) => native("copy", [from, to, flags]),
  linkSync: (from, to) => native("link", [from, to]),
  rmSync: (path, opts) => native("remove", [path, opts?.recursive ?? false, opts?.force ?? false]),
  openSync: (path, mode) => {
    if (mode !== "r") throw new Error("Read-only file");
    stat(path);
    return path;
  },
  readSync: (path, buf, offset, length, position) => {
    const bytes = native("slice", [path, position, length]);
    buf.set(bytes, offset);
    return bytes.length;
  },
  closeSync: () => {},
  constants: { COPYFILE_EXCL: 1 }
};
export default fs;
