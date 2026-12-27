// Bundle the trusted syntax and dice helpers at compile time. No node/npm, dynamic
// module loader or executable extension point is shipped with the service.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const outdir = path.resolve(process.argv[2]);
const outputs = {
  parsers: "crates/devils-toys/adapter/parsers.js",
  physics: "crates/devils-toys/adapter/physics.js"
};
const result = await build({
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

const schemaModule = path.join(outdir, "schema.mjs");
await build({
  absWorkingDir: root,
  entryPoints: ["scripts/rust/schema.ts"],
  outfile: schemaModule,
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
  "charactersColumns",
  "wikiFolderColumns",
  "encounterCombatantColumns"
]) {
  fs.writeFileSync(path.join(outdir, name + ".sql"), data[name]);
  delete data[name];
}
fs.writeFileSync(path.join(outdir, "seed.json"), JSON.stringify(data));
