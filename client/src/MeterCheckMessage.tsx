import { useEffect, useRef, useState } from "react";
import type { ChatMessage, CharacterFieldDefinition, CoreRoulettePending } from "@devils-toys/shared";
import { SheetMeter } from "./SheetMeter";
import { playMeterSpin } from "./meter-spin";
import { meterCheckSound, unlockMeterCheckAudio, type MeterSpinAudio } from "./meter-check-audio";
import { api } from "./api";

/** Only live events animate automatically; history is a quiet, durable result. */
export function MeterCheckMessage({
  message,
  live,
  played,
  pending,
  director,
  onResolved
}: {
  message: ChatMessage;
  live: boolean;
  played: Set<number>;
  pending?: CoreRoulettePending;
  director: boolean;
  onResolved: (message: ChatMessage, checkId: string) => void;
}) {
  const result = message.meterCheck!;
  const [revealed, setRevealed] = useState(!live || played.has(message.id));
  const [progress, setProgress] = useState(0);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolutionError, setResolutionError] = useState("");
  const [rescuerId, setRescuerId] = useState<number>();
  const rescuers = pending?.rescuers ?? [];
  const chosenRescuer =
    rescuerId === undefined && rescuers.length === 1
      ? rescuers[0]
      : rescuers.find(({ characterId }) => characterId === rescuerId);
  const outcome =
    !pending && result.outcome === "Failed — awaiting rescue or the Director’s decision"
      ? "Death Roulette failed"
      : result.outcome;
  const outcomeAudio = useRef<MeterSpinAudio | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const url = (id: string) => `/api/rooms/${message.roomId}/system-sounds/${encodeURIComponent(id)}`;
  async function resolve(action: "rescued" | "left-for-dead") {
    if (!pending || resolving) return;
    if (action === "rescued" && !(director ? chosenRescuer : pending.rescuerName)) return;
    setResolving(true);
    setResolutionError("");
    try {
      const result = await api<{ message: ChatMessage }>(`/api/rooms/${message.roomId}/roulette/${pending.checkId}`, {
        method: "POST",
        body: JSON.stringify({
          action,
          rescuerCharacterId: action === "rescued" && director ? chosenRescuer?.characterId : undefined
        })
      });
      onResolved(result.message, pending.checkId);
    } catch (cause) {
      setResolutionError((cause as Error).message);
    } finally {
      setResolving(false);
    }
  }
  function play() {
    stop.current?.();
    outcomeAudio.current?.pause();
    setRevealed(false);
    setSoundBlocked(false);
    setProgress(0);
    const spinAudio = result.spinSound ? meterCheckSound(url(result.spinSound)) : null;
    outcomeAudio.current = meterCheckSound(url(result.resultSound));
    stop.current = playMeterSpin(
      spinAudio,
      setProgress,
      () => {
        setRevealed(true);
        const audio = outcomeAudio.current;
        if (audio) {
          audio.currentTime = 0;
          void audio.play().catch(() => setSoundBlocked(true));
        }
      },
      () => setSoundBlocked(true)
    );
  }
  useEffect(() => {
    let active = true;
    // Let StrictMode's first cleanup finish before claiming this live event.
    void Promise.resolve().then(() => {
      if (active && live && !played.has(message.id)) {
        played.add(message.id);
        play();
      }
    });
    return () => {
      active = false;
      stop.current?.();
      outcomeAudio.current?.pause();
    };
  }, [message.id, live, played]);
  const field: CharacterFieldDefinition = {
    key: "check",
    kind: "number",
    label: result.label,
    meter: { max: result.maximum, shape: "circle", presentation: "cylinder", caption: result.label }
  };
  return (
    <div className="meter-check-message" aria-busy={!revealed}>
      <SheetMeter
        field={field}
        id={`check-${message.id}`}
        value={revealed ? result.after : result.before}
        editing={false}
        canEdit={false}
        onChange={() => {}}
        spinProgress={progress}
        highlightChamber={revealed ? result.roll : undefined}
      />
      <div
        aria-live="polite"
        data-state={revealed ? (result.passed ? "success" : "failure") : "loading"}
        className="meter-check-outcome"
      >
        {revealed ? (
          <>
            <strong>{outcome}</strong>
            <span>
              Rolled {result.roll}; needed above {result.before}.
            </span>
            <span>
              {result.after > result.before
                ? `Bullet added: ${result.before} → ${result.after}.`
                : result.after === result.maximum
                  ? `Cylinder full: ${result.after} bullets.`
                  : `Bullet count unchanged: ${result.after}.`}
            </span>
          </>
        ) : (
          <strong>Spinning…</strong>
        )}
      </div>
      {revealed && pending && (director || pending.rescuerName) && (
        <div className="roulette-chat-actions">
          {director && rescuers.length > 0 && (rescuers.length > 1 || !chosenRescuer) && (
            <label>
              Hero spending a Spotlight
              <select
                value={chosenRescuer?.characterId ?? ""}
                disabled={resolving}
                onChange={(event) => setRescuerId(Number(event.target.value) || undefined)}
              >
                <option value="">Choose a Hero</option>
                {rescuers.map(({ characterId, name }) => (
                  <option key={characterId} value={characterId}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="roulette-chat-buttons">
            <button
              type="button"
              className="secondary-button"
              disabled={resolving || (director && !chosenRescuer)}
              onClick={() => void resolve("rescued")}
            >
              {director
                ? chosenRescuer
                  ? `Rescue with ${chosenRescuer.name}’s Spotlight`
                  : "Rescue"
                : `Rescue ${result.characterName} with ${pending.rescuerName}’s Spotlight`}
            </button>
            {director && (
              <button
                type="button"
                className="secondary-button"
                disabled={resolving}
                onClick={() => void resolve("left-for-dead")}
              >
                Left for Dead
              </button>
            )}
          </div>
          {director && rescuers.length === 0 && <small>No eligible Hero has a Spotlight to spend.</small>}
          {resolutionError && (
            <p className="form-error" role="alert">
              {resolutionError}
            </p>
          )}
        </div>
      )}
      {soundBlocked && (
        <button
          type="button"
          onClick={async () => {
            await unlockMeterCheckAudio();
            play();
          }}
        >
          Play animation and sound
        </button>
      )}
    </div>
  );
}
