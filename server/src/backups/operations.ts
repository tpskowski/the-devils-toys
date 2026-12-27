import fs from "node:fs";
import path from "node:path";
import type { BackupReason, BackupSchedule, BackupSummary, BackupPreview } from "@devils-toys/shared";
import { openArchive, writeArchive } from "./archive.js";
import { snapshot, type CaptureOptions } from "./capture.js";
import {
  checkMirror,
  checkStorage,
  control,
  fileHash,
  filename,
  fileSize,
  keyFile,
  mirror,
  publicError,
  readJson,
  repository
} from "./files.js";
import type { Inventory } from "./manifest.js";
import {
  catalog,
  currentInstance,
  expiry,
  fileFor,
  history,
  lookup,
  markRun,
  nextRun,
  pending,
  prune,
  save,
  settings,
  type Catalog,
  type RecordEntry
} from "./policy.js";
import { rehearse, requireComplete, type Source } from "./rehearse.js";

export function sourceFor(state: Catalog, id: string): Source {
  const entry = lookup(state, id);
  return {
    file: fileFor(entry),
    digest: entry.digest,
    checksum: entry.checksum,
    requireEncryption: entry.encrypted,
    ...(entry.base ? { base: fileFor(lookup(state, entry.base)) } : {})
  };
}

// A corrupt, missing or encrypted-with-an-old-key base should never stop
// tonight's backup. Fall back to a standalone full rather than a broken chain.
async function findBase(state: Catalog, scratch: string): Promise<Inventory | undefined> {
  const local = currentInstance();
  if (!local) return;
  const latest = state.entries.find(
    (e) =>
      e.instance === local && e.profile === "full" && !e.room && e.status === "complete" && e.encrypted === !!keyFile
  );
  if (!latest) return;
  try {
    const file = fileFor(latest);
    if ((await fileHash(file)) !== latest.checksum) throw Error("Full backup checksum failed.");
    const base = await openArchive(file, scratch, latest.encrypted);
    try {
      if (latest.digest !== base.digest) throw Error("Full backup manifest changed.");
      return { manifest: base.manifest, digest: base.digest };
    } finally {
      base.close();
    }
  } catch (error) {
    latest.status = "invalid";
    latest.problem = publicError(error);
    history(state, "base", false, publicError(error) + " Writing a full backup instead.");
  }
}

async function copyChecked(entry: RecordEntry, from: string, to: string) {
  const partial = to + ".part";
  // A previous worker can have stopped mid-copy. Only the job lock holder
  // writes this archive's staging path.
  fs.rmSync(partial, { force: true });
  try {
    await fs.promises.copyFile(from, partial, fs.constants.COPYFILE_EXCL);
    if ((await fileHash(partial)) !== entry.checksum) throw Error("Archive copy failed verification.");
    await fs.promises.rename(partial, to);
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

async function replicate(state: Catalog, entry: RecordEntry) {
  if (!mirror) return;
  checkMirror();
  if (!entry.encrypted) throw Error("Only encrypted archives may be mirrored.");
  const remote = fileFor(entry, mirror);
  if (!fs.existsSync(remote) || (await fileHash(remote)) !== entry.checksum)
    await copyChecked(entry, fileFor(entry), remote);
  entry.mirrored = true;
  save(state);
}

export async function mirrorArchive(state: Catalog, entry: RecordEntry) {
  if (!mirror) throw Error("No backup mirror configured.");
  if (entry.base) await replicate(state, lookup(state, entry.base));
  await replicate(state, entry);
}

async function register(
  state: Catalog,
  source: Source,
  scratch: string,
  reason: BackupReason,
  keepDays?: number,
  digest?: string
) {
  const {
    details,
    manifest: m,
    encrypted
  } = await rehearse({ ...source, digest }, path.join(scratch, "test"), scratch);
  if (details.status === "invalid" || (details.status === "partial" && !m.files.some((f) => f.from === "external")))
    requireComplete(details);
  if (m.base) {
    const local = lookup(state, m.base.id);
    // A sibling file beside a CLI import may be readable today but absent
    // after the operator disconnects the source drive.
    if (
      local.digest !== m.base.digest ||
      (reason === "import" && (!fs.existsSync(fileFor(local)) || (await fileHash(fileFor(local))) !== local.checksum))
    ) {
      throw Error("Import the exact full backup first.");
    }
  }
  const checksum = await fileHash(source.file);
  const existing = state.entries.find((e) => e.id === m.id);
  if (existing) {
    // The catalogue survived but a file was lost. Only an exact, verified
    // copy may repair that entry. Preserve retention and dependants.
    if (
      reason !== "import" ||
      existing.checksum !== checksum ||
      existing.digest !== details.digest ||
      existing.encrypted !== encrypted
    )
      throw Error("A different archive already uses this backup ID.");
    const target = fileFor(existing);
    if (fs.existsSync(target) && (await fileHash(target)) === checksum)
      throw Error("That backup is already registered.");
    await copyChecked(existing, source.file, target);
    existing.status = details.status;
    existing.instance = m.instance;
    existing.problem = details.problem;
    existing.verified = new Date().toISOString();
    history(state, "import", true, "Repaired local archive " + existing.id + ".");
    return existing;
  }
  const entry: RecordEntry = {
    id: m.id,
    instance: m.instance,
    created: m.created,
    profile: m.profile,
    base: m.base?.id,
    label: m.label,
    reason,
    room: m.rooms.find((r) => r.id === m.roomId),
    size: fileSize(source.file),
    digest: details.digest,
    checksum,
    encrypted,
    status: details.status,
    problem: details.problem,
    verified: new Date().toISOString(),
    protected: ["manual", "room", "import"].includes(reason),
    expires: keepDays ? expiry(m.created, keepDays) : undefined,
    mirrored: mirror ? false : undefined
  };
  const target = fileFor(entry);
  if (target !== source.file) {
    if (fs.existsSync(target)) throw Error("Backup filename already exists.");
    if (reason === "import") await copyChecked(entry, source.file, target);
    else fs.renameSync(source.file, target);
  }
  state.entries.unshift(entry);
  state.entries.sort((a, b) => b.created.localeCompare(a.created));
  history(state, reason, true, "Saved " + entry.id + " (" + entry.profile + ").");
  if (mirror) {
    try {
      await mirrorArchive(state, entry);
    } catch (error) {
      state.retryMirror = Date.now() + 300000;
      history(state, "mirror", false, "Local backup saved. " + publicError(error));
    }
  }
  return entry;
}

export async function importArchive(state: Catalog, scratch: string, file: string, web = false) {
  checkStorage();
  // Browser uploads must authenticate under this host's key. Plaintext
  // imports require explicit filesystem access via the operator CLI.
  return register(state, { file, requireEncryption: web || !!keyFile }, scratch, "import");
}

export async function create(
  state: Catalog,
  scratch: string,
  options: CaptureOptions,
  reason: BackupReason = "manual",
  keepDays?: number
) {
  checkStorage();
  const base = options.profile === "differential" ? await findBase(state, scratch) : undefined;
  const root = path.join(scratch, "capture");
  const m = await snapshot(root, options, base);
  const partial = path.join(repository, "." + filename(m.id, !!keyFile) + ".part");
  try {
    const digest = await writeArchive(partial, root, m);
    // Rehearse from the actual archive and base, never the source tree.
    fs.rmSync(root, { recursive: true, force: true });
    const entry = await register(state, { file: partial }, scratch, reason, keepDays, digest);
    if (entry.status !== "invalid") await prune(state, settings());
    return entry;
  } finally {
    fs.rmSync(partial, { force: true });
  }
}

export function recordVerification(state: Catalog, entry: RecordEntry, report: BackupPreview) {
  entry.status = report.status;
  entry.problem = report.problem;
  if (report.status !== "invalid") entry.verified = new Date().toISOString();
  history(state, "verify", report.status === "complete", entry.id + " " + (report.problem ?? "Test restore passed."));
}

export async function verifyEntry(
  state: Catalog,
  entry: RecordEntry,
  source: Source,
  root: string,
  scratch: string,
  roomId?: number
) {
  if (entry.room && roomId !== undefined && entry.room.id !== roomId)
    throw Error("This restore point belongs to a different room.");
  try {
    const result = await rehearse(source, root, scratch, roomId);
    if (result.details.status !== "invalid") entry.instance = result.manifest.instance;
    // A room conflict blocks a named point's only recovery path. A general
    // archive remains usable for the whole server and other rooms.
    if (result.roomFailed && !entry.room)
      history(state, "verify", false, entry.id + " room " + roomId + ": " + result.details.problem);
    else recordVerification(state, entry, result.details);
    return result;
  } catch (error) {
    entry.status = "invalid";
    entry.problem = publicError(error);
    history(state, "verify", false, entry.id + " " + entry.problem);
    throw error;
  }
}

export type JobResult = { job: string; ok: true; entry?: BackupSummary } | { job: string; ok: false; problem: string };

// The per-archive flag is durable before copying starts. A retry timestamp
// only delays another attempt after a handled failure, and can be absent
// after a crash between registration and replication.
function mirrorDue(state: Catalog, now: number) {
  return !!mirror && (state.retryMirror ?? 0) <= now && state.entries.some((e) => e.mirrored === false);
}

export async function runDue(state: Catalog, parent: string, now = Date.now()) {
  const policy = settings();
  const reports: JobResult[] = [];
  if (pending(state)) return reports;
  if (mirrorDue(state, now)) {
    for (const entry of state.entries) {
      if (entry.mirrored !== false) continue;
      try {
        await mirrorArchive(state, entry);
      } catch (error) {
        state.retryMirror = now + 900000;
        const problem = entry.id + " " + publicError(error);
        history(state, "mirror", false, problem);
        reports.push({ job: "mirror", ok: false, problem });
      }
    }
    if (!state.entries.some((e) => e.mirrored === false)) {
      delete state.retryMirror;
      history(state, "mirror", true, "Mirror is up to date.");
      reports.push({ job: "mirror", ok: true });
    }
  }
  if (!policy.enabled) return reports;
  const order = (job: BackupSchedule) => (job.profile === "test" ? 2 : job.profile === "full" ? 0 : 1);
  for (const j of policy.jobs.slice().sort((a, b) => order(a) - order(b))) {
    if (nextRun(j, state, now) > now) continue;
    const scratch = fs.mkdtempSync(path.join(parent, "schedule-"));
    try {
      if (j.profile === "test") {
        const local = currentInstance();
        const latest = state.entries.find(
          (e) => local && e.instance === local && !e.room && (e.profile === "full" || e.profile === "differential")
        );
        if (!latest) throw Error("No recovery point for the scheduled test.");
        const { details } = await verifyEntry(
          state,
          latest,
          sourceFor(state, latest.id),
          path.join(scratch, "test"),
          scratch
        );
        requireComplete(details);
        reports.push({ job: j.id, ok: true, entry: latest });
      } else {
        const entry = await create(
          state,
          scratch,
          { profile: j.profile, label: j.id, logs: j.logs },
          "scheduled",
          j.keepDays
        );
        reports.push({ job: j.id, ok: true, entry });
        if (entry.mirrored === false)
          reports.push({ job: "mirror", ok: false, problem: "Mirror pending for " + entry.id + ". See Activity." });
      }
      markRun(j, state, now, true);
      save(state);
    } catch (error) {
      markRun(j, state, now, false);
      history(state, j.id, false, publicError(error));
      reports.push({ job: j.id, ok: false, problem: publicError(error) });
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
  return reports;
}

export function previousBuild() {
  const saved = readJson<Partial<NonNullable<CaptureOptions["build"]>>>(path.join(control, "build.json"), {});
  return { build: saved.build ?? "unknown", version: saved.version ?? "unknown", runtime: saved.runtime };
}
export function due() {
  const policy = settings();
  if (!policy.enabled && !mirror) return false;
  const state = catalog(),
    now = Date.now();
  if (pending(state)) return false;
  if (mirrorDue(state, now)) return true;
  if (!policy.enabled) return false;
  return policy.jobs.some((j) => nextRun(j, state, now) <= now);
}
