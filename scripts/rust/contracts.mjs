// Verify or regenerate the browser types and public draft-07 files from Rust.
// This command needs neither the Node server nor a built client.
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { format, resolveConfig } from "prettier";

function generate(...args) {
  return execFileSync("cargo", ["run", "--locked", "--quiet", "--package", "devils-contracts", "--", ...args], {
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024
  });
}
async function check(file, source) {
  if (process.argv.includes("--write")) await writeFile(file, source);
  else if ((await readFile(file, "utf8")) !== source)
    throw Error(`${file} differs from Rust. Run npm run rust:contracts -- --write.`);
}
const file = "shared/src/wire.ts";
const source = await format(generate(), { ...(await resolveConfig(file)), filepath: file });
await check(file, source);
const schemas = JSON.parse(generate("--schemas"));
for (const [name, schema] of Object.entries(schemas))
  await check("schema/" + name, JSON.stringify(schema, null, 2) + "\n");
console.log(
  `Verified ${(source.match(/^export (type|const|function) /gm) ?? []).length} generated browser declarations and ${Object.keys(schemas).length} public schemas.`
);
