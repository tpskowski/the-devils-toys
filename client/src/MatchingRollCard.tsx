import { useEffect, useState } from "react";
import {
  coreDifficultyLabel,
  type MatchingPoolResult,
  type MatchingRollMove,
  type PendingMatchingResult
} from "@devils-toys/shared";
import { api } from "./api";

export const matchingMoveLabels = {
  reroll: "Re-roll",
  "free-reroll": "Free re-roll (when allowed)",
  "all-in": "All In"
} as const;

export function MatchingDiceFaces({ pool, successes }: Pick<MatchingPoolResult, "successes"> & { pool: number[] }) {
  return (
    <p className="roll-dice-faces">
      Dice:{" "}
      {pool.map((face, index) => {
        const match = successes.findIndex((success) => success.face === face);
        return (
          <span key={index}>
            {index > 0 ? ", " : ""}
            <span data-match={match < 0 ? undefined : (match % 4) + 1}>{face}</span>
          </span>
        );
      })}
    </p>
  );
}

export function RollDeadline({ expiresAt }: { expiresAt?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiresAt) return;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [expiresAt]);
  if (!expiresAt) return null;
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return (
    <small>
      {seconds > 0
        ? `Auto-keeps in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
        : "Keeping result…"}
    </small>
  );
}

export function SharedMatchingRollCard({
  roomId,
  roll,
  canAct,
  onChanged
}: {
  roomId: number;
  roll: PendingMatchingResult;
  canAct: boolean;
  onChanged: () => void;
}) {
  const [riskFace, setRiskFace] = useState(roll.successes.length === 1 ? roll.successes[0].face : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = roll.turn === "reaction" ? "Reaction Roll" : "Action Roll";
  async function submit(move?: MatchingRollMove) {
    if (!canAct || busy) return;
    setBusy(true);
    setError("");
    const target = { token: roll.token, rollerId: roll.accountId };
    try {
      await api(`/api/rooms/${roomId}/rolls${move ? "" : "/keep"}`, {
        method: "POST",
        body: JSON.stringify(
          move
            ? { matchingFollowUp: { ...target, move, riskFace: move === "reroll" ? riskFace : undefined } }
            : { ...target, useDefaults: true }
        )
      });
      onChanged();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="chat-roll-follow-up dice-builder" aria-label={`${roll.displayName} · ${title}`}>
      <header className="chat-roll-header">
        <div>
          <h3>{title}</h3>
          <small>{roll.displayName}</small>
        </div>
        <RollDeadline expiresAt={roll.expiresAt} />
      </header>
      <div>
        <strong>{roll.label}</strong>
        <MatchingDiceFaces pool={roll.pool} successes={roll.successes} />
        {roll.gamble && <p>Gamble: {roll.snakeEyes} Snake Eyes</p>}
        {roll.assessment && (
          <p>
            {coreDifficultyLabel(roll.assessment.difficulty)} · {roll.assessment.label}
          </p>
        )}
      </div>
      {canAct && roll.moves.includes("reroll") && roll.successes.length > 1 && (
        <label>
          Success to risk
          <select
            value={riskFace ?? ""}
            disabled={busy}
            onChange={(event) => setRiskFace(Number(event.target.value) || undefined)}
          >
            <option value="">Choose a success</option>
            {roll.successes.map(({ face, level }) => (
              <option key={face} value={face}>
                {level} on {face}s
              </option>
            ))}
          </select>
        </label>
      )}
      {roll.moves.map((move) => (
        <button
          key={move}
          className="secondary-button"
          type="button"
          disabled={!canAct || busy || (move === "reroll" && !riskFace)}
          onClick={() => void submit(move)}
        >
          {matchingMoveLabels[move]}
        </button>
      ))}
      <button className="primary-button" type="button" disabled={!canAct || busy} onClick={() => void submit()}>
        Keep result
      </button>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}
