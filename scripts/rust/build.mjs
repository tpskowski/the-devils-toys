// Bundle the trusted syntax helpers at compile time. No node/npm, dynamic
// module loader or executable extension point is shipped with the service.
import { build } from "esbuild";
import { assets } from "./assets.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const outdir = path.resolve(process.argv[2]);
const outputs = {
  parsers: "crates/devils-toys/adapter/parsers.js"
};
// Fail during resolution, even if tree shaking would remove the dependency.
const noZod = {
  name: "native-contracts",
  setup(build) {
    build.onResolve({ filter: /^(zod|zod-to-json-schema)(\/|$)/ }, ({ path, importer }) => {
      throw Error("Rust builds must not import " + path + " from " + importer);
    });
  }
};
const result = await build({
  plugins: [noZod],
  absWorkingDir: root,
  entryPoints: outputs,
  bundle: true,
  format: "iife",
  platform: "browser",
  conditions: ["module"],
  mainFields: ["browser", "module", "main"],
  target: "es2022",
  outdir,
  legalComments: "eof",
  charset: "utf8",
  minifySyntax: true,
  metafile: true,
  // QuickJS has no DOM. Use the bundled entity map in place of the
  // browser implementation which constructs an HTML element.
  alias: {
    "decode-named-character-reference": path.join(root, "node_modules", "decode-named-character-reference", "index.js")
  }
});
for (const [file, output] of Object.entries(result.metafile.outputs)) {
  if (output.imports.length) throw Error(file + " requires runtime imports: " + JSON.stringify(output.imports));
}
// The web client still uses cannon-es for previews. Keep it out of the
// host's QuickJS helpers, including through transitive parser imports.
if (Object.keys(result.metafile.inputs).some((name) => name.split("/").includes("cannon-es")))
  throw Error("The native server cannot bundle cannon-es in its parser adapter.");
const manifest = [
  ...new Set(
    Object.values(result.metafile.outputs).flatMap((output) =>
      Object.entries(output.inputs)
        .filter(([file, contribution]) => contribution.bytesInOutput > 0 && !file.startsWith("node_modules/"))
        .map(([file]) => file)
    )
  )
].sort();
fs.writeFileSync(path.join(outdir, "dependencies.txt"), manifest.join("\n"));

const packages = new Set();
for (const output of Object.values(result.metafile.outputs)) {
  for (const [file, contribution] of Object.entries(output.inputs)) {
    if (!contribution.bytesInOutput || !file.startsWith("node_modules/")) continue;
    const parts = file.split("/");
    const start = parts.lastIndexOf("node_modules") + 1;
    const dir = parts.slice(0, start + (parts[start].startsWith("@") ? 2 : 1)).join("/");
    packages.add(dir);
  }
}
fs.writeFileSync(path.join(outdir, "packages.json"), JSON.stringify([...packages].sort()));
fs.writeFileSync(
  path.join(outdir, "assets.txt"),
  assets(root, ["1", "local"].includes(process.env.DEVILS_TOYS_PACKAGE), {
    includePublishedSchemas: false,
    distribution: process.env.DEVILS_TOYS_PACKAGE === "1"
  }).join("\n")
);
const schemaModule = path.join(outdir, "schema.mjs");
await build({
  absWorkingDir: root,
  entryPoints: ["scripts/rust/schema.ts"],
  outfile: schemaModule,
  plugins: [noZod],
  platform: "node",
  format: "esm",
  bundle: true
});
const { data, resources } = await import(pathToFileURL(schemaModule));
for (const [key, value] of Object.entries(resources)) {
  fs.writeFileSync(path.join(outdir, key), typeof value === "string" ? value : JSON.stringify(value));
}
for (const name of [
  "baseSchema",
  "roomsColumns",
  "privateRollColumns",
  "charactersColumns",
  "wikiFolderColumns",
  "encounterCombatantColumns"
]) {
  fs.writeFileSync(path.join(outdir, name + ".sql"), data[name]);
  delete data[name];
}
fs.writeFileSync(path.join(outdir, "seed.json"), JSON.stringify(data));
