import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import "./WizardExit.css";

// Only unsent form controls live here. The character and the creation ledger
// remain on the server. Never depend on unload events to save or delete a draft.
type Fields = Record<string, unknown>;
const memoryDrafts = new Map<string, Fields>();

function readDraft(key: string): Fields {
  const fallback = memoryDrafts.get(key);
  if (fallback) return fallback;
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Storage may be disabled or contain malformed data.
  }
  return {};
}

function writeDraft(key: string, draft: Fields) {
  try {
    if (Object.keys(draft).length) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
    memoryDrafts.delete(key);
  } catch {
    // If storage is blocked, still allow resuming within this tab.
    memoryDrafts.set(key, draft);
  }
}

export function clearWizardDraft(key?: string) {
  if (key) writeDraft(key, {});
}

export function forgetWizardFields(key: string, fields: string[]) {
  const draft = readDraft(key);
  for (const field of fields) delete draft[field];
  writeDraft(key, draft);
}

export function useWizardField<T>(
  key: string | undefined,
  field: string,
  initial: T,
  savedValue?: string
): [T, Dispatch<SetStateAction<T>>] {
  const baseKey = "saved:" + field;
  const [value, setValue] = useState<T>(() => {
    if (!key) return initial;
    const draft = readDraft(key);
    // Restore an unfinished answer only while its source field is unchanged.
    if (savedValue !== undefined && Object.hasOwn(draft, baseKey) && draft[baseKey] !== savedValue) return initial;
    return Object.hasOwn(draft, field) ? (draft[field] as T) : initial;
  });
  const previous = useRef(value);
  useLayoutEffect(() => {
    if (!key || Object.is(previous.current, value)) return;
    previous.current = value;
    const draft = readDraft(key);
    if (value === undefined) delete draft[field];
    else draft[field] = value;
    if (savedValue !== undefined) draft[baseKey] = savedValue;
    writeDraft(key, draft);
  }, [key, field, value, baseKey, savedValue]);
  return [value, setValue];
}

type Action = () => void | Promise<void>;

// These builders have no server character until the final submit.
export function useLocalWizardExit(key: string | undefined, close: () => void) {
  return useWizardExit({
    local: key && memoryDrafts.has(key) ? "tab" : "browser",
    onKeep: close,
    onDiscard: () => {
      clearWizardDraft(key);
      close();
    }
  });
}

export function useWizardExit({
  onKeep,
  onDiscard,
  local,
  scope
}: {
  onKeep: Action;
  onDiscard?: Action;
  local?: "browser" | "tab";
  scope?: number;
}) {
  const [open, setOpen] = useState<{ scope?: number }>();
  return {
    requestExit: () => setOpen({ scope }),
    exitDialog: open && open.scope === scope && (
      <WizardExitDialog onKeep={onKeep} onDiscard={onDiscard} local={local} onReturn={() => setOpen(undefined)} />
    )
  };
}

function WizardExitDialog({
  onKeep,
  onDiscard,
  local,
  onReturn
}: {
  onKeep: Action;
  onDiscard?: Action;
  local?: "browser" | "tab";
  onReturn: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const node = dialog.current!;
    try {
      node.showModal();
    } catch {
      onReturn();
      return;
    }
    return () => node.close();
  }, []);
  async function run(action: Action) {
    if (pending) return;
    setPending(true);
    try {
      await action();
      onReturn();
    } catch (cause) {
      setError((cause as Error).message);
      setPending(false);
    }
  }
  return (
    <dialog
      className="wizard-exit"
      ref={dialog}
      aria-labelledby="wizard-exit-title"
      aria-describedby="wizard-exit-text"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!pending) onReturn();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget && !pending) {
          event.preventDefault();
          onReturn();
        }
      }}
    >
      <section>
        <h2 id="wizard-exit-title">{onDiscard ? "Discard this character?" : "Leave character creation?"}</h2>
        <p id="wizard-exit-text">
          {local === "tab"
            ? "Browser storage is unavailable. You can resume in this tab until you reload or close it."
            : local
              ? "Keep this draft in this browser and reopen the same builder to resume."
              : "Keep the draft to resume from the character sheet."}{" "}
          {onDiscard && "Discarding it is permanent."}
        </p>
        {error && <p role="alert">{error}</p>}
        <div>
          <button type="button" className="wizard-keep" disabled={pending} onClick={() => void run(onKeep)}>
            Keep draft
          </button>
          {onDiscard && (
            <button type="button" className="wizard-discard" disabled={pending} onClick={() => void run(onDiscard)}>
              Discard draft
            </button>
          )}
          <button type="button" disabled={pending} onClick={onReturn}>
            Continue editing
          </button>
        </div>
      </section>
    </dialog>
  );
}
