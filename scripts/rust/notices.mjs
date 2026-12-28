// Collect notices at build time from the locked dependency graph and
// actual application bundles. Never scan an operator's installed content.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const read = (f) => fs.readFileSync(f, "utf8").replaceAll("\r\n", "\n").trim();
const files = (directory, extra = []) => {
  const all = fs.readdirSync(directory).filter((file) => /^(?:licen[cs]e|copying|notice)(?:[-_.]|$)/i.test(file));
  return [...all, ...extra]
    .sort()
    .map((f) => path.join(directory, f))
    .filter((f) => fs.statSync(f).isFile())
    .map(read);
};
const rustc = (...args) => execFileSync("rustc", args, { encoding: "utf8" }).trim();
const rustDocs = path.join(rustc("--print", "sysroot"), "share", "doc", "rust");
const metadata = (target, feature) =>
  JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--locked",
        "--format-version",
        "1",
        "--filter-platform",
        target,
        ...(feature ? ["--features", feature] : [])
      ],
      { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }
    )
  );
function dependencies(graph, name) {
  const packages = new Map(graph.packages.map((p) => [p.id, p]));
  const nodes = new Map(graph.resolve.nodes.map((n) => [n.id, n.deps]));
  const seen = new Set();
  function visit(id) {
    if (seen.has(id)) return;
    seen.add(id);
    for (const { pkg, dep_kinds } of nodes.get(id) || []) if (dep_kinds.some((k) => k.kind !== "dev")) visit(pkg);
  }
  visit(graph.packages.find((p) => !p.source && p.name === name).id);
  return [...seen].map((id) => packages.get(id)).filter((p) => p.source);
}

export function notices(adapters, wasm, target) {
  const host = rustc("-vV").match(/^host: (\S+)/m)[1];
  const deps = dependencies(metadata(target ?? host), "devils-toys");
  if (wasm) deps.push(...dependencies(metadata("wasm32-unknown-unknown", "devils-tables/browser"), "devils-tables"));
  const entries = new Map(),
    bodies = new Map();
  function include(name, terms, licenses) {
    const key = name + " (" + terms + ")";
    const index = entries.get(key) ?? new Set();
    for (const text of licenses.filter(Boolean)) {
      if (!bodies.has(text)) bodies.set(text, bodies.size + 1);
      index.add(bodies.get(text));
    }
    entries.set(key, index);
  }
  const apache = read(path.join(rustDocs, "licenses/Apache-2.0.txt"));
  include("Rust standard library", "MIT OR Apache-2.0", [apache, read(path.join(rustDocs, "licenses/MIT.txt"))]);
  const tray = "crates/devils-toys/src/physics/tray/";
  include("Native dice tray adapted from cannon-es 0.20.0", "MIT", [read(tray + "CANNON-LICENSE")]);
  include("Launch angle math adapted from fdlibm and libm 0.2.16", "see notices", [read(tray + "FDLIBM-LICENSE")]);
  for (const pkg of new Map(deps.map((p) => [p.id, p])).values()) {
    const root = path.dirname(pkg.manifest_path);
    const texts = files(root);
    if (!texts.length) {
      if (pkg.name.startsWith("rquickjs-")) {
        const main = deps.find((d) => d.name === "rquickjs" && d.version === pkg.version);
        texts.push(read(path.join(path.dirname(main.manifest_path), "LICENSE")));
      } else if (["ts-rs", "ts-rs-macros"].includes(pkg.name) && pkg.version === "12.0.1") {
        // Workspace licence at upstream revision 7182ad8289596097235406b715fa04506443b4ad.
        texts.push(read("scripts/rust/licenses/ts-rs.LICENSE"));
      } else if (
        pkg.repository === "https://github.com/Serial-ATA/lofty-rs" &&
        ["lofty@0.26.0", "lofty_attr@0.14.0", "ogg_pager@0.8.0"].includes(pkg.name + "@" + pkg.version)
      ) {
        // Each crate's published .cargo_vcs_info.json points to the same
        // workspace LICENSE-MIT at bdd04c1, 2e7481b and 0c9c822 respectively.
        texts.push(read("scripts/rust/licenses/lofty-rs.LICENSE-MIT"), apache);
      } else throw Error("Missing Cargo notices for " + pkg.name + " " + pkg.version);
    }
    include("cargo " + pkg.name + " " + pkg.version, pkg.license, texts);
    if (pkg.name === "rquickjs-sys") include("QuickJS-NG", "MIT", [read(path.join(root, "quickjs/LICENSE"))]);
    if (pkg.name === "ring")
      include("ring embedded libraries", "see individual notices", [
        ...files(path.join(root, "third_party/fiat")),
        ...files(path.join(root, "src/polyfill/once_cell"))
      ]);
  }
  include("SQLite", "public domain", ["SQLite is dedicated to the public domain. https://sqlite.org/copyright.html"]);
  for (const app of ["client", "tables-client"]) {
    for (const { name, version, identifier, text } of JSON.parse(read(app + "/dist/.vite/licenses.json"))) {
      include("npm " + name + " " + version, identifier, [text]);
    }
  }
  for (const dir of new Set([
    ...adapters,
    ...[
      "@fontsource-variable/bricolage-grotesque",
      "@fontsource/inter",
      "@fontsource/great-vibes",
      "@fontsource/dm-mono",
      "@fontsource/unbounded"
    ].map((n) => "node_modules/" + n)
  ])) {
    const pkg = JSON.parse(read(path.join(dir, "package.json")));
    include("npm " + pkg.name + " " + pkg.version, pkg.license, files(dir));
  }
  for (const name of [
    "client/src/assets/alegreya/OFL.txt",
    "client/src/assets/mara-voss/LICENSE-CC0",
    "artifacts/dice-textures/chinese-cigarettes/numerals.OFL.txt"
  ])
    include(name, "see notice", [read(name)]);
  const missing = [...entries].filter(([, ids]) => !ids.size);
  if (missing.length) throw Error("Missing notices for " + missing.map(([k]) => k).join(", "));
  const lines = [
    "Third-party software and assets",
    "See NOTICE.md for project credits and additional terms.",
    "Includes build dependencies. Bracketed numbers refer to the full texts below.",
    ""
  ];
  for (const [key, ids] of [...entries].sort(([a], [b]) => a.localeCompare(b, "en")))
    lines.push(key + " [" + [...ids].join(", ") + "]");
  for (const [body, n] of bodies) lines.push("", "=".repeat(70), "[" + n + "]", "", body);
  return {
    "THIRD-PARTY.txt": lines.join("\n") + "\n",
    "rust/COPYRIGHT-library.html": read(path.join(rustDocs, "COPYRIGHT-library.html"))
  };
}
