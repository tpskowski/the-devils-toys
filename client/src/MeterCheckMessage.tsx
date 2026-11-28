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
  rescue,
  onRescued
}: {
  message: ChatMessage;
  live: boolean;
  played: Set<number>;
  rescue?: CoreRoulettePending;
  onRescued: (message: ChatMessage, checkId: string) => void;
}) {
  const result = message.meterCheck!;
  const [revealed, setRevealed] = useState(!live || played.has(message.id));
  const [progress, setProgress] = useState(0);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [rescuing, setRescuing] = useState(false);
  const [rescueError, setRescueError] = useState("");
  const outcomeAudio = useRef<MeterSpinAudio | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const url = (id: string) => `/api/rooms/${message.roomId}/system-sounds/${encodeURIComponent(id)}`;
  async function rescueHero() {
    if (!rescue?.rescuerName || rescuing) return;
    setRescuing(true);
    setRescueError("");
    try {
      const result = await api<{ message: ChatMessage }>(`/api/rooms/${message.roomId}/roulette/${rescue.checkId}`, {
        method: "POST",
        body: JSON.stringify({ action: "rescued" })
      });
      onRescued(result.message, rescue.checkId);
    } catch (cause) {
      setRescueError((cause as Error).message);
    } finally {
      setRescuing(false);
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
      <div aria-live="polite" className="meter-check-outcome">
        {revealed ? (
          <>
            <strong>{result.outcome}</strong>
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
      {revealed && rescue?.rescuerName && (
        <div>
          <button type="button" className="secondary-button" disabled={rescuing} onClick={() => void rescueHero()}>
            Rescue {result.characterName} with {rescue.rescuerName}’s Spotlight
          </button>
          {rescueError && (
            <p className="form-error" role="alert">
              {rescueError}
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
