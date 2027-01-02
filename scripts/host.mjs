import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const binary = fileURLToPath(
  new URL("../target/release/devils-toys" + (process.platform === "win32" ? ".exe" : ""), import.meta.url)
);
const host = spawn(binary, process.argv.slice(2), {
  stdio: "inherit",
  env: { ...process.env, DEVILS_TABLES_LAUNCHER: "npm" }
});
host.on("error", (error) => {
  console.error(error.code === "ENOENT" ? "Run npm run build first." : error);
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => host.kill(signal));
host.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" || signal === "SIGTERM" ? 0 : 1);
});
