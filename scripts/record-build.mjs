import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

let commit;
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
} catch {
  // A container build may have no checkout. The server bundle digest is always recorded.
}
writeFileSync(new URL("../server/dist/build.json", import.meta.url), JSON.stringify({ commit }));
