import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  defaults,
  catalog,
  fileFor,
  markRun,
  nextRun,
  policySchema,
  prune,
  queueRestore,
  job as runJob,
  removeEntry,
  retained,
  scheduleSlot,
  setSettings,
  type Catalog,
  type RecordEntry
} from "./policy.js";
import { jobLock, serviceLock } from "./runtime.js";
import { data, directory, newId, repository, sha } from "./files.js";

const now = Date.parse("2026-12-27T03:00:00Z"); // Sunday
const day = 86400000;
const empty = (): Catalog => ({ entries: [], history: [], jobs: {} });
const [weekly, daily] = defaults.jobs;
const point = (id: string, age: number, values: Partial<RecordEntry> = {}): RecordEntry => ({
  id,
  instance: "installation-a",
  created: new Date(now - age * day).toISOString(),
  profile: "full",
  reason: "scheduled",
  label: "",
  size: 128,
  status: "complete",
  encrypted: false,
  protected: false,
  expires: new Date(now - day).toISOString(),
  digest: id,
  checksum: id,
  ...values
});
const policy = { ...defaults, monthly: 0 };

describe("policy", () => {
  it("cannot save a failed queue through the job error handler", async () => {
    const request = { id: newId(), digest: sha("test"), until: "2099-01-01T00:00:00Z", token: "token", by: 1 };
    const rename = fs.renameSync;
    let injected = false;
    const fault = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (!injected && String(to).endsWith("index.json")) {
        injected = true;
        throw Object.assign(Error("Full"), { code: "ENOSPC" });
      }
      return rename(from, to);
    });
    try {
      await expect(runJob("queue", async (state) => queueRestore(state, request))).rejects.toMatchObject({
        code: "ENOSPC"
      });
    } finally {
      fault.mockRestore();
    }
    const after = catalog();
    expect(after.pending).toBeUndefined();
    expect(after.history[0]).toMatchObject({ action: "queue", ok: false });
    expect(after.history.some((h) => h.ok && h.action === "queue")).toBe(false);
    await runJob("queue", async (state) => queueRestore(state, request));
    expect(catalog().pending).toEqual(request);
    expect(catalog().history[0]).toMatchObject({ action: "queue", ok: true });
  });
  it("protects the last good full for each installation and keeps unidentified archives", async () => {
    directory(repository);
    const full = (age: number, instance?: string) => point(newId(), age, { instance, size: 3, checksum: sha("old") });
    const local = full(90, "a"),
      foreign = full(4, "b"),
      unknown = full(2);
    const bad = full(20, "a");
    const state = { ...empty(), entries: [unknown, foreign, bad, local] };
    for (const entry of state.entries) fs.writeFileSync(fileFor(entry), entry === bad ? "bad" : "old");
    expect(await prune(state, policy, now)).toBe(0);
    expect(bad.status).toBe("invalid");
    for (const entry of [local, foreign, unknown]) {
      await expect(removeEntry(state, entry.id)).rejects.toThrow(/verified full/);
      expect(fs.existsSync(fileFor(entry))).toBe(true);
    }
    const second = full(1, "a");
    fs.writeFileSync(fileFor(second), "old");
    state.entries.unshift(second);
    expect(await prune(state, policy, now)).toBe(1);
    expect(state.entries).toEqual([second, unknown, foreign, bad]);
  });
  it("requires a job before enabling an empty schedule", () => {
    expect(policySchema.safeParse({ ...defaults, enabled: true, jobs: [] }).success).toBe(false);
    expect(policySchema.safeParse({ ...defaults, enabled: false, jobs: [] }).success).toBe(true);
  });
  it("uses UTC Sunday full and Monday through Saturday differentials at exact boundaries", () => {
    expect(scheduleSlot(weekly, now - 1, false)).toBe(now);
    expect(scheduleSlot(weekly, now, true)).toBe(now);
    expect(scheduleSlot(weekly, now, false)).toBe(now + 7 * day);
    expect(scheduleSlot(daily, now, true)).toBe(now - day);
    expect(scheduleSlot(daily, now, false)).toBe(now + day);
  });
  it("runs missed work once and retries a failure without moving the weekly slot", () => {
    const state = empty();
    setSettings(state, { ...defaults, enabled: true }, now - 60000);
    expect(nextRun(weekly, state, now - 1)).toBe(now);
    const restart = now + 15 * day;
    expect(nextRun(weekly, state, restart)).toBe(now + 14 * day);
    markRun(weekly, state, restart, false);
    expect(nextRun(weekly, state, restart)).toBe(restart + 300000);
    markRun(weekly, state, restart + 300000, true);
    expect(nextRun(weekly, state, restart + 300000)).toBe(now + 21 * day);
  });
  it("does not allow duplicate IDs, inaccessible times or empty weeks", () => {
    for (const jobs of [[weekly, weekly], [{ ...weekly, time: "25:62" }], [{ ...weekly, days: [] }]]) {
      expect(policySchema.safeParse({ ...defaults, jobs }).success).toBe(false);
    }
  });
  it("pins the exact parent of any retained differential and lets expired pairs go together", () => {
    const current = point("current", 1),
      old = point("old", 60),
      base = point("base", 31);
    const diff = point("active", 29, {
      profile: "differential",
      base: base.id,
      expires: new Date(now + day).toISOString()
    });
    const stale = point("stale", 58, { profile: "differential", base: old.id });
    expect(retained([old, base, current, diff, stale], policy, now)).toEqual(new Set(["current", "base", "active"]));
    expect(retained([old, current, stale], policy, now, stale.id)).toEqual(new Set(["current", "old", "stale"]));
  });
  it("protects safety floors, manual points and the first full in each retained month", () => {
    const entries = [
      point("latest", 1),
      point("earliest", 25),
      point("middle", 9),
      point("nov", 46),
      point("manual", 150, { reason: "manual", protected: true }),
      point("invalid", 2, { status: "invalid" }),
      point("unmirrored", 70, { mirrored: false }),
      point("old-upgrade", 50, { reason: "upgrade" }),
      point("upgrade", 12, { reason: "upgrade" })
    ];
    expect(retained(entries, { ...policy, monthly: 2, keepUpgrades: 1 }, now)).toEqual(
      new Set(["latest", "earliest", "nov", "manual", "invalid", "unmirrored", "upgrade"])
    );
  });
  it.each(["prune", "delete"])(
    "checks the replacement bytes before %s can remove the last healthy full",
    async (action) => {
      directory(repository);
      const good = point(newId(), 90, { size: 3, checksum: sha("old") });
      const bad = point(newId(), 1, { size: 3, checksum: sha("new") });
      const state = { ...empty(), entries: [bad, good] };
      fs.writeFileSync(fileFor(good), "old");
      fs.writeFileSync(fileFor(bad), "bad");
      if (action === "delete") await expect(removeEntry(state, good.id)).rejects.toThrow(/verified full/);
      else expect(await prune(state, policy, now)).toBe(0);
      expect(bad.status).toBe("invalid");
      expect(fs.readFileSync(fileFor(good), "utf8")).toBe("old");
      expect(state.history[0]).toMatchObject({ action: "verify", ok: false });
      fs.writeFileSync(fileFor(bad), "new");
      bad.status = "complete";
      if (action === "delete") await removeEntry(state, good.id);
      else expect(await prune(state, policy, now)).toBe(1);
      expect(fs.existsSync(fileFor(good))).toBe(false);
      expect(state.entries).toEqual([bad]);
    }
  );
  it("retains the first scheduled full for each of the most recent twelve months", () => {
    const entries = Array.from({ length: 18 }, (_, month) =>
      [1, 12, 23].map((date) =>
        point(newId(), 600, {
          created: new Date(Date.UTC(2025, month, date)).toISOString()
        })
      )
    );
    expect(retained(entries.flat(), defaults, now)).toEqual(
      new Set([entries[17][2].id, ...entries.slice(-12).map(([first]) => first.id)])
    );
  });
  it("serializes jobs and prevents exclusive recovery while either server holds a lease", () => {
    const job = jobLock();
    try {
      expect(() => jobLock()).toThrow(/running/);
    } finally {
      job.close();
    }
    const game = serviceLock(data),
      tables = serviceLock(data);
    game.close();
    try {
      expect(() => serviceLock(data, true)).toThrow(/Stop both/);
    } finally {
      tables.close();
    }
    serviceLock(data, true).close();
  });
});
