import fs from "node:fs";
import path from "node:path";
import type {
  BackupDashboard,
  BackupReport,
  BackupSchedule,
  BackupSettings,
  BackupSummary,
  RestoreRequest
} from "@devils-toys/shared";
import { z } from "zod";
import {
  control,
  data,
  database,
  directory,
  fileHash,
  fileSize,
  fileTotals,
  filename,
  inside,
  keyFile,
  mirror,
  publicError,
  readJson,
  repository,
  staging,
  withDatabase,
  writeJson
} from "./files.js";
import { instance } from "./identity.js";
import { profile } from "./manifest.js";
import { buildId, jobLock } from "./runtime.js";

const day = 86400000;
const schedules = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    profile: z.union([profile, z.literal("test")]),
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    keepDays: z.number().int().min(1).max(36500),
    logs: z.boolean()
  })
  .strict();
export const policySchema = z
  .object({
    enabled: z.boolean(),
    beforeUpgrade: z.boolean(),
    beforeSystem: z.boolean(),
    keepUpgrades: z.number().int().min(1).max(1000),
    keepSystems: z.number().int().min(1).max(1000),
    monthly: z.number().int().min(0).max(1200),
    jobs: z.array(schedules).max(100)
  })
  .strict()
  .refine((p) => !p.enabled || p.jobs.length > 0)
  .refine((p) => new Set(p.jobs.map((j) => j.id)).size === p.jobs.length);

export const defaults: BackupSettings = {
  enabled: false,
  beforeUpgrade: false,
  beforeSystem: false,
  keepUpgrades: 3,
  keepSystems: 5,
  monthly: 12,
  jobs: [
    { id: "weekly", profile: "full", time: "03:00", days: [0], keepDays: 56, logs: false },
    { id: "daily", profile: "differential", time: "03:00", days: [1, 2, 3, 4, 5, 6], keepDays: 30, logs: false },
    { id: "test", profile: "test", time: "04:00", days: [0], keepDays: 7, logs: false }
  ]
};

export interface RecordEntry extends BackupSummary {
  // Older catalogues lack this field. Only a verified manifest can supply it.
  instance?: string | null;
  digest: string;
  checksum: string;
}
interface JobState {
  scheduled: number;
  retry?: number;
  failures?: number;
}
export interface Catalog {
  entries: RecordEntry[];
  history: BackupReport[];
  jobs: Record<string, JobState>;
  retryMirror?: number;
  pending?: Pending;
}
export const legacyPendingFile = path.join(control, "pending.json");
const entriesFile = path.join(control, "index.json");
const policyFile = path.join(control, "settings.json");
const active = path.join(control, "running.json");
export interface Pending extends RestoreRequest {
  until: string;
  by: number;
  token: string;
}
export function pending(state: Catalog) {
  const request = state.pending;
  return request && Date.parse(request.until) > Date.now() ? request : undefined;
}
export const settings = () => policySchema.parse(readJson(policyFile, defaults));
export const catalog = () => readJson<Catalog>(entriesFile, { entries: [], history: [], jobs: {} });
export const save = (state: Catalog) => writeJson(entriesFile, state);
export function history(state: Catalog, action: string, ok: boolean, message: string) {
  state.history.unshift({ at: new Date().toISOString(), action, ok, message });
  state.history = state.history.slice(0, 100);
  save(state);
}

export function queueRestore(state: Catalog, request: Pending) {
  // The request and the success event have a single commit point. Keep the
  // original object clean so job() cannot save a failed request on retry.
  const next = { ...state, history: state.history.slice(), pending: request };
  history(next, "queue", true, "Queued " + request.id + " for the next restart by administrator " + request.by + ".");
  Object.assign(state, next);
}

export function currentInstance() {
  const file = path.join(data, database);
  return fs.existsSync(file) ? withDatabase(file, instance) : null;
}

export function fileFor(entry: BackupSummary, dir = repository) {
  return path.join(dir, filename(entry.id, entry.encrypted));
}
export function lookup(state: Catalog, id: string) {
  const entry = state.entries.find((e) => e.id === id);
  if (!entry) throw Error("Unknown backup. Import its archive first.");
  return entry;
}
export function scheduleSlot(job: BackupSchedule, now: number, previous: boolean) {
  const time = new Date(now);
  const [h, m] = job.time.split(":").map(Number);
  time.setUTCHours(h, m, 0, 0);
  for (let i = 0; i <= 7; i++) {
    if (job.days.includes(time.getUTCDay()) && (previous ? time.getTime() <= now : time.getTime() > now))
      return time.getTime();
    time.setUTCDate(time.getUTCDate() + (previous ? -1 : 1));
  }
  throw Error("Invalid backup schedule.");
}

export function nextRun(job: BackupSchedule, state: Catalog, now: number) {
  const last = state.jobs[job.id];
  if (!last || !Number.isFinite(last.scheduled)) return now;
  const slot = scheduleSlot(job, now, true);
  if (slot > last.scheduled) return slot;
  return last.retry ?? scheduleSlot(job, now, false);
}
export function markRun(job: BackupSchedule, state: Catalog, now: number, success: boolean) {
  const failures = success ? 0 : (state.jobs[job.id]?.failures ?? 0) + 1;
  state.jobs[job.id] = {
    scheduled: scheduleSlot(job, now, true),
    failures,
    ...(success ? {} : { retry: now + Math.min(360, 5 * 2 ** Math.min(7, failures - 1)) * 60000 })
  };
}

export function setSettings(state: Catalog, value: unknown, now = Date.now()) {
  const parsed = policySchema.safeParse(value);
  if (!parsed.success)
    throw Error(
      "Check the schedule times, days, unique job names and retention settings. Enabled schedules need at least one job."
    );
  const before = settings();
  const after = parsed.data;
  // New schedules start at the next slot. A missed slot while the service
  // was offline runs once on restart, no matter how many days were missed.
  const jobs: Catalog["jobs"] = {};
  for (const j of after.jobs) {
    const old = before.jobs.find((other) => other.id === j.id);
    jobs[j.id] =
      before.enabled && JSON.stringify(j) === JSON.stringify(old) && Number.isFinite(state.jobs[j.id]?.scheduled)
        ? state.jobs[j.id]
        : { scheduled: scheduleSlot(j, now, true) };
  }
  state.jobs = jobs;
  save(state);
  writeJson(policyFile, after);
  return after;
}

export function retained(entries: RecordEntry[], policy: BackupSettings, now: number, queued?: string) {
  const keep = new Set<string>();
  if (queued) keep.add(queued);
  const installations = new Map<string, RecordEntry[]>();
  for (const entry of entries) {
    if (!entry.instance) {
      keep.add(entry.id);
      continue;
    }
    const group = installations.get(entry.instance) ?? [];
    group.push(entry);
    installations.set(entry.instance, group);
  }
  for (const group of installations.values()) retainInstallation(group, policy, now, keep);
  for (const e of entries) if (keep.has(e.id) && e.base) keep.add(e.base);
  return keep;
}

function retainInstallation(entries: RecordEntry[], policy: BackupSettings, now: number, keep: Set<string>) {
  const newest = entries.slice().sort((a, b) => b.created.localeCompare(a.created));
  // Only successful, present, independently restorable full archives count
  // toward the safety floor and the monthly selection.
  const full = newest.filter((e) => e.status === "complete" && e.profile === "full" && !e.room && !e.missing);
  if (full.length) keep.add(full[0].id);
  const recent = newest.find((e) => !e.room && e.status === "complete" && !e.missing);
  if (recent) keep.add(recent.id);
  const monthly = new Map<string, string>();
  for (const e of full) if (e.reason === "scheduled") monthly.set(e.created.slice(0, 7), e.id);
  for (const id of Array.from(monthly.values()).slice(0, policy.monthly)) keep.add(id);
  for (const reason of ["upgrade", "system"]) {
    const count = reason === "upgrade" ? policy.keepUpgrades : policy.keepSystems;
    for (const e of newest.filter((e) => e.reason === reason && e.status === "complete" && !e.missing).slice(0, count))
      keep.add(e.id);
  }
  for (const e of entries) {
    if (
      e.protected ||
      e.missing ||
      e.status === "invalid" ||
      e.mirrored === false ||
      (e.reason === "scheduled" && (!e.expires || Date.parse(e.expires) > now))
    )
      keep.add(e.id);
  }
}

const serverFull = (entry: RecordEntry) => entry.profile === "full" && !entry.room;

// A catalogue records the last rehearsal. Files can have changed since then.
// Check the actual bytes before trusting a replacement for a full backup.
async function intact(state: Catalog, entry: RecordEntry) {
  try {
    const file = fileFor(entry);
    if (fileSize(file) === entry.size && (await fileHash(file)) === entry.checksum) return true;
    throw Error("The stored archive failed its checksum.");
  } catch (error) {
    entry.status = "invalid";
    entry.problem = publicError(error);
    history(state, "verify", false, entry.id + " " + entry.problem);
    return false;
  }
}

export async function prune(state: Catalog, policy: BackupSettings, now = Date.now()) {
  const queued = pending(state)?.id;
  const entries = state.entries.map((e) => ({ ...e, missing: !fs.existsSync(fileFor(e)) }));
  let keep = retained(entries, policy, now, queued);
  const needReplacement = new Set(entries.filter((e) => serverFull(e) && !keep.has(e.id)).map((e) => e.instance));
  if (needReplacement.size) {
    const candidates = entries
      .filter((e) => serverFull(e) && e.status === "complete" && !e.missing)
      .sort((a, b) => b.created.localeCompare(a.created));
    for (const candidate of candidates) {
      if (!needReplacement.has(candidate.instance)) continue;
      if (await intact(state, lookup(state, candidate.id))) needReplacement.delete(candidate.instance);
      else candidate.status = "invalid";
    }
    // Recompute the floor and its dependants after excluding damaged archives.
    keep = retained(entries, policy, now, queued);
  }
  // Remove children before parents. A partial failure can only retain extra
  // archives, never strand an existing differential.
  const expired = state.entries.filter((e) => !keep.has(e.id)).sort((a, b) => Number(!!b.base) - Number(!!a.base));
  for (const entry of expired) {
    fs.unlinkSync(fileFor(entry));
    state.entries = state.entries.filter((e) => e !== entry);
    save(state);
  }
  return expired.length;
}

export async function removeEntry(state: Catalog, id: string) {
  const entry = lookup(state, id);
  if (pending(state)?.id === id || state.entries.some((e) => e.base === id))
    throw Error("This recovery point is required by another backup or pending restore.");
  if (serverFull(entry) && fs.existsSync(fileFor(entry))) {
    let replacement = false;
    for (const other of state.entries) {
      if (
        !entry.instance ||
        other.instance !== entry.instance ||
        other.id === id ||
        !serverFull(other) ||
        other.status !== "complete" ||
        !fs.existsSync(fileFor(other))
      )
        continue;
      if (await intact(state, other)) {
        replacement = true;
        break;
      }
    }
    // A transient rehearsal failure (wrong key, low space) must not unlock
    // the last intact archive. Still allow an operator to remove corrupt bytes.
    if (!replacement && (entry.status === "complete" || (await fileHash(fileFor(entry))) === entry.checksum))
      throw Error(
        "Keep at least one verified full backup for this installation. Verify older archives to identify them."
      );
  }
  fs.rmSync(fileFor(entry), { force: true });
  state.entries = state.entries.filter((e) => e.id !== id);
  save(state);
}

export function dashboard(): BackupDashboard {
  const state = catalog(),
    policy = settings(),
    request = pending(state),
    now = Date.now();
  let running: string | undefined;
  try {
    jobLock().close();
  } catch {
    running = readJson(active, { action: "Working" }).action;
  }
  // Operators still need to list and recover archives after database loss.
  let local: string | null = null;
  try {
    local = currentInstance();
  } catch {
    // No archive can be identified as local until SQLite can be read again.
  }
  const entries = state.entries.map(({ digest, checksum, instance, ...e }) => ({
    ...e,
    local: !!local && local === instance,
    missing: !fs.existsSync(fileFor(e))
  }));
  const bases = new Set(
    entries.filter((e) => e.status === "complete" && !e.missing && e.profile === "full").map((e) => e.id)
  );
  for (const entry of entries) {
    if (entry.base && !bases.has(entry.base)) {
      entry.status = "partial";
      entry.problem = "The required complete backup is missing or needs verification.";
    }
  }
  return {
    entries,
    settings: policy,
    history: state.history.slice(0, 20),
    build: buildId(),
    pending: request && { id: request.id, digest: request.digest, roomId: request.roomId, until: request.until },
    encrypted: !!keyFile,
    external: !inside(data, repository),
    mirror: !!mirror,
    sizes: fileTotals(),
    running,
    upcoming: policy.enabled
      ? policy.jobs.map((j) => ({
          id: j.id,
          at: new Date(nextRun(j, state, now)).toISOString(),
          retry: !!state.jobs[j.id]?.retry
        }))
      : []
  };
}

export async function job<T>(action: string, work: (state: Catalog, scratch: string) => Promise<T>) {
  const lock = jobLock();
  try {
    const state = catalog();
    writeJson(active, { action });
    directory(staging);
    // Only the lock holder owns these scratch paths, including after a crash.
    for (const name of fs.readdirSync(staging))
      if (/^job-[a-zA-Z0-9]{6}$/.test(name)) fs.rmSync(path.join(staging, name), { recursive: true, force: true });
    const scratch = fs.mkdtempSync(path.join(staging, "job-"));
    let committed = false;
    try {
      const result = await work(state, scratch);
      committed = true;
      return result;
    } catch (error) {
      history(state, action, false, publicError(error));
      throw error;
    } finally {
      try {
        fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch (error) {
        // A completed queue must never be reported as rejected because a
        // temporary file is busy. The next lock holder retries cleanup.
        if (!committed || action !== "queue") throw error;
        console.warn("Queued restore saved. Scratch cleanup deferred.", publicError(error));
      }
    }
  } finally {
    lock.close();
  }
}
export const expiry = (created: string, days: number) => new Date(Date.parse(created) + days * day).toISOString();
