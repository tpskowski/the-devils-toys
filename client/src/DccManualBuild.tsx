import { useEffect, useState } from "react";
import { api } from "./api";
import { DccMercurialTable } from "./DccMercurialTable";
import type { DccMercurialRoll } from "@devils-toys/shared";
import { Modal } from "./Modal";
import { useLocalWizardExit, useWizardField } from "./WizardExit";

type Answers = Record<string, string | number>;
type Field = {
  key: string;
  level: number;
  label: string;
  value: number | string;
  min?: number;
  max?: number;
  options?: string[];
  allowCustom?: boolean;
};

export function DccManualBuild({
  draftKey,
  roomId,
  level,
  busy,
  error,
  markdown,
  onClose,
  onCreate
}: {
  markdown: string;
  roomId: number;
  draftKey?: string;
  level: 0 | 1 | 2;
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (answers: Answers) => void;
}) {
  const [stage, setStage] = useWizardField(draftKey, "stage", 0);
  const [answers, setAnswers] = useWizardField<Answers>(draftKey, "answers", {});
  const { requestExit, exitDialog } = useLocalWizardExit(draftKey, onClose);
  const [form, setForm] = useState<{
    answers: Answers;
    fields: Field[];
    mercurial: (DccMercurialRoll & { level: number })[];
  }>();
  const [reviewingMagic, setReviewingMagic] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    setFailure("");
    api<{ fields: Field[]; mercurial: (DccMercurialRoll & { level: number })[] }>(
      `/api/rooms/${roomId}/manual-build-preview`,
      {
        method: "POST",
        body: JSON.stringify({ level, answers })
      }
    )
      .then(({ fields, mercurial }) => {
        if (active) setForm({ fields, answers, mercurial });
      })
      .catch((cause) => {
        if (active) setFailure(cause.message);
      });
    return () => {
      active = false;
    };
  }, [roomId, level, answers]);
  const ready = form?.answers === answers && !busy && !rolling;
  const batch = form?.mercurial.filter((row) => row.level === stage) ?? [];
  async function rollBatch(current: Answers) {
    setRolling(true);
    setFailure("");
    try {
      const result = await api<{ rolled: Record<string, number> }>(`/api/rooms/${roomId}/manual-build-preview`, {
        method: "POST",
        body: JSON.stringify({ level, answers: current, rollMercurialAt: stage })
      });
      setAnswers({ ...current, ...result.rolled });
      setReviewingMagic(true);
    } catch (cause) {
      setFailure((cause as Error).message);
    } finally {
      setRolling(false);
    }
  }
  async function next() {
    if (!form || !ready) return;
    if (!reviewingMagic && batch.length) return rollBatch(answers);
    setReviewingMagic(false);
    if (stage < level) setStage(stage + 1);
    else onCreate(Object.fromEntries(form.fields.map((f) => [f.key, f.value])));
  }
  return (
    <Modal
      title={reviewingMagic ? "Mercurial magic" : stage ? "Level " + stage + " choices" : "Level 0 background"}
      showEyebrow={false}
      wide
      onClose={() => {
        if (!busy && !rolling) requestExit();
      }}
    >
      <div className="dcc-build-form">
        {reviewingMagic && ready && (
          <DccMercurialTable
            rows={batch}
            markdown={markdown}
            onEdit={(row, roll) => void rollBatch({ ...answers, [stage + ":Mercurial magic: " + row.source]: roll })}
          />
        )}
        {!reviewingMagic && (
          <div className="dcc-manual-fields">
            {form?.fields
              .filter((f) => f.level === stage && !/^Mercurial (magic|extra): /.test(f.label))
              .map((field) => {
                const options =
                  field.options ?? Array.from({ length: field.max! - field.min! + 1 }, (_, i) => field.min! + i);
                if (field.allowCustom)
                  return (
                    <label key={field.key}>
                      {field.label}
                      <input
                        list={field.key}
                        maxLength={160}
                        disabled={busy || rolling}
                        value={answers[field.key] ?? field.value}
                        onChange={(event) => {
                          const value = event.target.value;
                          setAnswers((old) => ({ ...old, [field.key]: value }));
                        }}
                      />
                      <datalist id={field.key}>
                        {options.map((value) => (
                          <option key={value} value={value} />
                        ))}
                      </datalist>
                    </label>
                  );
                return (
                  <label key={field.key}>
                    {field.label}
                    <select
                      value={field.value}
                      disabled={busy || rolling}
                      onChange={(event) => {
                        const value = field.options ? event.target.value : Number(event.target.value);
                        setAnswers((old) => ({ ...old, [field.key]: value }));
                      }}
                    >
                      {options.map((value) => (
                        <option value={value} key={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
          </div>
        )}
        {!form && !failure && <p role="status">Loading choices…</p>}
        {(failure || error) && <p role="alert">{failure || error}</p>}
        <div className="dcc-level-buttons">
          <button
            type="button"
            className="secondary-button"
            disabled={busy || rolling}
            onClick={() => (reviewingMagic ? setReviewingMagic(false) : stage ? setStage(stage - 1) : requestExit())}
          >
            Back
          </button>
          {failure && (
            <button type="button" className="secondary-button" onClick={() => setAnswers((old) => ({ ...old }))}>
              Retry
            </button>
          )}
          <button type="button" className="primary-button" disabled={!ready} onClick={() => void next()}>
            {rolling
              ? "Rolling…"
              : !reviewingMagic && batch.length
                ? "Roll mercurial magic for all spells"
                : stage < level
                  ? "Continue to level " + (stage + 1)
                  : "Continue to equipment"}
          </button>
        </div>
      </div>
      {exitDialog}
    </Modal>
  );
}
