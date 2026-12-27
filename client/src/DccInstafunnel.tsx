import { Skull } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FunnelRules } from "@devils-toys/shared";
import { Modal } from "./Modal";
import { clearWizardDraft, useLocalWizardExit, useWizardField } from "./WizardExit";
import { api } from "./api";
import "./DccInstafunnel.css";

type Sheet = Record<string, unknown>;
type DeathMessages = NonNullable<FunnelRules["instafunnel"]>;

export function decideFunnelDeaths(messages: DeathMessages, random = Math.random) {
  const living = [0, 1, 2, 3];
  return Array.from({ length: 3 }, () => {
    const [card] = living.splice(Math.floor(random() * living.length), 1);
    const roll = random();
    const pool = roll < 0.7 ? messages.monster : roll < 0.85 ? messages.trap : messages.event;
    return { card, message: pool[Math.floor(random() * pool.length)] };
  });
}

export function DccInstafunnel({
  draftKey,
  roomId,
  level,
  messages,
  onClose,
  onPromote
}: {
  roomId: number;
  draftKey?: string;
  level: 1 | 2;
  messages: DeathMessages;
  onClose: () => void;
  onPromote: (sheet: Sheet) => Promise<void>;
}) {
  const [candidates, setCandidates] = useWizardField<Sheet[]>(draftKey, "candidates", []);
  const { requestExit, exitDialog } = useLocalWizardExit(draftKey, onClose);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [deaths, setDeaths] = useWizardField<ReturnType<typeof decideFunnelDeaths> | undefined>(
    draftKey,
    "deaths",
    undefined
  );
  const [beat, setBeat] = useState(0);
  const [saving, setSaving] = useState(false);
  const promoting = useRef(false);
  useEffect(() => {
    if (candidates.length) return;
    let active = true;
    setError("");
    api<{ candidates: Sheet[] }>(`/api/rooms/${roomId}/instafunnel`, {
      method: "POST",
      body: JSON.stringify({ level })
    })
      .then(({ candidates }) => {
        if (active) setCandidates(candidates);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [roomId, level, attempt, candidates.length]);
  useEffect(() => {
    if (!deaths || beat >= 5) return;
    const timer = window.setTimeout(() => setBeat((current) => current + 1), beat % 2 === 0 ? 700 : 1050);
    return () => window.clearTimeout(timer);
  }, [deaths, beat]);

  async function promote(sheet: Sheet) {
    if (promoting.current) return;
    promoting.current = true;
    setSaving(true);
    setError("");
    try {
      await onPromote(sheet);
      clearWizardDraft(draftKey);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      promoting.current = false;
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Instafunnel"
      showEyebrow={false}
      onClose={() => {
        if (!promoting.current) requestExit();
      }}
    >
      <div className="dcc-instafunnel">
        {error && <p role="alert">{error}</p>}
        {!candidates.length &&
          (error ? (
            <button type="button" className="secondary-button" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </button>
          ) : (
            <p role="status">Rolling four level 0 characters…</p>
          ))}
        <div className="dcc-funnel-cards" aria-live="polite">
          {candidates.map((sheet, index) => {
            const order = deaths?.findIndex((death) => death.card === index) ?? -1;
            const struck = order >= 0 && beat === order * 2;
            const dead = order >= 0 && beat > order * 2;
            const survivor = deaths && beat === 5 && order < 0;
            return (
              <article key={index} data-dead={dead} data-survivor={Boolean(survivor)}>
                <small>{String(sheet.alignment)}</small>
                <strong>{String(sheet.occupation)}</strong>
                {struck && (
                  <span className="dcc-funnel-skull">
                    <Skull aria-label="Death" role="img" />
                  </span>
                )}
                {dead && <p>{deaths![order].message}.</p>}
                {survivor && (
                  <button
                    type="button"
                    className="primary-button"
                    disabled={saving}
                    onClick={() => void promote(sheet)}
                  >
                    Promote the survivor
                  </button>
                )}
              </article>
            );
          })}
        </div>
        {candidates.length > 0 && (
          <button
            type="button"
            className="primary-button dcc-funnel-reveal"
            disabled={Boolean(deaths)}
            onClick={() => setDeaths(decideFunnelDeaths(messages))}
          >
            Who lives?
          </button>
        )}
      </div>
      {exitDialog}
    </Modal>
  );
}
