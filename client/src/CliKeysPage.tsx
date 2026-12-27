import { useState, useEffect, type FormEvent } from "react";
import type { Account } from "@devils-toys/shared";
import { api } from "./api";
import "./cli-keys.css";

interface KeyInfo {
  id: number;
  label: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

const path = "/api/account/cli-keys";
const headers = { "X-TDT-Keys": "1" };

export function CliKeysPage({ account }: { account: Account }) {
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  async function load() {
    const result = await api<{ keys: KeyInfo[] }>(path, { headers });
    setKeys(result.keys);
  }

  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, []);

  async function update(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void update(async () => {
      const { key } = await api<{ key: string }>(path, {
        method: "POST",
        headers,
        body: JSON.stringify({ label: form.get("label"), days: Number(form.get("days")) })
      });
      setSecret(key);
      setCopied(false);
    });
  }

  return (
    <main className="cli-keys">
      <a href="/">← Return to the table</a>
      <p className="eyebrow">
        {account.username} · {account.role}
      </p>
      <h1>CLI keys</h1>
      <p>
        Use a separate key for each device or script. A key lets its holder use your current TDT permissions for
        supported commands. Only create one for a terminal you trust.
      </p>
      {secret ? (
        <section className="stack-form">
          <label>
            Copy this key now. It will only appear once.
            <input
              aria-label="New CLI key"
              readOnly
              autoComplete="off"
              value={secret}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <p>
            Paste it into the hidden prompt from <code>tdt auth login</code>. Keep it out of commands and shared logs.
          </p>
          {navigator.clipboard && (
            <button
              className="primary-button"
              onClick={() =>
                void navigator.clipboard
                  .writeText(secret)
                  .then(() => setCopied(true))
                  .catch(() => setError("Select the key and copy it manually."))
              }
            >
              {copied ? "Copied" : "Copy key"}
            </button>
          )}
          <button className="secondary-button" onClick={() => setSecret("")}>
            Done
          </button>
        </section>
      ) : (
        <form className="stack-form" onSubmit={create}>
          <label>
            Key name
            <input name="label" required maxLength={80} placeholder="GM laptop" />
          </label>
          <label>
            Expires in
            <select name="days" defaultValue="30">
              {[7, 30, 90, 365].map((days) => (
                <option key={days} value={days}>
                  {days} days
                </option>
              ))}
            </select>
          </label>
          <button className="primary-button" disabled={busy}>
            Create key
          </button>
        </form>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <h2>Your keys</h2>
      {!keys.length && <p>No keys to manage.</p>}
      {keys.map((key) => (
        <article key={key.id}>
          <div>
            <strong>{key.label}</strong>
            <small>
              {Date.parse(key.expiresAt) <= Date.now() ? "Expired" : "Expires"}{" "}
              {new Date(key.expiresAt).toLocaleDateString()} ·{" "}
              {key.lastUsedAt ? "Last used " + new Date(key.lastUsedAt).toLocaleString() : "Never used"}
            </small>
          </div>
          <button
            className="secondary-button"
            disabled={busy || !!secret}
            onClick={() => {
              if (window.confirm("Revoke " + key.label + "? Commands using this key will stop working."))
                void update(async () => {
                  await api(path + "/" + key.id, { method: "DELETE", headers });
                });
            }}
          >
            Revoke
          </button>
        </article>
      ))}
    </main>
  );
}
