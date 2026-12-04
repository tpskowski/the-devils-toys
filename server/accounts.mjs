import { existsSync } from "node:fs";

if (existsSync(new URL("./dist/accounts-cli.js", import.meta.url))) {
  await import("./dist/accounts-cli.js");
} else {
  // A development checkout can run the accounts tools before its first build.
  const { tsImport } = await import("tsx/esm/api");
  await tsImport("./src/accounts-cli.ts", import.meta.url);
}
