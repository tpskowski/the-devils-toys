import { useState } from "react";
import { checkProfile, type DccAdvancement, dccInteger, thiefResult, type ChatMessage } from "@devils-toys/shared";
import { api } from "./api";
import "./DccThiefLuck.css";

export function DccThiefLuck({
  message,
  onRolled
}: {
  message: ChatMessage;
  onRolled: (message: ChatMessage) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState<number>();
  const [points, setPoints] = useState("1");
  const [error, setError] = useState("");
  const skill = message.dccSkill;
  if (!skill || skill.sourceId) return null;
  if (skill.spent)
    return (
      <small>
        Burned {skill.spent} Luck · Revised total {thiefResult({ ...skill, total: skill.revisedTotal ?? skill.total })}
      </small>
    );
  if (!skill.luckDie) return <small>Set a Luck die on the sheet before rolling to enable Luck.</small>;
  const remaining = (available ?? 0) - Number(points);
  async function open() {
    setBusy(true);
    setError("");
    try {
      const { characters, dccAdvancement } = await api<{
        dccAdvancement?: DccAdvancement;
        characters: { id: number; sheet: Record<string, unknown> }[];
      }>(`/api/rooms/${message.roomId}/characters`);
      const sheet = characters.find((c) => c.id === skill?.character)?.sheet;
      const luck = dccInteger(sheet?.luck);
      if (!sheet || !dccAdvancement || !checkProfile(dccAdvancement, sheet).skills || luck === undefined || luck < 1)
        throw new Error("No Luck available for this character.");
      setAvailable(luck);
      setPoints("1");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="dcc-thief-luck">
      {available === undefined ? (
        <button className="secondary-button" disabled={busy} type="button" onClick={() => void open()}>
          Burn Luck
        </button>
      ) : (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            setBusy(true);
            setError("");
            try {
              const result = await api<{ message: ChatMessage }>(
                `/api/rooms/${message.roomId}/thief-checks/${message.id}/luck`,
                {
                  method: "POST",
                  body: JSON.stringify({ points: Number(points) })
                }
              );
              onRolled(result.message);
            } catch (cause) {
              setError((cause as Error).message);
              setAvailable(undefined);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Luck points{" "}
            <input
              autoFocus
              type="number"
              min={1}
              max={Math.min(20, available)}
              required
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              disabled={busy}
            />{" "}
            of {available}
          </label>
          <small>
            Once per check. {remaining >= 0 && Number(points) > 0 && `${remaining} Luck remaining after this roll.`}
          </small>
          <footer>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setAvailable(undefined)}>
              Cancel
            </button>
            <button type="submit" className="primary-button" disabled={busy || !points || remaining < 0}>
              Burn {points} · Roll {points}
              {skill.luckDie}
            </button>
          </footer>
        </form>
      )}
      {error && <small role="alert">{error}</small>}
    </section>
  );
}
