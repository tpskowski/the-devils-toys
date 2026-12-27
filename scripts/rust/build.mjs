// Bundle the trusted migration adapters at compile time. No node/npm, dynamic
// module loader or executable extension point is shipped with the service.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import fs from "node:fs";
const root = fileURLToPath(new URL("../../", import.meta.url));
const outdir = path.resolve(process.argv[2]);
const adapter = path.join(root, "crates/devils-toys/adapter");
const outputs = {
  game: "crates/devils-toys/adapter/game.js",
  validators: "crates/devils-toys/adapter/validators.js",
  physics: "crates/devils-toys/adapter/physics.js"
};
const shims = new Map(
  Object.entries({
    "node:fs": "fs",
    "node:path": "path",
    "node:sqlite": "sqlite",
    "node:crypto": "crypto",
    "node:async_hooks": "context",
    "node:http": "server",
    "node:util": "equality",
    "node:zlib": "gzip",
    "cookie-parser": "cookie",
    express: "router",
    multer: "upload",
    bcryptjs: "bcrypt",
    sharp: "image"
  })
);
const replacements = new Set([
  "paths",
  "realtime",
  "native-campaign",
  "zip-safety",
  "zip-memory",
  "dice-worker",
  "dice",
  "download",
  "system-tar",
  "logger",
  "mp3-metadata",
  "file-digest",
  "db"
]);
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
  plugins: [
    {
      name: "native",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: request, importer }) => {
          if (
            importer.startsWith(path.join(root, "shared", "src") + path.sep) &&
            ["./table-csv.js", "./table-markdown.js", "./roll-tables.js", "./character-warnings.js"].includes(request)
          ) {
            return { path: path.join(adapter, path.basename(request)) };
          }
          const shim = shims.get(request);
          if (shim) return { path: path.join(adapter, shim + ".js") };
          if (request === "decode-named-character-reference") {
            return { path: path.join(root, "node_modules", request, "index.js") };
          }
          if (
            importer.startsWith(path.join(root, "server", "src") + path.sep) &&
            request.startsWith("./") &&
            replacements.has(request.slice(2, -3))
          ) {
            return { path: path.join(adapter, path.basename(request)) };
          }
        });
      }
    }
  ]
});
const manifest = Object.keys(result.metafile.inputs).filter((file) => !file.startsWith("node_modules/"));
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
