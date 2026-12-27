import { useLayoutEffect, useRef } from "react";
import { Plus, X } from "lucide-react";
import { CrewPortrait } from "./CrewProfile";

export function CrewInvitation({
  label,
  busy,
  onStart,
  onDismiss,
  onChooseExisting
}: {
  label: string;
  busy: boolean;
  onStart: () => void;
  onDismiss?: () => void;
  onChooseExisting?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    modal.showModal();
    modal.querySelector<HTMLButtonElement>("[data-crew-start]")?.focus({ preventScroll: true });
    return () => modal.close();
  }, []);
  const content = (
    <div className="crew-invite">
      <div className="crew-lineup">
        <CrewPortrait role="The Grifter" />
        <CrewPortrait role="The Hacker" />
        <CrewPortrait role="The Driver" />
      </div>
      <h3 id="crew-invite-title">Boy Problems</h3>
      <p id="crew-invite-description">Pick a role, a style and a number. Give yourself a heist name and a goal.</p>
      <button type="button" className="crew-next" data-crew-start="" onClick={onStart} disabled={busy}>
        {label} <Plus size={17} />
      </button>
      {onChooseExisting && (
        <button type="button" className="crew-existing" onClick={onChooseExisting}>
          Choose an existing character
        </button>
      )}
    </div>
  );
  if (!onDismiss) return content;
  return (
    <dialog
      className="crew-entry"
      ref={dialog}
      aria-labelledby="crew-invite-title"
      aria-describedby="crew-invite-description"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      {content}
      <button type="button" className="crew-later" aria-label="Maybe later" title="Maybe later" onClick={onDismiss}>
        <X size={19} />
      </button>
    </dialog>
  );
}
