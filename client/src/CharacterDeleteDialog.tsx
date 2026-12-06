import { useEffect, useRef, useState } from "react";

export function CharacterDeleteDialog({
  target,
  onCancel,
  onConfirm
}: {
  target: string;
  onCancel: () => void;
  onConfirm: (confirmation: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="character-delete-dialog"
      aria-labelledby="character-delete-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (confirmation === "DELETE") onConfirm(confirmation);
        }}
      >
        <h2 id="character-delete-title">Delete character</h2>
        <p>
          This permanently deletes <strong>{target}</strong> from every room.
        </p>
        <label>
          Type DELETE to confirm
          <input
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
        <footer>
          <button type="button" className="secondary-button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={confirmation !== "DELETE"}>
            Delete
          </button>
        </footer>
      </form>
    </dialog>
  );
}
