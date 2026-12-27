import { existsSync } from "node:fs";

if (existsSync(new URL("./dist/backup-cli.js", import.meta.url))) {
  await import("./dist/backup-cli.js");
} else {
  const { tsImport } = await import("tsx/esm/api");
  await tsImport("./src/backup-cli.ts", import.meta.url);
}
