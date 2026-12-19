import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Git sends one line per ref. Deletions have no tree to check.
const checked = new Set();
for (const line of readFileSync(0, "utf8").trim().split(/\r?\n/)) {
  const [, sha, ref] = line.split(" ");
  if (!ref?.startsWith("refs/heads/") || /^0+$/.test(sha) || checked.has(sha)) continue;
  checked.add(sha);
  console.log(`Checking formatting for ${ref} (${sha.slice(0, 8)})`);
  const dir = mkdtempSync(join(tmpdir(), "devils-toys-format-"));
  try {
    // A private index keeps staged and unstaged changes out of the snapshot.
    const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
    const cwd = join(dir, "tree");
    execFileSync("git", ["read-tree", sha], { env });
    execFileSync("git", ["checkout-index", "--all", `--prefix=${cwd}/`], { env });
    const prettier = createRequire(import.meta.url).resolve("prettier/bin/prettier.cjs");
    execFileSync(process.execPath, [prettier, "--check", "."], { cwd, stdio: "inherit" });
  } catch (error) {
    console.error(error.message);
    console.error("Push stopped. Run npm run format:check and commit any fixes before retrying.");
    process.exitCode = 1;
    break;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
