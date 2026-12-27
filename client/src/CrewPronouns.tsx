import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./CrewPronouns.css";

const presets = ["He/him", "She/her", "They/them"];

export function CrewPronouns({
  value,
  onChange,
  disabled,
  audience = "crew",
  label = "Preferred pronouns"
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  label?: string;
  audience?: "crew" | "cast";
}) {
  const custom = value !== "" && !presets.includes(value);
  const [draft, setDraft] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const open = draft !== null;
  useLayoutEffect(() => {
    if (!open) return;
    const modal = dialog.current!;
    modal.showModal();
    modal.querySelector("input")?.select();
    return () => modal.close();
  }, [open]);

  function save() {
    if (!draft?.trim()) return;
    onChange(draft.trim());
    setDraft(null);
  }

  return (
    <>
      <div className="crew-pronouns" role="group" aria-label={label}>
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            disabled={disabled}
            aria-pressed={value === preset}
            onClick={() => onChange(value === preset ? "" : preset)}
          >
            {preset}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-pressed={custom}
          onClick={() => setDraft(custom ? value : "")}
        >
          {custom ? value : "Custom"}
        </button>
      </div>
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            className="crew-pronoun-dialog"
            data-audience={audience}
            aria-label="Custom pronouns"
            onCancel={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.nativeEvent.isComposing) {
                event.preventDefault();
                save();
              }
            }}
          >
            <h2>Custom pronouns</h2>
            <label>
              How should the {audience} refer to you?
              <input
                maxLength={2000}
                value={draft}
                placeholder="e.g. She/they"
                onChange={(event) => setDraft(event.target.value)}
              />
            </label>
            <footer>
              {custom && (
                <button
                  type="button"
                  onClick={() => {
                    onChange("");
                    setDraft(null);
                  }}
                >
                  Clear
                </button>
              )}
              <button type="button" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="button" disabled={!draft.trim()} onClick={save}>
                Save
              </button>
            </footer>
          </dialog>,
          document.body
        )}
    </>
  );
}
