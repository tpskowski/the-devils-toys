import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { type MaintenanceState, refreshMaintenance } from "./index.js";
import "../styles/maintenance.css";

interface Availability extends MaintenanceState {
  isAdmin: boolean;
  readRevision: number;
}

export const MaintenanceContext = createContext<Availability>({
  enabled: false,
  message: "",
  isAdmin: false,
  readRevision: 0
});

/** Use as a dependency for reads only. Null suspends reads during a pause. */
export function useMaintenanceReadKey() {
  const { enabled, isAdmin, readRevision } = useContext(MaintenanceContext);
  return enabled && !isAdmin ? null : readRevision;
}

/** Retry an interrupted first GET, but leave a loaded document or form in
 * place. Each app supplies its usual API client, including its access checks. */
export function useInitialGet<T>(api: (path: string, init: RequestInit) => Promise<T>, path: string) {
  const readKey = useMaintenanceReadKey();
  const [result, setResult] = useState<{ path: string; data: T }>();
  const [error, setError] = useState("");
  const loaded = result?.path === path;
  useEffect(() => {
    if (readKey === null || loaded) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    api(path, { signal })
      .then((data) => {
        if (!signal.aborted) setResult({ path, data });
      })
      .catch((cause: Error) => {
        if (!signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [api, path, readKey, loaded]);
  return { data: loaded ? result.data : undefined, error };
}

/** Covers standalone pages too. Keep an open editor mounted so a pause
 * neither discards its draft nor resubmits its last request on recovery. */
export function MaintenanceBoundary({
  app,
  recovery,
  children
}: {
  app: string;
  recovery?: boolean;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<Availability>();
  const [started, setStarted] = useState(false);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let pending: AbortController | undefined;
    let timer: number;
    let blockedRead = false;
    let lastProbe = -Infinity;
    function readFailed() {
      blockedRead = true;
      // Coalesce parallel failures. If the status and application servers
      // disagree, let the normal poll handle the next retry.
      if (performance.now() - lastProbe < 1000) return;
      lastProbe = performance.now();
      void check();
    }
    async function check() {
      window.clearTimeout(timer);
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch("/api/maintenance", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const next: Omit<Availability, "readRevision"> = await response.json();
        if (controller.signal.aborted) return;
        if (typeof next.enabled !== "boolean") throw new Error();
        setOffline(false);
        // Even if no poll saw the pause, a blocked read needs another turn.
        // A visible pause already changes the read key to null and back.
        const retry = blockedRead && (!next.enabled || next.isAdmin);
        blockedRead = false;
        setStatus((current) => {
          if (
            !retry &&
            current?.enabled === next.enabled &&
            current.message === next.message &&
            current.isAdmin === next.isAdmin
          )
            return current;
          return { ...next, readRevision: (current?.readRevision ?? 0) + (retry ? 1 : 0) };
        });
        if (!next.enabled || next.isAdmin || recovery) setStarted(true);
      } catch {
        // A proxy or a restarting server must never lift a known pause.
        if (pending === controller) setOffline(true);
      } finally {
        window.clearTimeout(timeout);
        // Tables runs independently, and visitors and standalone pages have no socket.
        if (pending === controller) timer = window.setTimeout(check, 4000);
      }
    }
    void check();
    window.addEventListener("maintenance-change", check);
    window.addEventListener("maintenance-read-blocked", readFailed);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      pending?.abort();
      pending = undefined;
      window.clearTimeout(timer);
      window.removeEventListener("maintenance-change", check);
      window.removeEventListener("maintenance-read-blocked", readFailed);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [recovery]);

  if (!status)
    return (
      <main className="maintenance-loading" role="status">
        {offline ? (
          <>
            Waiting for the server. <button onClick={refreshMaintenance}>Retry now</button>
          </>
        ) : (
          "Connecting…"
        )}
      </main>
    );
  return (
    <MaintenanceContext.Provider value={status}>
      {started && children}
      {status.enabled && (status.isAdmin || recovery) && (
        <div role="status" className="maintenance-banner">
          Maintenance active
        </div>
      )}
      {status.enabled && !status.isAdmin && !recovery && (
        <MaintenancePage app={app} message={status.message} offline={offline} />
      )}
    </MaintenanceContext.Provider>
  );
}

export function MaintenancePage({ app, message, offline }: { app: string; message: string; offline?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
      });
      const result = await response.json();
      if (response.ok && result.account?.isAdmin) window.location.assign("/");
      else
        setError(
          result.code === "MAINTENANCE"
            ? "Only administrators can sign in during maintenance."
            : (result.error ?? "Sign-in failed.")
        );
    } catch {
      setError("The server could not be reached. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="maintenance-page"
      ref={dialog}
      aria-labelledby="pause-title"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="maintenance-content">
        <p className="maintenance-brand">{app}</p>
        <h1 id="pause-title">Maintenance in progress</h1>
        <p className="maintenance-reason" role="status">
          {message}
        </p>
        <p>
          Keep this tab open. Access will return automatically. If a save failed, review your draft and save it again
          when maintenance ends.
        </p>
        {offline && <p role="alert">Waiting for the server to reconnect.</p>}
        <button type="button" className="maintenance-check" onClick={refreshMaintenance}>
          Check again
        </button>
        <details>
          <summary>Administrator sign-in</summary>
          <form onSubmit={signIn}>
            <label>
              Username
              <input name="username" autoComplete="username" required />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            {error && <p role="alert">{error}</p>}
            <button disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          </form>
        </details>
      </div>
    </dialog>
  );
}
