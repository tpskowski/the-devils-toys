// Only embed application files, the repository tables explicitly listed
// in their registry, and assets produced by Vite. Avoid walking the workspace
// and do not follow symlinks, including in the parent directory chain.
import fs from "node:fs";
import path from "node:path";

export function assets(root, requireClients = false) {
  const files = new Set();
  function resolve(name, directory = false) {
    let file = root;
    for (const part of name.split("/")) {
      if (!part || part === "." || part === ".." || /[\\:\0\r\n]/.test(part)) throw Error("Invalid asset path " + name);
      file = path.join(file, part);
      if (fs.lstatSync(file).isSymbolicLink()) throw Error("Refusing to bundle a symlink at " + file);
    }
    if (!(directory ? fs.statSync(file).isDirectory() : fs.statSync(file).isFile()))
      throw Error("Unexpected file type for " + name);
    return file;
  }
  function json(name) {
    return JSON.parse(fs.readFileSync(resolve(name), "utf8"));
  }
  function add(name) {
    resolve(name);
    files.add(name);
  }
  for (const name of [
    "credits.md",
    "devils-tables.md",
    "NOTICE.md",
    "changelog.md",
    "schema/devilsystem-1.schema.json",
    "schema/devilsystem-2.schema.json",
    "schema/theme-listing.schema.json",
    "schema/theme.schema.json"
  ])
    add(name);
  for (const section of ["", "/gm", "/admin", "/images"]) {
    const dir = "docs/guide" + section;
    const allowed = section === "/images" ? /^[a-zA-Z0-9_-]+\.png$/ : /^[a-zA-Z0-9_-]+\.md$/;
    for (const f of fs.readdirSync(resolve(dir, true))) if (allowed.test(f)) add(dir + "/" + f);
    if (section !== "/images") add(dir + "/README.md");
  }
  const sets = "raw/tables/repository-sets.json";
  add(sets);
  for (const { file } of json(sets).sets) {
    if (!/^[a-zA-Z0-9_-]+\.json$/.test(file)) throw Error("Invalid repository table filename");
    add("raw/tables/" + file);
  }
  for (const app of ["client", "tables-client"]) {
    const prefix = app + "/dist/";
    const manifest = prefix + ".vite/manifest.json";
    if (!fs.existsSync(path.join(root, manifest))) {
      if (requireClients) throw Error("Build " + app + " with npm before packaging.");
      continue;
    }
    const entries = Object.values(json(manifest));
    if (!entries.some((entry) => entry.isEntry && entry.src === "index.html"))
      throw Error("Missing " + app + " entry point.");
    add(prefix + "index.html");
    add(prefix + "favicon.svg");
    for (const entry of entries) {
      for (const file of [entry.file, ...(entry.assets || []), ...(entry.css || [])]) {
        if (!/^assets\/[A-Za-z0-9_.-]+-[a-zA-Z0-9_-]{8}\.(?:js|css|woff2?|webp|mp3|wasm|png|svg)$/.test(file))
          throw Error("Unexpected Vite asset " + file);
        add(prefix + file);
      }
    }
  }
  return [...files].sort();
}
