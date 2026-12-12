import { themeSample } from "@devils-toys/shared";
import fs from "node:fs";
import path from "node:path";
import { zipSync } from "fflate";
import { zodToJsonSchema } from "zod-to-json-schema";
import { manifestSchema, listingSchema } from "./theme-manifest.js";
import { readThemeBundle, themeLimit } from "./theme-bundle.js";
import { themeHooks } from "./theme-hooks.js";
import { projectFile } from "./paths.js";

const [command, arg, out] = process.argv.slice(2);
function build(input: string) {
  const root = projectFile(input);
  if (fs.lstatSync(root).isSymbolicLink()) throw new Error("Theme paths cannot be symlinks.");
  if (fs.statSync(root).isFile()) {
    if (fs.statSync(root).size > themeLimit) throw new Error("ZIP exceeds 8 MiB.");
    return fs.readFileSync(root);
  }
  const files: Record<string, Uint8Array> = Object.create(null);
  let total = 0;
  function visit(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(file);
        continue;
      }
      if (!entry.isFile()) throw new Error("No links or special files: " + file);
      const size = fs.statSync(file).size;
      if (size > 4 * 1024 * 1024 || (total += size) > 20 * 1024 * 1024 || Object.keys(files).length >= 128)
        throw new Error("Theme exceeds file or size limits.");
      files[path.relative(root, file).split(path.sep).join("/")] = fs.readFileSync(file);
    }
  }
  visit(root);
  return Buffer.from(zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) }));
}
async function main() {
  if (command === "schema") {
    for (const [file, schema] of [
      ["theme", manifestSchema],
      ["theme-listing", listingSchema]
    ] as const)
      fs.writeFileSync(
        projectFile("schema", file + ".schema.json"),
        JSON.stringify(
          {
            ...zodToJsonSchema(schema, { $refStrategy: "none" }),
            ...(file === "theme" ? { anyOf: [{ required: ["room"] }, { required: ["dice"] }] } : {})
          },
          null,
          2
        ) + "\n"
      );
    console.log(Object.keys(themeHooks).join(", "));
    return;
  }
  if (!arg) throw new Error("Provide a theme directory or .devilstheme.zip file.");
  const bytes = build(arg);
  const { theme, assets } = await readThemeBundle(bytes);
  console.log(theme.name, theme.design!.version, "SHA-256", theme.design!.hash);
  if (command === "preview") {
    let html = themeSample(theme, { variant: out });
    for (const asset of assets) {
      const ref = "/api/theme-assets/" + asset.hash;
      const count = html.split(ref).length - 1;
      if (!count) continue;
      if (html.length + count * asset.bytes.length * 1.34 > 40 * 1024 * 1024)
        throw new Error("Inline preview exceeds 40 MiB.");
      html = html.replaceAll(ref, "data:" + asset.mime + ";base64," + asset.bytes.toString("base64"));
    }
    const dest = projectFile(arg) + ".preview.html";
    if (fs.existsSync(dest) && fs.lstatSync(dest).isSymbolicLink()) throw new Error("Preview output cannot be a link.");
    fs.writeFileSync(dest, html);
    console.log(dest);
  }
  if (command === "bundle") {
    const dest = out ? projectFile(out) : projectFile(arg) + ".devilstheme.zip";
    if (fs.existsSync(dest) && fs.lstatSync(dest).isSymbolicLink()) throw new Error("Output cannot be a symlink.");
    if (!dest.endsWith(".devilstheme.zip") || dest === projectFile(arg))
      throw new Error("Choose a separate .devilstheme.zip output.");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes);
    console.log(dest);
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
