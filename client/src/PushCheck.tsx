import { useState } from "react";
import type { ChatMessage } from "@devils-toys/shared";
import { api } from "./api";

type Choice = { key: string; label: string; conditions: { key: string; label: string }[] };

export function PushCheck({ message, onRolled }: { message: ChatMessage; onRolled: (result: ChatMessage) => void }) {
  const [options, setOptions] = useState<Choice[]>();
  const [side, setSide] = useState("");
  const [condition, setCondition] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const path = `/api/rooms/${message.roomId}/rolls/${message.private ? "private" : "public"}/${message.id}/push`;
  const selected = options?.find((option) => option.key === side) ?? options?.[0];
  async function review() {
    setBusy(true);
    setError("");
    try {
      setOptions((await api<{ options: Choice[] }>(path)).options);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!selected || !condition || !reason.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ message: ChatMessage }>(path, {
        method: "POST",
        body: JSON.stringify({ side: selected.key, condition, reason })
      });
      onRolled(result.message);
      setOptions(undefined);
      setCondition("");
      setReason("");
    } catch (e) {
      setError((e as Error).message);
      setOptions(undefined);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      {!options && (
        <button disabled={busy} onClick={() => void review()}>
          Review push
        </button>
      )}
      {options && (
        <fieldset disabled={busy}>
          <legend>Push check</legend>
          {selected ? (
            <>
              <label>
                Character and check
                <select
                  value={selected.key}
                  onChange={(e) => {
                    setSide(e.target.value);
                    setCondition("");
                  }}
                >
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Condition
                <select value={condition} onChange={(e) => setCondition(e.target.value)}>
                  <option value="">Choose a condition</option>
                  {selected.conditions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                How does the effort cause this condition?
                <input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button disabled={!condition || !reason.trim()} onClick={() => void apply()}>
                Push and apply condition
              </button>
            </>
          ) : (
            <p>No eligible side or condition is available to you.</p>
          )}
          <button onClick={() => setOptions(undefined)}>Close</button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
