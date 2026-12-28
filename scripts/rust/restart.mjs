// Start another process on an isolated, existing harness directory. Avoid
// inheriting the developer's real data path, catalogue or remote tokens.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { tmpdir } from "node:os";

// Run both services over the same disposable data. A caller may reuse only
// a stopped copy after this function returns, including on partial startup.
async function address(dataDir) {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return { dataDir, port, base: "http://127.0.0.1:" + port };
}
export async function withHosts(dataDir, binary, fn) {
  const game = await address(dataDir);
  let editor;
  do editor = await address(dataDir);
  while (editor.port === game.port);
  const options = {
    cwd: process.env.DEVILS_TEST_REFERENCE_ROOT || process.cwd(),
    probeInterval: 150,
    env: { DEVILS_TOYS_THEME_CATALOG_URL: "", DEVILS_TABLES_PORT: String(editor.port) }
  };
  const primary = await host(game, binary, options);
  try {
    const second = await host(editor, binary, { ...options, tables: true });
    try {
      await fn(game.base, editor.base);
    } finally {
      await second.stop();
    }
  } finally {
    await primary.stop();
  }
}

export async function host(
  { dataDir, port, base },
  executable,
  { env = {}, tables = false, cwd = process.cwd(), probeInterval = 30, runner } = {}
) {
  const rel = path.relative(tmpdir(), path.resolve(dataDir));
  assert.match(rel, /^devils-[^/\\]+$/, "Require a private, throwaway rehearsal directory.");
  if (process.env.DEVILS_TEST_COVERAGE_DIR) (await import("./coverage.mjs")).observeOrigin(base, executable, tables);
  const entry = tables ? "tables-server" : "index";
  const args = executable ? [tables ? "tables" : "serve"] : [path.resolve(cwd, "server", "dist", entry + ".js")];
  const command = executable && runner ? runner : executable || process.execPath;
  const child = spawn(command, executable && runner ? [executable, ...args] : args, {
    cwd: executable ? dataDir : cwd,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("DEVILS_"))),
      ...env,
      HOST: "127.0.0.1",
      [tables ? "DEVILS_TABLES_PORT" : "PORT"]: String(port),
      DEVILS_TOYS_SYSTEM_CATALOG_URL: "",
      DEVILS_TOYS_DATA_DIR: dataDir,
      ...(executable ? { PATH: path.join(dataDir, "empty-path") } : {})
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (v) => (output = (output + v).slice(-6000)));
  let waiting = 0;
  let pending = "";
  if (env.DEVILS_TOYS_QUEUE_STATS === "1")
    child.stderr.on("data", (chunk) => {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop().slice(-128);
      for (const line of lines) {
        const match = /^devils_queue_peak=(\d+)\r?$/.exec(line);
        if (match) waiting = Math.max(waiting, Number(match[1]));
      }
    });
  const closed = once(child, "close");
  const stop = async (signal = "SIGTERM") => {
    if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    try {
      return await closed;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    await once(child, "spawn");
    for (let i = 0; i < 240 && child.exitCode === null && child.signalCode === null; i++) {
      try {
        const res = await fetch(base + "/api/status", { signal: AbortSignal.timeout(1500) });
        await res.arrayBuffer();
        if (res.ok) return { child, stop, output: () => output, maxWaitingTasks: () => waiting };
      } catch {}
      await delay(probeInterval);
    }
    throw new Error("Rehearsal server did not start.");
  } catch (e) {
    await stop();
    throw e;
  }
}
