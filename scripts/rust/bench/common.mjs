// Isolated Linux release comparisons. The harness creates one database with
// Node, stops it and copies the entire directory for each candidate. Neither
// process ever touches a configured installation or a remote catalog.
import { runSmoke } from "../../harness.mjs";
import { host } from "../restart.mjs";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdtemp, rm, cp, stat, writeFile } from "node:fs/promises";
import { tmpdir, cpus, release, arch } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

assert.equal(process.platform, "linux", "Benchmarks sample Linux /proc");
const argv = process.argv.slice(2);
export const quick = argv.includes("--quick");
const [exe, ...systems] = argv.filter((arg) => !arg.startsWith("--"));
assert(exe, "Provide a release binary followed by optional local system repositories.");
export const binary = path.resolve(exe);
export const reference = path.resolve(process.env.DEVILS_TEST_REFERENCE_ROOT || ".");
const tickRate = Number(execFileSync("getconf", ["CLK_TCK"]));
export const MiB = 1024 * 1024;
export const round = (n) => Math.round(n * 1000) / 1000;
const read = (p) => readFileSync(p, "utf8").trim();
const limit = (name) => {
  try {
    return read("/sys/fs/cgroup/" + name);
  } catch {
    return "unavailable";
  }
};
function git(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--short=12", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return "unknown";
  }
}
export async function environment() {
  return {
    platform: arch(),
    kernel: release(),
    cpu: cpus()[0].model,
    cpuQuota: limit("cpu.max"),
    ramLimitBytes: limit("memory.max"),
    cpuTicksPerSecond: tickRate,
    node: process.version,
    reference: git(reference),
    rust: execFileSync("rustc", ["--version"], { encoding: "utf8" }).trim(),
    binaryBytes: (await stat(binary)).size,
    binarySha256: createHash("sha256").update(readFileSync(binary)).digest("hex"),
    additionalSystems: systems.length,
    quick
  };
}
export function stats(numbers) {
  if (!numbers.length) return { count: 0 };
  const sorted = [...numbers].sort((a, b) => a - b);
  const q = (f) => round(sorted[Math.ceil(f * sorted.length) - 1]);
  return {
    count: sorted.length,
    mean: round(sorted.reduce((a, b) => a + b, 0) / sorted.length),
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    max: q(1)
  };
}
function usage(pid) {
  const status = read("/proc/" + pid + "/status");
  const fields = read("/proc/" + pid + "/stat")
    .split(") ")
    .at(-1)
    .split(" ");
  const kb = (k) => Number(status.match(new RegExp(k + ":\\s+(\\d+)"))[1]);
  return {
    rssMiB: round(kb("VmRSS") / 1024),
    hwmMiB: round(kb("VmHWM") / 1024),
    waitedCpuMs: ((Number(fields[13]) + Number(fields[14])) * 1000) / tickRate,
    cpuMs: ((Number(fields[11]) + Number(fields[12])) * 1000) / tickRate
  };
}
export function measure(pid) {
  const first = usage(pid);
  let peak = first.rssMiB;
  let count = 0;
  const poll = setInterval(() => {
    // Do not let an exited child hide a benchmark failure.
    try {
      peak = Math.max(peak, usage(pid).rssMiB);
      count++;
    } catch {}
  }, 20);
  poll.unref();
  const start = performance.now();
  return () => {
    clearInterval(poll);
    const timeMs = performance.now() - start;
    const last = usage(pid);
    peak = Math.max(peak, last.rssMiB);
    // Include transient peaks when this operation raised the OS high watermark.
    if (last.hwmMiB > first.hwmMiB) peak = Math.max(peak, last.hwmMiB);
    return {
      wallMs: round(timeMs),
      cpuMs: round(last.cpuMs - first.cpuMs),
      startMiB: first.rssMiB,
      endMiB: last.rssMiB,
      peakMiB: peak,
      extraMiB: round(peak - first.rssMiB),
      processHighWaterMiB: last.hwmMiB,
      memorySamples: count
    };
  };
}
// The optional Node host starts a single pack-job child on the event-loop
// thread. Count simultaneous RSS instead of adding two independent peaks.
// Linux cutime/cstime include the child only after the host reaps it.
export function measureNodeExport(pid) {
  const before = usage(pid).waitedCpuMs;
  const stop = measure(pid);
  const writers = new Set();
  // Some kernels omit /proc/<pid>/task/<pid>/children. Only sample new
  // direct children running the selected executable.
  const existing = new Set(readdirSync("/proc"));
  const executable = realpathSync(binary);
  let simultaneous = 0,
    workerPeakMiB = 0;
  const poll = setInterval(() => {
    for (const id of readdirSync("/proc")) {
      if (existing.has(id) || !/^\d+$/.test(id)) continue;
      try {
        const ppid = read("/proc/" + id + "/status").match(/^PPid:\s+(\d+)$/m)?.[1];
        if (Number(ppid) !== pid || readlinkSync("/proc/" + id + "/exe") !== executable) continue;
        const { rssMiB } = usage(id);
        writers.add(id);
        workerPeakMiB = Math.max(workerPeakMiB, rssMiB);
        simultaneous = Math.max(simultaneous, rssMiB + usage(pid).rssMiB);
      } catch {
        // A worker can exit or become a zombie between samples. The caller
        // requires a running writer to have been observed on every export.
      }
    }
  }, 3);
  poll.unref();
  return () => {
    clearInterval(poll);
    const parent = stop();
    const peakMiB = round(Math.max(parent.peakMiB, simultaneous));
    const workerCpuMs = usage(pid).waitedCpuMs - before;
    return {
      ...parent,
      writers: writers.size,
      parentPeakMiB: parent.peakMiB,
      workerPeakMiB,
      peakMiB,
      extraMiB: round(peakMiB - parent.startMiB),
      workerCpuMs,
      cpuMs: parent.cpuMs + workerCpuMs
    };
  };
}
export async function withHost(seed, mode, run, { tables = false, env = {} } = {}) {
  const dataDir = await mkdtemp(path.join(tmpdir(), "devils-bench-"));
  try {
    await cp(seed.dataDir, dataDir, { recursive: true, force: true });
    const start = performance.now();
    const server = await host({ ...seed, dataDir }, mode === "node" ? null : binary, {
      tables,
      cwd: reference,
      probeInterval: 5,
      env: {
        NODE_ENV: "production",
        DEVILS_TOYS_THEME_CATALOG_URL: "",
        ...(mode === "node" ? {} : { DEVILS_TOYS_QUEUE_STATS: "1" }),
        DEVILS_TOYS_DICE_ENGINE: mode === "rust" ? "rapier" : "cannon",
        ...env
      }
    });
    try {
      const readyMs = round(performance.now() - start);
      const pid = server.child.pid;
      const ready = usage(pid);
      await delay(100);
      const idle = usage(pid);
      return await run({ ...seed, mode, server, pid, dataDir, readyMs, ready, idle });
    } finally {
      await server.stop();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
}
export async function withSeed(name, run, { players = 0, extraSystems = false, prepare } = {}) {
  delete process.env.DEVILS_TEST_GAME_BIN;
  delete process.env.DEVILS_TEST_TABLES_BIN;
  delete process.env.DEVILS_TEST_WIRE_BIN;
  let result;
  await runSmoke(
    "Benchmark setup for " + name,
    async (h) => {
      const gm = await h.setup("GameMaster", "example-bench-password");
      const post = async (path, body, status = 201, user = gm) =>
        h.request(path, { method: "POST", headers: user.headers, body: JSON.stringify(body) }, status);
      const createRoom = async (system, name) => "/api/rooms/" + (await post("/api/rooms", { system, name })).room.id;
      const room = await createRoom("toybox", "Benchmark room");
      const users = [gm];
      for (let i = 1; i <= players; i++) {
        const { invitation } = await post(room + "/invitations", { username: "Player" + i });
        users.push(await h.redeem(invitation.token, "example-bench-password"));
      }
      const extra = [];
      if (extraSystems)
        for (const root of systems) {
          const id = await h.installSystem(gm.cookie, root);
          extra.push(await createRoom(id, "Scenario " + (extra.length + 1)));
        }
      const seed = { base: h.base, port: h.port, dataDir: h.dataDir, room, gm, users, extra };
      if (prepare) await prepare({ ...seed, h, post, createRoom });
      await h.stopGameServer();
      result = await run(seed);
    },
    { env: { HOST: "127.0.0.1", DEVILS_TOYS_THEME_CATALOG_URL: "" } }
  );
  return result;
}
export async function api(ctx, route, body, user = ctx.gm, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(ctx.base + route, {
    method,
    headers: user.headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });
  assert(response.ok, "Unexpected HTTP " + response.status + " during benchmark");
  if (response.status === 204) return;
  return response.json();
}
export async function report(name, result) {
  const out = JSON.stringify({ environment: await environment(), ...result }, null, 2) + "\n";
  if (process.env.DEVILS_BENCH_OUTPUT) await writeFile(process.env.DEVILS_BENCH_OUTPUT, out, { flag: "wx" });
  else console.log(out);
  console.error(name, "completed");
}
