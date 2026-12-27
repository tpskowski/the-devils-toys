import { useEffect, useState, type FormEvent } from "react";
import {
  Archive,
  ArrowDownToLine,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  DatabaseBackup,
  FileCheck2,
  FolderLock,
  History,
  LockKeyhole,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload
} from "lucide-react";
import type {
  BackupDashboard,
  BackupPreview,
  BackupProfile,
  BackupRoom,
  BackupSchedule,
  BackupSettings,
  BackupSummary
} from "@devils-toys/shared";
import { api } from "./api";
import "./backups.css";

const endpoint = "/api/admin/backups";
const profiles: Record<BackupProfile, string> = {
  full: "Complete",
  differential: "Differential",
  compact: "Compact",
  database: "Database only"
};
const tips: Record<BackupProfile, string> = {
  full: "Database, installed systems and all original media in one archive.",
  differential:
    "Database, systems, Markdown and media changes since the last complete backup. The first run creates a complete backup.",
  compact: "Database, systems and Markdown handouts. Other uploads require a separate copy for recovery.",
  database: "Database and file inventory. Keep a separate copy of the matching systems and uploads."
};
const plural = (count: number, unit: string) => count + " " + unit + (count === 1 ? "" : "s");
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const bytes = (n: number) => {
  const k = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return Number((n / 1024 ** k).toFixed(1)) + " " + ["B", "KiB", "MiB", "GiB", "TiB"][k];
};
const when = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const body = (value: unknown, method = "POST") => ({ method, body: JSON.stringify(value) });
type Run = (title: string, task: () => Promise<string>) => Promise<void>;

export function BackupsManagement({ rooms }: { rooms: BackupRoom[] }) {
  const [data, setData] = useState<BackupDashboard>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState("");
  const [section, setSection] = useState<"points" | "schedule" | "history">("points");
  async function load() {
    setData(await api<BackupDashboard>(endpoint));
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    const timer = setInterval(
      () => {
        if (!busy) load().catch((e) => setError(e.message));
      },
      data?.running ? 4000 : 60000
    );
    return () => clearInterval(timer);
  }, [busy, data?.running]);
  const run: Run = async (title, task) => {
    setError("");
    setNotice("");
    setBusy(title);
    try {
      setNotice(await task());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load().catch((e) => setError(e.message));
      setBusy("");
    }
  };
  if (!data) return <div className="management-loading">{error || "Checking recovery points…"}</div>;
  const last = data.entries.find((e) => e.local && e.status === "complete" && !e.room && !e.missing);
  const next = data.upcoming.slice().sort((a, b) => a.at.localeCompare(b.at))[0];
  const sizes = data.sizes;
  const inactive = !!(busy || data.running);
  const retries = data.upcoming.filter((job) => job.retry);
  const warnings = data.entries.filter((e) => e.missing || e.status === "invalid" || e.mirrored === false);
  return (
    <div className="backup-workspace">
      <div className="backup-stats">
        <div>
          <span className="eyebrow">Last verified server backup</span>
          <strong>{last ? when(last.created) : "None yet"}</strong>
          <small>{last ? profiles[last.profile] + " · " + bytes(last.size) : "Start with a complete backup."}</small>
        </div>
        <div>
          <span className="eyebrow">Next job</span>
          <strong>{next ? when(next.at) : "No schedule"}</strong>
          <small>
            {next ? next.id + (next.retry ? " · retry" : " · local time") : "Use Schedule to automate recovery."}
          </small>
        </div>
        <div>
          <span className="eyebrow">Storage</span>
          <strong>{bytes(sizes.available)} free</strong>
          <small>
            {data.external ? "Custom directory" : "On the data volume"} · {data.encrypted ? "Encrypted" : "Unencrypted"}
            {data.mirror ? " · Mirror configured" : ""}
          </small>
        </div>
      </div>
      {data.pending && (
        <div className="backup-alert" role="alert">
          <strong>Restore queued for {data.pending.roomId ? "room " + data.pending.roomId : "the whole server"}</strong>
          <p>
            Stop both services, then start them before {when(data.pending.until)}. Changes in the selected scope since
            the backup will be replaced. A rollback copy will remain on the host.
          </p>
          <button
            className="secondary-button"
            disabled={inactive}
            onClick={() =>
              run("Cancelling", async () => {
                await api(endpoint + "/cancel", body({}));
                return "Restore cancelled.";
              })
            }
          >
            Cancel restore
          </button>
        </div>
      )}
      {(warnings.length > 0 || retries.length > 0 || data.history[0]?.ok === false) && (
        <div className="backup-alert">
          <ShieldAlert size={16} /> {warnings.length ? plural(warnings.length, "recovery point") + " to review. " : ""}
          {retries.length > 0 && "Waiting to retry " + retries.map((job) => job.id).join(", ") + ". "}
          {data.history[0]?.ok === false && data.history[0].message}
        </div>
      )}
      <div className="backup-switch">
        <button type="button" aria-pressed={section === "points"} onClick={() => setSection("points")}>
          <Archive size={16} />
          Recovery points
        </button>
        <button type="button" aria-pressed={section === "schedule"} onClick={() => setSection("schedule")}>
          <CalendarClock size={16} />
          Schedule
        </button>
        <button type="button" aria-pressed={section === "history"} onClick={() => setSection("history")}>
          <History size={16} />
          Activity
        </button>
        <button
          type="button"
          aria-label="Refresh backup status"
          disabled={!!busy}
          onClick={() => run("Refreshing", async () => "")}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      {(error || notice || inactive) && (
        <p className="backup-message" role={error ? "alert" : "status"}>
          {error || busy || data.running || notice}
        </p>
      )}
      {section === "points" && (
        <>
          <CreateBackup data={data} rooms={rooms} disabled={inactive} run={run} select={setOpen} />
          <div className="backup-heading">
            <h2>Saved backups</h2>
            <small>{data.entries.length} total</small>
          </div>
          {!data.entries.length && (
            <div className="backup-empty">
              <DatabaseBackup size={28} />
              <div>
                <strong>No saved backups</strong>
                <p>Once you save a backup here, you can verify its contents and preview a recovery.</p>
              </div>
            </div>
          )}
          {data.entries.map((entry) => (
            <BackupRow
              key={entry.id}
              entry={entry}
              data={data}
              run={run}
              disabled={inactive}
              expanded={open === entry.id}
              select={setOpen}
            />
          ))}
          <details className="backup-import">
            <summary>Import a backup</summary>
            <p>
              For a differential backup, import the complete base first. The host key must match the archive. Restore
              trusted plaintext archives directly with the host CLI.
            </p>
            {data.encrypted ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  run("Checking and importing…", async () => {
                    const saved = await api<BackupSummary>(endpoint + "/import", { method: "POST", body: form });
                    setOpen(saved.id);
                    return "Backup imported.";
                  });
                }}
              >
                <input type="file" name="archive" aria-label="Encrypted archive" accept=".enc" required />
                <button className="secondary-button" disabled={inactive}>
                  <Upload size={15} />
                  Import encrypted archive
                </button>
              </form>
            ) : (
              <code>npm run backup -- import &lt;archive&gt;</code>
            )}
          </details>
        </>
      )}
      {section === "schedule" && (
        <Schedules key={JSON.stringify(data.settings)} data={data} run={run} disabled={inactive} />
      )}
      {section === "history" && (
        <div className="backup-history">
          <h2>Recent activity</h2>
          {!data.history.length && <p>No activity recorded.</p>}
          {data.history.map((event, i) => (
            <div key={i}>
              <time>{when(event.at)}</time>
              <strong>
                {event.ok ? "OK" : "Review"} · {event.action}
              </strong>
              <span>{event.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CreateBackup({
  data,
  rooms,
  run,
  disabled,
  select
}: {
  data: BackupDashboard;
  rooms: BackupRoom[];
  run: Run;
  disabled: boolean;
  select: (id: string) => void;
}) {
  const [profile, setProfile] = useState<BackupProfile>("full");
  const [scope, setScope] = useState("");
  const [label, setLabel] = useState("");
  const [logs, setLogs] = useState(false);
  const { database, systems, uploads } = data.sizes;
  function submit(e: FormEvent) {
    e.preventDefault();
    run("Saving and verifying…", async () => {
      const result = await api<BackupSummary>(
        endpoint,
        body({ profile, roomId: scope ? Number(scope) : undefined, label, logs })
      );
      select(result.id);
      setLabel("");
      return profiles[result.profile] + " backup saved. " + (result.problem ?? "Test restore passed.");
    });
  }
  return (
    <form className="backup-create" onSubmit={submit}>
      <div className="backup-heading">
        <h2>New recovery point</h2>
        <small>{bytes(database + systems + uploads + (logs ? data.sizes.logs : 0))} source data</small>
      </div>
      <div className="backup-breakdown">
        {[
          ["Database", database],
          ["Systems", systems],
          ["Uploads", uploads],
          ["Logs", data.sizes.logs]
        ].map(([label, n]) => (
          <span key={label}>
            {label} <b>{bytes(Number(n))}</b>
          </span>
        ))}
      </div>
      <div className="backup-fields">
        <label>
          Recovery scope
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              if (e.target.value && !scope) setProfile("differential");
            }}
          >
            <option value="">Whole server</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                Room · {r.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Backup profile
          <select value={profile} onChange={(e) => setProfile(e.target.value as BackupProfile)}>
            {Object.entries(profiles)
              .filter(([id]) => !scope || ["full", "differential"].includes(id))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Label
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={100}
            placeholder="Optional session name"
          />
        </label>
        <button className="primary-button" disabled={disabled}>
          <Plus size={17} />
          {scope ? "Save room point" : "Create backup"}
        </button>
      </div>
      <div className="backup-note">
        <p>{tips[profile]}</p>
        <label>
          <input type="checkbox" checked={logs} onChange={(e) => setLogs(e.target.checked)} /> Include logs
        </label>
      </div>
      {scope && (
        <p className="backup-alert">
          Only this room can be restored from the point. Its archive contains private data for the whole server. Keep it
          with your server backups.
        </p>
      )}
    </form>
  );
}

function BackupRow({
  entry,
  data,
  run,
  expanded,
  disabled,
  select
}: {
  entry: BackupSummary;
  data: BackupDashboard;
  run: Run;
  expanded: boolean;
  disabled: boolean;
  select: (id: string) => void;
}) {
  const url = endpoint + "/" + entry.id;
  const [preview, setPreview] = useState<BackupPreview>();
  const [room, setRoom] = useState(entry.room?.id);
  const [action, setAction] = useState<"download" | "delete" | "restore">();
  const base = data.entries.find((e) => e.id === entry.base);
  const locked = data.entries.some((e) => e.base === entry.id) || data.pending?.id === entry.id;
  const status = entry.missing ? "missing" : entry.status;
  const canRestore =
    entry.status === "complete" &&
    preview?.status === "complete" &&
    preview.room?.id === room &&
    !data.pending &&
    !entry.missing;
  function review(id?: number) {
    setRoom(id);
    setAction(undefined);
    setPreview(undefined);
    run("Testing recovery on a separate copy…", async () => {
      const result = await api<BackupPreview>(url + "/verify", body({ roomId: id }));
      setPreview(result);
      return result.status === "complete"
        ? "Recovery test passed. Live data is unchanged."
        : "Check the recovery report.";
    });
  }
  function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get("password");
    const task = action;
    e.currentTarget.reset();
    run("Confirming…", async () => {
      if (task === "restore" && canRestore) {
        await api(url + "/restore", body({ password, roomId: room, digest: preview.digest }));
        setAction(undefined);
        return "Restore queued for the next restart.";
      }
      if (task === "delete") {
        await api(url, body({ password }, "DELETE"));
        select("");
        return "Backup removed from this host.";
      }
      if (task === "download") {
        await api(url + "/download", body({ password }));
        setAction(undefined);
        window.location.assign(url + "/download");
        return "Download authorized. Store the archive securely.";
      }
      throw Error("Review this recovery point again.");
    });
  }
  const title = entry.label || entry.room?.name || profiles[entry.profile] + " backup";
  return (
    <article className="backup-row">
      <button
        className="backup-row-summary"
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          setAction(undefined);
          select(expanded ? "" : entry.id);
        }}
      >
        <ChevronDown size={18} />
        <span>
          <strong>{title}</strong>
          <small>
            {when(entry.created)} · {entry.room ? "Room · " + entry.room.name : entry.reason}
          </small>
        </span>
        <span>{profiles[entry.profile]}</span>
        <span>{bytes(entry.size)}</span>
        <span className={"backup-status " + status}>
          {status === "complete" ? <CheckCircle2 size={15} /> : <ShieldAlert size={15} />}
          {status}
        </span>
      </button>
      {expanded && (
        <div className="backup-detail">
          {entry.local === false && (
            <p>This archive belongs to another installation or needs verification to identify its source.</p>
          )}
          <small>
            <code>{entry.id}</code> · {entry.encrypted ? "Encrypted" : "Unencrypted"} ·{" "}
            {entry.protected
              ? "Kept until removed"
              : entry.expires
                ? "Retained at least until " + when(entry.expires)
                : "Automatic retention"}
          </small>
          {entry.room && (
            <p>
              Room-only recovery for <b>{entry.room.name}</b>. The archive contains the private server snapshot.
            </p>
          )}
          {entry.base && (
            <p>
              Keep both archives. Requires{" "}
              <button className="backup-link" type="button" onClick={() => select(entry.base!)}>
                {base ? "complete backup from " + when(base.created) : entry.base}
              </button>
              .
            </p>
          )}
          {entry.mirrored === false && <p role="alert">The second copy failed. Check the mirror destination.</p>}
          {entry.problem && <p>{entry.problem}</p>}
          <div className="backup-actions">
            <button
              className="secondary-button"
              disabled={disabled || entry.missing}
              onClick={() => review(entry.room?.id)}
            >
              <FileCheck2 size={16} />
              Verify & preview
            </button>
            <button
              className="secondary-button"
              disabled={disabled || entry.missing}
              onClick={() => setAction("download")}
            >
              <ArrowDownToLine size={16} />
              Download
            </button>
            <button
              className="secondary-button"
              disabled={disabled || locked}
              title={locked ? "Another recovery depends on this backup." : ""}
              onClick={() => setAction("delete")}
            >
              <Trash2 size={15} />
              Remove
            </button>
          </div>
          {preview && (
            <div className="backup-preview">
              <h3>{preview.status === "complete" ? "Verified on a separate copy" : "Recovery blocked"}</h3>
              {preview.problem && <p>{preview.problem}</p>}
              <p>
                {plural(preview.rooms.length, "room")} · {plural(preview.counts.accounts, "account")} ·{" "}
                {plural(preview.counts.characters, "character")} · {plural(preview.counts.messages, "message")} ·{" "}
                {preview.counts.includedUploads} of {plural(preview.counts.uploads, "upload")} stored here
              </p>
              <details>
                <summary>Application and system versions</summary>
                <p>
                  Build <code>{preview.build}</code> · TDT {preview.version} · {bytes(preview.bytes)} expanded ·{" "}
                  {preview.logs ? "Includes logs" : "Logs excluded"}
                </p>
                <p>
                  {preview.runtime && (
                    <>
                      Node.js {preview.runtime.node} · SQLite {preview.runtime.sqlite} ·{" "}
                    </>
                  )}
                  Database schema <code>{preview.schema}</code>
                </p>
                {preview.systems.map((s) => (
                  <p key={s.id}>
                    <b>{s.name}</b> · {s.version || "Unversioned"}
                    {s.retired ? " · Retired" : ""}
                    {s.source ? " · " + s.source.repository + " @ " + (s.source.revision || s.source.ref) : ""} ·{" "}
                    <code>{s.hash.slice(0, 12)}</code>
                  </p>
                ))}
              </details>
              {preview.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
              <div className="backup-actions">
                {!entry.room && (
                  <label>
                    Restore scope
                    <select
                      disabled={disabled}
                      value={room ?? ""}
                      onChange={(e) => review(Number(e.target.value) || undefined)}
                    >
                      <option value="">Whole server</option>
                      {preview.rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          Room · {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  className="primary-button"
                  disabled={disabled || !canRestore}
                  onClick={() => setAction("restore")}
                >
                  {room ? "Restore room…" : "Restore server…"}
                </button>
              </div>
            </div>
          )}
          {action && (
            <form key={action} onSubmit={confirm} className="backup-confirm">
              <p>
                <LockKeyhole size={15} />{" "}
                {action === "download"
                  ? "This file contains private data for the entire installation."
                  : action === "delete"
                    ? "Permanently remove this local archive?"
                    : "At the next restart, replace " +
                      (preview?.room ? "only " + preview.room.name : "all server data") +
                      " with this backup. " +
                      (room
                        ? "Shared characters keep their current sheets."
                        : "Everyone will need to sign in again. Pending invitations will be revoked.")}
              </p>
              <div className="backup-actions">
                <label>
                  Administrator password
                  <input type="password" name="password" autoComplete="current-password" maxLength={1024} required />
                </label>
                <button className="primary-button" disabled={disabled || (action === "restore" && !canRestore)}>
                  {action === "restore" ? "Queue restore" : action === "delete" ? "Delete archive" : "Start download"}
                </button>
                <button className="secondary-button" type="button" onClick={() => setAction(undefined)}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

function Schedules({ data, run, disabled }: { data: BackupDashboard; run: Run; disabled: boolean }) {
  const [policy, setPolicy] = useState<BackupSettings>(data.settings);
  function update(values: Partial<BackupSettings>) {
    setPolicy((old) => ({ ...old, ...values }));
  }
  function edit(index: number, values: Partial<BackupSchedule>) {
    update({ jobs: policy.jobs.map((job, i) => (i === index ? { ...job, ...values } : job)) });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    run("Saving schedule…", async () => {
      await api(endpoint + "/settings", body(policy, "PUT"));
      return "Backup policy saved.";
    });
  }
  return (
    <form className="backup-schedule" onSubmit={submit}>
      <div className="backup-heading">
        <h2>Automatic backups</h2>
        <label>
          <input type="checkbox" checked={policy.enabled} onChange={(e) => update({ enabled: e.target.checked })} />{" "}
          Enable schedule
        </label>
      </div>
      <p>
        Times use UTC. A missed job runs once when the game server comes back. Each differential needs its complete
        base, which is kept automatically.
      </p>
      {policy.jobs.map((j, index) => (
        <fieldset key={j.id}>
          <legend>{j.id}</legend>
          <div className="backup-fields">
            <label>
              Job
              <select
                value={j.profile}
                onChange={(e) => edit(index, { profile: e.target.value as BackupSchedule["profile"] })}
              >
                {Object.entries(profiles).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
                <option value="test">Recovery test</option>
              </select>
            </label>
            <label>
              Time (UTC)
              <input type="time" required value={j.time} onChange={(e) => edit(index, { time: e.target.value })} />
            </label>
            {j.profile !== "test" && (
              <label>
                Keep days
                <input
                  type="number"
                  required
                  min={1}
                  max={36500}
                  value={j.keepDays || ""}
                  onChange={(e) => edit(index, { keepDays: Number(e.target.value) })}
                />
              </label>
            )}
            <button
              type="button"
              className="secondary-button"
              onClick={() => update({ jobs: policy.jobs.filter((job) => job !== j) })}
            >
              <Trash2 size={15} />
              Remove job
            </button>
          </div>
          <div className="backup-days">
            {days.map((day, i) => (
              <label key={day}>
                <input
                  type="checkbox"
                  checked={j.days.includes(i)}
                  onChange={(e) =>
                    edit(index, { days: e.target.checked ? [...j.days, i] : j.days.filter((d) => d !== i) })
                  }
                />
                {day}
              </label>
            ))}
            {j.profile !== "test" && (
              <label>
                <input type="checkbox" checked={j.logs} onChange={(e) => edit(index, { logs: e.target.checked })} />
                Include logs
              </label>
            )}
          </div>
          <small>
            {j.profile === "test"
              ? "Rebuild the latest server recovery point in isolation and check its dependencies."
              : tips[j.profile]}
          </small>
        </fieldset>
      ))}
      <button
        type="button"
        className="secondary-button"
        onClick={() => {
          let i = 1;
          while (policy.jobs.some((j) => j.id === "job-" + i)) i++;
          update({
            jobs: [
              ...policy.jobs,
              { id: "job-" + i, days: [0], time: "03:00", profile: "full", keepDays: 30, logs: false }
            ]
          });
        }}
      >
        <Plus size={15} />
        Add job
      </button>
      <h3>Retention and safety copies</h3>
      <p>
        Keep the first scheduled complete backup each month. Safety copies run independently of the schedule and can
        delay an upgrade until a verified backup finishes.
      </p>
      <div className="backup-fields">
        <label>
          Monthly copies
          <input
            type="number"
            required
            min="0"
            max="1200"
            value={policy.monthly}
            onChange={(e) => update({ monthly: Number(e.target.value) })}
          />
        </label>
        <label>
          Pre-upgrade copies
          <input
            type="number"
            required
            min="1"
            max="1000"
            value={policy.keepUpgrades || ""}
            onChange={(e) => update({ keepUpgrades: Number(e.target.value) })}
          />
        </label>
        <label>
          Pre-replacement copies
          <input
            type="number"
            required
            min="1"
            max="1000"
            value={policy.keepSystems || ""}
            onChange={(e) => update({ keepSystems: Number(e.target.value) })}
          />
        </label>
      </div>
      <div className="backup-days">
        <label>
          <input
            type="checkbox"
            checked={policy.beforeUpgrade}
            onChange={(e) => update({ beforeUpgrade: e.target.checked })}
          />{" "}
          Before application upgrades
        </label>
        <label>
          <input
            type="checkbox"
            checked={policy.beforeSystem}
            onChange={(e) => update({ beforeSystem: e.target.checked })}
          />{" "}
          Before system replacement
        </label>
      </div>
      <div className="backup-actions">
        <button className="primary-button" disabled={disabled}>
          Save schedule
        </button>
      </div>
      <p>
        <FolderLock size={16} />{" "}
        {data.encrypted
          ? "The host encrypts archives before storage."
          : "Set DEVILS_TOYS_BACKUP_KEY_FILE on the host to encrypt archives."}{" "}
        {data.external ? "The host controls the destination." : "Store a second copy off the data volume."}
      </p>
    </form>
  );
}
