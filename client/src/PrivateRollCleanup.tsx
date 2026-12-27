import { useEffect, useState } from "react";
import type { PrivateRollClearPreview } from "@devils-toys/shared";
import { api } from "./api";
import { Modal } from "./Modal";

export function PrivateRollCleanup({
  roomId,
  onCleared,
  onClose
}: {
  roomId: number;
  onCleared: (throughId: number) => void;
  onClose: () => void;
}) {
  const path = `/api/rooms/${roomId}/private-rolls`;
  const [preview, setPreview] = useState<PrivateRollClearPreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [review, setReview] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<PrivateRollClearPreview>(`${path}/clear-preview`, { signal: controller.signal })
      .then(setPreview)
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [path, review]);

  async function clear() {
    if (!preview || busy || !preview.lastId) return;
    setBusy(true);
    try {
      await api(path, { method: "DELETE", body: JSON.stringify({ ...preview, confirm: true }) });
      onCleared(preview.lastId);
      onClose();
    } catch (cause) {
      setPreview(undefined);
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Clear private rolls?" onClose={() => !busy && onClose()}>
      <div className="private-roll-cleanup">
        {error ? (
          <p role="alert">{error}</p>
        ) : !preview ? (
          <p role="status">Counting rolls…</p>
        ) : preview.lastId === 0 ? (
          <p>
            There are no private or invisible results in <strong>{preview.roomName}</strong>.
          </p>
        ) : (
          <>
            <p>
              Permanently delete{" "}
              <strong>
                {preview.privateCount} private {preview.privateCount === 1 ? "result" : "results"}
              </strong>{" "}
              and{" "}
              <strong>
                {preview.invisibleCount} invisible {preview.invisibleCount === 1 ? "result" : "results"}
              </strong>{" "}
              from <strong>{preview.roomName}</strong> for everyone?
            </p>
            <p>This cannot be undone. Public chat, roll notices and game state will stay unchanged.</p>
          </>
        )}
        <div>
          <button type="button" className="secondary-button" autoFocus disabled={busy} onClick={onClose}>
            {preview?.lastId === 0 ? "Done" : "Cancel"}
          </button>
          {error && (
            <button type="button" className="secondary-button" onClick={() => setReview((value) => value + 1)}>
              Review again
            </button>
          )}
          {!!preview?.lastId && (
            <button type="button" className="danger-button" disabled={busy} onClick={clear}>
              {busy ? "Deleting…" : "Delete private and invisible results"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
