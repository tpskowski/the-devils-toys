import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { type MaintenanceState, refreshMaintenance } from "./index.js";
import "../styles/maintenance.css";

interface Availability extends MaintenanceState {
  isAdmin: boolean;
}

export const MaintenanceContext = createContext<Availability>({ enabled: false, message: "", isAdmin: false });

/** Use the same status for live reads and the overlay, including changes detected by polling. */
export function useMaintenancePaused() {
  const { enabled, isAdmin } = useContext(MaintenanceContext);
  return enabled && !isAdmin;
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
    async function check() {
      window.clearTimeout(timer);
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const response = await fetch("/api/maintenance", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const next: Availability = await response.json();
        if (controller.signal.aborted) return;
        if (typeof next.enabled !== "boolean") throw new Error();
        setOffline(false);
        setStatus((current) =>
          current?.enabled === next.enabled && current.message === next.message && current.isAdmin === next.isAdmin
            ? current
            : next
        );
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
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      pending?.abort();
      pending = undefined;
      window.clearTimeout(timer);
      window.removeEventListener("maintenance-change", check);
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
