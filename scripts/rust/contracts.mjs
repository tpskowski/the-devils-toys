// cargo does not need a built application to regenerate the client declarations.
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { format, resolveConfig } from "prettier";

const file = "shared/src/wire.ts";
const result = spawnSync("cargo", ["run", "--locked", "--quiet", "--package", "devils-contracts"], {
  stdio: ["ignore", "pipe", "inherit"],
  encoding: "utf8"
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const source = await format(result.stdout, { ...(await resolveConfig(file)), filepath: file });
if (process.argv.includes("--write")) await writeFile(file, source);
else if ((await readFile(file, "utf8")) !== source)
  throw Error(`${file} differs from Rust. Run npm run rust:contracts -- --write.`);
console.log(
  `Verified ${(source.match(/^export (type|const|function) /gm) ?? []).length} generated browser declarations.`
);
