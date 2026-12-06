import { useEffect, useState } from "react";
import { api } from "./api";
import { Modal } from "./Modal";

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
  roomId,
  level,
  busy,
  error,
  onClose,
  onCreate
}: {
  roomId: number;
  level: 0 | 1 | 2;
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (answers: Answers) => void;
}) {
  const [stage, setStage] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [form, setForm] = useState<{ answers: Answers; fields: Field[] }>();
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    setFailure("");
    api<{ fields: Field[] }>(`/api/rooms/${roomId}/manual-build-preview`, {
      method: "POST",
      body: JSON.stringify({ level, answers })
    })
      .then(({ fields }) => {
        if (active) setForm({ fields, answers });
      })
      .catch((cause) => {
        if (active) setFailure(cause.message);
      });
    return () => {
      active = false;
    };
  }, [roomId, level, answers]);
  const ready = form?.answers === answers && !busy;
  return (
    <Modal
      title={stage ? "Level " + stage + " choices" : "Level 0 background"}
      showEyebrow={false}
      wide
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="dcc-build-form">
        <div className="dcc-manual-fields">
          {form?.fields
            .filter((f) => f.level === stage)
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
                      disabled={busy}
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
                    disabled={busy}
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
        {!form && !failure && <p role="status">Loading choices…</p>}
        {(failure || error) && <p role="alert">{failure || error}</p>}
        <div className="dcc-level-buttons">
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => (stage ? setStage(stage - 1) : onClose())}
          >
            Back
          </button>
          {failure && (
            <button type="button" className="secondary-button" onClick={() => setAnswers((old) => ({ ...old }))}>
              Retry
            </button>
          )}
          <button
            type="button"
            className="primary-button"
            disabled={!ready}
            onClick={() => {
              if (!form || !ready) return;
              if (stage < level) setStage(stage + 1);
              else onCreate(Object.fromEntries(form.fields.map((f) => [f.key, f.value])));
            }}
          >
            {stage < level ? "Continue to level " + (stage + 1) : "Continue to equipment"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
