import { useEffect, useId, useState, type ReactNode } from "react";
import { BookOpen } from "lucide-react";
import {
  coreDifficultyLabel,
  type KeptMatchingResult,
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

export function MatchingResultHeading({ children, rule }: { children: ReactNode; rule: "conversion" | "extra" }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const title = rule === "conversion" ? "Success conversion" : "Spending extra successes";
  return (
    <>
      <div className="matching-result-heading">
        <strong>{children}</strong>
        <button
          type="button"
          className="dice-rules-icon"
          aria-label={title}
          aria-expanded={open}
          aria-controls={panelId}
          title={title}
          onClick={() => setOpen(!open)}
        >
          <BookOpen aria-hidden="true" />
        </button>
      </div>
      <section className="matching-result-rules" id={panelId} aria-label={title} hidden={!open}>
        <h4>{title}</h4>
        {rule === "conversion" ? (
          <>
            <p>Combine three successes to go up a level, or split one into three at the level below.</p>
            <table>
              <thead>
                <tr>
                  <th scope="col">Three successes</th>
                  <th scope="col">One success</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>3 Basic</td>
                  <td>1 Critical</td>
                </tr>
                <tr>
                  <td>3 Critical</td>
                  <td>1 Extreme</td>
                </tr>
                <tr>
                  <td>3 Extreme</td>
                  <td>1 Impossible</td>
                </tr>
              </tbody>
            </table>
          </>
        ) : (
          <>
            <p>Spend what’s left after meeting the difficulty.</p>
            <ul>
              <li>
                <strong>Basic:</strong> Take a Quick Action, like grabbing an item or reaching partial cover.
              </li>
              <li>
                <strong>Critical:</strong> Take a Full Action, like finding a clue or reaching total cover.
              </li>
              <li>
                <strong>Extreme:</strong> Take a Cool Action, like pulling off a difficult stunt.
              </li>
            </ul>
            <p>
              You can share an extra success with an ally who failed the same challenge. You can also spend an extra
              Quick Action to activate a Feat that calls for one.
            </p>
            <p>
              After a successful combat Reaction Roll, each extra success that meets or exceeds the enemy’s Defense can
              buy one counterattack. Against Critical Defense, you need a spare Critical success or better.
            </p>
          </>
        )}
      </section>
    </>
  );
}

export function KeptMatchingRollCard({ result }: { result: KeptMatchingResult }) {
  const { assessment, remaining, notes } = result;
  const title = result.turn === "reaction" ? "Reaction Roll" : "Action Roll";
  return (
    <section className="chat-roll-follow-up chat-roll-kept dice-builder" aria-label={`Kept ${title}`}>
      <header className="chat-roll-header">
        <h3>{title}</h3>
        <small>{result.automatic ? "Auto-kept" : "Kept"}</small>
      </header>
      <div>
        <MatchingResultHeading rule="conversion">{result.label}</MatchingResultHeading>
        <MatchingDiceFaces pool={result.pool} successes={result.successes} />
        {result.gamble && <p>Gamble: {result.snakeEyes} Snake Eyes</p>}
      </div>
      {(assessment || Boolean(remaining?.length)) && (
        <div>
          {assessment && (
            <MatchingResultHeading rule="extra">
              {coreDifficultyLabel(assessment.difficulty)} · {assessment.label}
            </MatchingResultHeading>
          )}
          {remaining?.length ? (
            <p>
              {!assessment || assessment.met === assessment.required ? "Available successes" : "Smaller successes"}:{" "}
              {remaining.join(" + ")}
            </p>
          ) : null}
        </div>
      )}
      {notes && <small>{notes}</small>}
    </section>
  );
}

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
        <MatchingResultHeading rule="conversion">{roll.label}</MatchingResultHeading>
        <MatchingDiceFaces pool={roll.pool} successes={roll.successes} />
        {roll.gamble && <p>Gamble: {roll.snakeEyes} Snake Eyes</p>}
      </div>
      {roll.assessment && (
        <div>
          <MatchingResultHeading rule="extra">
            {coreDifficultyLabel(roll.assessment.difficulty)} · {roll.assessment.label}
          </MatchingResultHeading>
          {roll.assessment.remaining.length > 0 && (
            <p>
              {roll.assessment.met === roll.assessment.required ? "Available successes" : "Smaller successes"}:{" "}
              {roll.assessment.remaining.join(" + ")}
            </p>
          )}
        </div>
      )}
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
