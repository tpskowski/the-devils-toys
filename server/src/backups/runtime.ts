import { spawn, spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { projectRoot, projectFile } from "../paths.js";
import { control, data, directory, readJson, sha } from "./files.js";

const dev = fileURLToPath(import.meta.url).endsWith(".ts");
const program = (name: string) =>
  dev
    ? ["--disable-warning=ExperimentalWarning", "--import", "tsx", projectFile("server", "src", name + ".ts")]
    : ["--disable-warning=ExperimentalWarning", projectFile("server", "dist", name + ".js")];
const version = JSON.parse(fs.readFileSync(projectFile("package.json"), "utf8")).version as string;
export function currentBuild() {
  return {
    build: buildId(),
    version,
    runtime: { node: process.versions.node, sqlite: process.versions.sqlite ?? "unknown" }
  };
}
let cachedBuild: string | undefined;
export function buildId() {
  if (cachedBuild) return cachedBuild;
  if (process.env.DEVILS_TOYS_BUILD) return (cachedBuild = process.env.DEVILS_TOYS_BUILD);
  if (!dev) {
    const release = readJson<{ commit?: string }>(projectFile("server/dist/build.json"), {});
    return (cachedBuild = [release.commit, sha(fs.readFileSync(projectFile("server/dist/index.js")))]
      .filter(Boolean)
      .join("/"));
  }
  try {
    return (cachedBuild =
      "dev/" +
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"]
      }).trim());
  } catch {
    return (cachedBuild = "dev/" + version);
  }
}

// A read transaction for each running process. Unlike a PID file, SQLite
// releases it on crashes and sees both containers on the same local volume.
export function serviceLock(root: string, exclusive = false) {
  const lock = new DatabaseSync(path.join(directory(root), "backup-service.sqlite"));
  try {
    lock.exec(exclusive ? "BEGIN EXCLUSIVE" : "PRAGMA busy_timeout=30000; BEGIN; SELECT count(*) FROM sqlite_schema");
    return lock;
  } catch {
    lock.close();
    throw Error("Stop both the game and table editor before replacing server data.");
  }
}
export function jobLock() {
  const lock = new DatabaseSync(path.join(directory(control), "jobs.sqlite"));
  try {
    lock.exec("BEGIN IMMEDIATE");
    return lock;
  } catch {
    lock.close();
    throw Error("Another backup or restore is running.");
  }
}

// These entry points run the same code in development and the production image.
// In particular, the probe imports db.ts only after pointing it at a scratch copy.
export function probe(root: string) {
  const result = spawnSync(process.execPath, program("backup-probe"), {
    cwd: projectRoot,
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
    env: {
      ...process.env,
      DEVILS_TOYS_DATA_DIR: root,
      DEVILS_TOYS_PROBE: "1",
      DEVILS_TOYS_SYSTEM_CATALOG_URL: "",
      DEVILS_TOYS_LOG_LEVEL: "error"
    }
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(
      "Test restore failed. " +
        (result.stdout.trim().slice(-400) || "The application could not load the recovered data.")
    );
}

export function runWorker<T>(args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...program("backup-cli"), ...args], {
      cwd: projectRoot,
      env: { ...process.env, DEVILS_TOYS_DATA_DIR: data },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "",
      error = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (error = (error + chunk).slice(-2048)));
    child.once("error", reject);
    child.once("close", (code) => {
      try {
        if (code !== 0 && !(code === 2 && ["verify", "run-due"].includes(args[0])))
          throw Error(error.trim().split("\n").at(-1) || "The backup worker stopped.");
        resolve(JSON.parse(output));
      } catch (cause) {
        reject(cause);
      }
    });
  });
}
export function startupWorker(command: string) {
  const result = spawnSync(process.execPath, [...program("backup-cli"), command], {
    cwd: projectRoot,
    encoding: "utf8",
    env: { ...process.env, DEVILS_TOYS_DATA_DIR: data }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stderr.trim().split("\n").at(-1) || "Backup maintenance failed.");
}
